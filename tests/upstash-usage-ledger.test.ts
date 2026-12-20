import { describe, expect, it } from 'vitest';
import { UpstashUsageLedger, createUpstashUsageLedgerFromEnv } from '../src/adapters/upstash/index.js';
import { ModelAccessError, ModelSpendLimitError } from '../src/model-gateway/errors.js';
import { assertWithinSpendLimit, DEFAULT_MODEL_PRICES } from '../src/model-gateway/spend-guard.js';
import type { UsageRecord } from '../src/model-gateway/types.js';
import { FakeUpstashTransport } from '../src/testing/fake-upstash-transport.js';

const TOKEN = 'synthetic-token-5b7e20';
const URL_ = 'https://synthetic-db.example.test';
const NOW = Date.parse('2026-12-02T08:00:00.000Z');

// Shared across instances, as real random IDs would be unique across instances.
let nextId = 0;

function ledgerOver(fake: FakeUpstashTransport, now = NOW) {
  return new UpstashUsageLedger({
    url: URL_,
    token: TOKEN,
    transport: fake.transport,
    keyPrefix: 'ri:deployed-preview:',
    newId: () => `id-${String((nextId += 1))}`,
    now: () => now,
  });
}

function liveCall(at: string, overrides: Partial<UsageRecord> = {}): UsageRecord {
  return {
    purpose: 'ask-rock-turn',
    model: 'claude-sonnet-5-5',
    environment: 'deployed-preview',
    providerKind: 'live',
    outcome: 'completed',
    failure: null,
    inputTokens: 1_000,
    outputTokens: 500,
    cacheReadInputTokens: 0,
    cacheWriteInputTokens: 0,
    latencyMs: 900,
    stopReason: 'end',
    at,
    ...overrides,
  };
}

describe('the durable usage ledger', () => {
  it('reads back what it recorded, without the ID it added', async () => {
    const ledger = ledgerOver(new FakeUpstashTransport({ token: TOKEN }));
    const record = liveCall('2026-12-02T07:00:00.000Z');
    await ledger.record(record);
    await expect(
      ledger.recordsBetween(new Date('2026-12-01T00:00:00Z'), new Date('2026-12-03T00:00:00Z')),
    ).resolves.toEqual([record]);
  });

  it('keeps two identical calls as two records, so spend is never undercounted', async () => {
    const ledger = ledgerOver(new FakeUpstashTransport({ token: TOKEN }));
    const record = liveCall('2026-12-02T07:00:00.000Z');
    await ledger.record(record);
    await ledger.record(record);
    const read = await ledger.recordsBetween(new Date('2026-12-01T00:00:00Z'), new Date('2026-12-03T00:00:00Z'));
    expect(read).toHaveLength(2);
  });

  it('is shared by every instance on the same database, unlike a ledger held in memory', async () => {
    const fake = new FakeUpstashTransport({ token: TOKEN });
    await ledgerOver(fake).record(liveCall('2026-12-02T07:00:00.000Z'));
    await ledgerOver(fake).record(liveCall('2026-12-02T07:30:00.000Z'));
    const read = await ledgerOver(fake).recordsBetween(new Date('2026-12-01T00:00:00Z'), new Date('2026-12-03T00:00:00Z'));
    expect(read).toHaveLength(2);
  });

  it('asks for [from, to): the end instant is excluded', async () => {
    const fake = new FakeUpstashTransport({ token: TOKEN });
    const ledger = ledgerOver(fake);
    await ledger.record(liveCall('2026-12-23T00:00:00.000Z'));
    await expect(
      ledger.recordsBetween(new Date('2026-11-23T00:00:00Z'), new Date('2026-12-23T00:00:00Z')),
    ).resolves.toEqual([]);
    expect(fake.requests.at(-1)?.command).toEqual([
      'ZRANGEBYSCORE',
      'ri:deployed-preview:model-usage',
      String(Date.parse('2026-11-23T00:00:00Z')),
      `(${String(Date.parse('2026-12-23T00:00:00Z'))}`,
    ]);
  });

  it('stores counts only: no prompt, no reply and no person', async () => {
    const fake = new FakeUpstashTransport({ token: TOKEN });
    await ledgerOver(fake).record(liveCall('2026-12-02T07:00:00.000Z'));
    const stored = JSON.parse(fake.requests[0]?.command[3] ?? '{}') as Record<string, unknown>;
    expect(Object.keys(stored).sort()).toEqual(
      [
        'at',
        'cacheReadInputTokens',
        'cacheWriteInputTokens',
        'environment',
        'failure',
        'id',
        'inputTokens',
        'latencyMs',
        'model',
        'outcome',
        'outputTokens',
        'providerKind',
        'purpose',
        'stopReason',
      ].sort(),
    );
  });

  it('refuses a record with an extra field rather than store it', async () => {
    const ledger = ledgerOver(new FakeUpstashTransport({ token: TOKEN }));
    const withText = { ...liveCall('2026-12-02T07:00:00.000Z'), prompt: 'synthetic words' } as UsageRecord;
    await expect(ledger.record(withText)).rejects.toThrow();
  });

  it('trims records older than the retention, and never inside a billing period', async () => {
    const fake = new FakeUpstashTransport({ token: TOKEN });
    const old = ledgerOver(fake, Date.parse('2026-08-01T00:00:00Z'));
    await old.record(liveCall('2026-08-01T00:00:00.000Z'));
    const today = ledgerOver(fake);
    await today.record(liveCall('2026-12-02T07:00:00.000Z'));
    const all = await today.recordsBetween(new Date(0), new Date('2027-01-01T00:00:00Z'));
    expect(all.map((record) => record.at)).toEqual(['2026-12-02T07:00:00.000Z']);
    expect(
      () => new UpstashUsageLedger({ url: URL_, token: TOKEN, transport: fake.transport, retentionDays: 31 }),
    ).toThrow(RangeError);
  });

  it('reads a record written before failures were kept as having none', async () => {
    const fake = new FakeUpstashTransport({ token: TOKEN });
    const older: Record<string, unknown> = { id: 'old-1', ...liveCall('2026-12-02T01:00:00.000Z') };
    delete older['failure'];
    await fake.transport(URL_, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(['ZADD', 'ri:deployed-preview:model-usage', String(Date.parse('2026-12-02T01:00:00Z')), JSON.stringify(older)]),
    });
    const [record] = await ledgerOver(fake).recordsBetween(new Date('2026-12-01T00:00:00Z'), new Date('2026-12-03T00:00:00Z'));
    expect(record?.failure).toBeNull();
  });

  it('reads a record from a newer build, with a failure kind and a field it does not know, and still counts it', async () => {
    const fake = new FakeUpstashTransport({ token: TOKEN });
    const newer: Record<string, unknown> = {
      id: 'new-1', ...liveCall('2026-12-02T01:00:00.000Z', { inputTokens: 10, outputTokens: 20 }),
      outcome: 'failed', failure: 'a-kind-from-later', stopReason: 'a-reason-from-later', laterField: true,
    };
    await fake.transport(URL_, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(['ZADD', 'ri:deployed-preview:model-usage', String(Date.parse('2026-12-02T01:00:00Z')), JSON.stringify(newer)]),
    });
    const [record] = await ledgerOver(fake).recordsBetween(new Date('2026-12-01T00:00:00Z'), new Date('2026-12-03T00:00:00Z'));
    expect(record).toMatchObject({ failure: 'unknown', stopReason: null, inputTokens: 10, outputTokens: 20 });
    expect(record).not.toHaveProperty('laterField');
  });

  it('throws on a stored record it cannot read, and the spend guard then refuses the call', async () => {
    const fake = new FakeUpstashTransport({ token: TOKEN });
    await fake.transport(URL_, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(['ZADD', 'ri:deployed-preview:model-usage', String(NOW - 1000), '{"not":"a record"}']),
    });
    const ledger = ledgerOver(fake);
    await expect(
      ledger.recordsBetween(new Date('2026-12-01T00:00:00Z'), new Date('2026-12-03T00:00:00Z')),
    ).rejects.toThrow(/usage record shape/);
    await expect(
      assertWithinSpendLimit(ledger, { limitUsd: 120, resetDay: 23, prices: DEFAULT_MODEL_PRICES }, new Date(NOW)),
    ).rejects.toBeInstanceOf(ModelAccessError);
  });

  it('lets the spend guard stop calls once the period on the shared database reaches the limit', async () => {
    const fake = new FakeUpstashTransport({ token: TOKEN });
    // 100,000 output tokens at US$10/MTok is US$1.00 each.
    for (let index = 0; index < 3; index += 1) {
      await ledgerOver(fake).record(liveCall('2026-12-01T00:00:00.000Z', { inputTokens: 0, outputTokens: 100_000 }));
    }
    await expect(
      assertWithinSpendLimit(ledgerOver(fake), { limitUsd: 3, resetDay: 23, prices: DEFAULT_MODEL_PRICES }, new Date(NOW)),
    ).rejects.toBeInstanceOf(ModelSpendLimitError);
    await expect(
      assertWithinSpendLimit(ledgerOver(fake), { limitUsd: 3.01, resetDay: 23, prices: DEFAULT_MODEL_PRICES }, new Date(NOW)),
    ).resolves.toBeUndefined();
  });

  it('is built from the same variables as the state store, and not at all when they are absent', () => {
    const transport = new FakeUpstashTransport({ token: TOKEN }).transport;
    expect(createUpstashUsageLedgerFromEnv({}, { transport })).toBeUndefined();
    expect(
      createUpstashUsageLedgerFromEnv(
        { UPSTASH_KV_REST_API_URL: URL_, UPSTASH_KV_REST_API_TOKEN: TOKEN },
        { transport },
      ),
    ).toBeInstanceOf(UpstashUsageLedger);
    expect(() => createUpstashUsageLedgerFromEnv({ UPSTASH_KV_REST_API_URL: URL_ }, { transport })).toThrow(
      /UPSTASH_KV_REST_API_TOKEN/,
    );
  });
});
