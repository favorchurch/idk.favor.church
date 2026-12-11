import { beforeAll, describe, expect, it } from 'vitest';
import type { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import { PostgresSpendLedger } from '../src/adapters/postgres/spend-ledger.js';
import { createModelGateway, ModelAbortedError, ModelAccessError, ModelSpendLimitError } from '../src/model-gateway/gateway.js';
import { MockModelProvider } from '../src/model-gateway/mock-provider.js';
import { parseSpendLimitConfig } from '../src/model-gateway/spend-guard.js';
import type { ModelProvider, ModelRequest } from '../src/model-gateway/types.js';
import type { Database } from '../src/ports/idk/database.js';
import { harness, newConversation, turn } from './idk-ask-support.js';

let db: PgliteDatabase;

// Everything a deployed preview would set. The provider below is a fake: nothing reaches a network.
const env = {
  RI_ENVIRONMENT: 'deployed-preview',
  RI_MODEL_CALLS: 'enabled',
  RI_MODEL_ALLOWLIST: 'approved-model',
  RI_MODEL_MONTHLY_LIMIT_USD: '1',
  RI_MODEL_BILLING_RESET_DAY: '23',
  RI_USAGE_LEDGER_ARMED: 'synthetic-armed-2026-12',
  RI_MODEL_PRICES: JSON.stringify({
    'approved-model': { inputPerMTok: 1, outputPerMTok: 5, cacheReadPerMTok: 0.1, cacheWritePerMTok: 1.25, unknownCallUsd: 0.25 },
  }),
};
const config = parseSpendLimitConfig(env);
const request: ModelRequest = { purpose: 'idk.synthetic', model: 'approved-model', system: 'Synthetic.', input: [{ role: 'staff', text: 'hello' }], maxOutputTokens: 64 };
const AT = new Date('2026-12-10T08:00:00.000Z');

function fakeLive(): ModelProvider & { calls: number } {
  return {
    kind: 'live',
    calls: 0,
    complete() {
      this.calls += 1;
      return Promise.resolve({ text: 'live answer', stopReason: 'end' as const, usage: { inputTokens: 1000, outputTokens: 1000 } });
    },
  };
}

/** Another instance's own database client on the same database: no state shared in memory. */
function anotherClient(failNext = { on: false }): Database {
  return {
    transaction(scope, work) {
      if (failNext.on) {
        failNext.on = false;
        return Promise.reject(new Error('synthetic connection lost'));
      }
      return db.transaction(scope, work);
    },
    close: () => Promise.resolve(),
  };
}

const arm = () => db.admin(`INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at) VALUES ('model-calls', false, 'armed', 'operator:synthetic', now())`);
const latch = async () => (await db.admin<{ engaged: boolean }>(`SELECT engaged FROM idk.kill_switches WHERE name = 'model-calls'`))[0]?.engaged;

/** Registered by tests/idk-ask.test.ts, which owns the one database these run against. */
export function spendCases(shared: () => PgliteDatabase): void {
beforeAll(() => { db = shared(); });
describe('the durable spend ledger in Postgres', () => {
  it('refuses while unarmed without tripping the latch, since the operator may have just switched off', async () => {
    const ledger = new PostgresSpendLedger(anotherClient(), config);
    await expect(ledger.reserve({ callId: 'c1', model: 'approved-model', purpose: 'p', at: AT })).rejects.toThrow(ModelAccessError);
    expect(await latch()).toBeUndefined();
  });

  it('reserves before and settles after, in the period that opened on the 23rd', async () => {
    await arm();
    const ledger = new PostgresSpendLedger(anotherClient(), config);
    await ledger.reserve({ callId: 'c1', model: 'approved-model', purpose: 'p', at: AT });
    let period = (await db.admin<{ period_start: string; reserved_micros: number; settled_micros: number; limit_micros: number }>(
      `SELECT period_start::text AS period_start, reserved_micros, settled_micros, limit_micros FROM idk.spend_periods`))[0];
    expect(period).toMatchObject({ period_start: '2026-11-23', limit_micros: 1_000_000 });
    expect(Number(period?.reserved_micros)).toBe(250_000);
    await ledger.settle({ callId: 'c1', model: 'approved-model', usage: { inputTokens: 1000, outputTokens: 1000 }, at: AT });
    period = (await db.admin<{ period_start: string; reserved_micros: number; settled_micros: number; limit_micros: number }>(
      `SELECT period_start::text AS period_start, reserved_micros, settled_micros, limit_micros FROM idk.spend_periods`))[0];
    expect(Number(period?.reserved_micros)).toBe(0);
    expect(Number(period?.settled_micros)).toBe(6_000);
  });

  it('charges a call of unknown usage the larger of the floor and the dearest known call', async () => {
    await arm();
    const ledger = new PostgresSpendLedger(anotherClient(), config);
    await ledger.reserve({ callId: 'dear', model: 'approved-model', purpose: 'p', at: AT });
    await ledger.settle({ callId: 'dear', model: 'approved-model', usage: { inputTokens: 0, outputTokens: 60_000 }, at: AT });
    await ledger.reserve({ callId: 'lost', model: 'approved-model', purpose: 'p', at: AT });
    await ledger.settle({ callId: 'lost', model: 'approved-model', usage: null, at: AT });
    const lost = await db.admin<{ settled_micros: number; state: string }>(`SELECT settled_micros, state FROM idk.spend_entries WHERE call_id = 'lost'`);
    expect(lost[0]).toMatchObject({ state: 'unknown' });
    expect(Number(lost[0]?.settled_micros)).toBe(300_000);
  });

  it('refuses before calling once a reservation would pass the limit', async () => {
    await arm();
    const ledger = new PostgresSpendLedger(anotherClient(), config);
    for (const id of ['a', 'b', 'c', 'd']) await ledger.reserve({ callId: id, model: 'approved-model', purpose: 'p', at: AT });
    await expect(ledger.reserve({ callId: 'e', model: 'approved-model', purpose: 'p', at: AT })).rejects.toThrow(ModelSpendLimitError);
  });

  it('does not stick exhaustion on an insufficient reservation and repairs a stale row', async () => {
    await arm();
    const price = config.prices['approved-model'];
    if (!price) throw new Error('missing synthetic price');
    const large = new PostgresSpendLedger(anotherClient(), { ...config, prices: {
      ...config.prices, 'approved-model': { ...price, unknownCallUsd: 0.8 },
    } });
    const small = new PostgresSpendLedger(anotherClient(), config);
    await small.reserve({ callId: 'small', model: 'approved-model', purpose: 'p', at: AT });
    await expect(large.reserve({ callId: 'large', model: 'approved-model', purpose: 'p', at: AT })).rejects.toThrow(ModelSpendLimitError);
    expect(await db.admin(`SELECT 1 FROM idk.budget_exhaustion`)).toHaveLength(0);
    // Repair a row left behind by the previous refusal behavior, without settling a call.
    await db.admin(`INSERT INTO idk.budget_exhaustion (period_start, observed_at) VALUES ('2026-11-23', now())`);
    await small.reserve({ callId: 'next', model: 'approved-model', purpose: 'p', at: AT });
    expect(await db.admin(`SELECT 1 FROM idk.budget_exhaustion`)).toHaveLength(0);
  });

  it('allows the new period after exhaustion without any later settlement', async () => {
    await arm();
    const ledger = new PostgresSpendLedger(anotherClient(), config);
    for (const id of ['a', 'b', 'c', 'd']) await ledger.reserve({ callId: id, model: 'approved-model', purpose: 'p', at: AT });
    await expect(ledger.reserve({ callId: 'refused', model: 'approved-model', purpose: 'p', at: AT })).rejects.toThrow(ModelSpendLimitError);
    expect(await db.admin(`SELECT 1 FROM idk.budget_exhaustion WHERE period_start = '2026-11-23'`)).toHaveLength(1);
    await ledger.reserve({ callId: 'new-period', model: 'approved-model', purpose: 'p', at: new Date('2026-12-23T00:00:00Z') });
    expect(await db.admin(`SELECT 1 FROM idk.budget_exhaustion WHERE period_start = '2026-12-23'`)).toHaveLength(0);
  });

  it('serializes concurrent reservations without exceeding the limit', async () => {
    await arm();
    const ledgers = [new PostgresSpendLedger(anotherClient(), config), new PostgresSpendLedger(anotherClient(), config)] as const;
    const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => (i % 2 === 0 ? ledgers[0] : ledgers[1]).reserve({
      callId: `concurrent-${i}`, model: 'approved-model', purpose: 'p', at: AT,
    })));
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(4);
    expect(results.filter((result) => result.status === 'rejected' && result.reason instanceof ModelSpendLimitError)).toHaveLength(2);
  });

  it('a failed settle on one instance stops paid calls on every instance', async () => {
    await arm();
    const failNext = { on: false };
    const liveA = fakeLive();
    const ledgerA = new PostgresSpendLedger(anotherClient(failNext), config);
    const gatewayA = createModelGateway({ env, liveProviderFactory: () => liveA, spendReservations: ledgerA, now: () => AT.getTime() });
    await gatewayA.complete(request);
    expect(liveA.calls).toBe(1);
    // Instance A loses its connection while settling its next call.
    const original = ledgerA.settle.bind(ledgerA);
    ledgerA.settle = (input) => {
      failNext.on = true;
      return original(input);
    };
    await gatewayA.complete(request);
    expect(await latch()).toBe(true);
    // Instance B: its own client, its own ledger object, its own gateway. No call is made.
    const liveB = fakeLive();
    const gatewayB = createModelGateway({
      env, liveProviderFactory: () => liveB, spendReservations: new PostgresSpendLedger(anotherClient(), config), now: () => AT.getTime(),
    });
    await expect(gatewayB.complete(request)).rejects.toThrow(ModelAccessError);
    expect(liveB.calls).toBe(0);
    // And the Ask turn engine on another instance refuses before any model call, mock or not.
    const other = await harness({ db: db, filing: 'disabled' });
    const conversation = await newConversation(other);
    const events = await turn(other, conversation, 'The check-in page is broken');
    expect(events.at(-1)).toMatchObject({ event: 'error', data: { code: 'usage_exhausted' } });
    expect(other.model.calls).toHaveLength(0);
  });

  it('lets the interactive role engage the latch, never release it', async () => {
    await arm();
    await new PostgresSpendLedger(anotherClient(), config).trip('synthetic');
    await expect(db.transaction({ role: 'app', actorId: 'service:ask-spend', audiences: [] },
      (tx) => tx.query(`UPDATE idk.kill_switches SET engaged = false WHERE name = 'model-calls'`))).rejects.toThrow(/row-level security/);
    await expect(db.transaction({ role: 'app', actorId: 'service:ask-spend', audiences: [] },
      (tx) => tx.query(`INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at) VALUES ('steward-publish', true, 'x', 'y', now())`))).rejects.toThrow(/row-level security/);
  });
});

describe('gateway streaming', () => {
  it('streams the mock in pieces and stops on abort, keeping what was delivered', async () => {
    const mock = new MockModelProvider({ 'idk.synthetic': 'one two three four five six seven eight nine ten' }, { chunkSize: 8 });
    const gateway = createModelGateway({ env: { RI_ENVIRONMENT: 'test' }, mockProvider: mock });
    const pieces: string[] = [];
    const result = await gateway.stream?.(request, { onDelta: (text) => { pieces.push(text); } });
    expect(pieces.join('')).toBe(result?.text);
    expect(pieces.length).toBeGreaterThan(1);
    const abort = new AbortController();
    const kept: string[] = [];
    await expect(gateway.stream?.(request, { signal: abort.signal, onDelta: (text) => { kept.push(text); if (kept.length === 2) abort.abort(); } }))
      .rejects.toThrow(ModelAbortedError);
    expect(kept).toHaveLength(2);
  });

  it('hands a provider without streaming over whole, and still reserves and settles', async () => {
    await arm();
    const live = fakeLive();
    const gateway = createModelGateway({ env, liveProviderFactory: () => live, spendReservations: new PostgresSpendLedger(anotherClient(), config), now: () => AT.getTime() });
    const pieces: string[] = [];
    await gateway.stream?.(request, { onDelta: (text) => { pieces.push(text); } });
    expect(pieces).toEqual(['live answer']);
    expect((await db.admin<{ state: string }>(`SELECT state FROM idk.spend_entries`)).map((e) => e.state)).toEqual(['settled']);
  });
});
}
