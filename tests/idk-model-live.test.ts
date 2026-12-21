// Live answers from the stored key (ADR 0019 point 7, migration 0019). The real gateway, the real
// Claude provider over a fake transport, the real spend ledger and settings over PGlite. No request
// leaves the process: the platform's fetch is replaced with one that fails the test.
import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PostgresSpendLedger } from '../src/adapters/postgres/spend-ledger.js';
import type { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import { createStoredKeyProviderFactory, MODEL_CALL_TIMEOUT_MS } from '../src/model-gateway/claude-client.js';
import { ModelAccessError, ModelSpendLimitError } from '../src/model-gateway/errors.js';
import { createModelGateway, decideModelAccess, type LiveModelAccess } from '../src/model-gateway/gateway.js';
import { createStoredCredentialGateway, type StoredCredentialSource } from '../src/model-gateway/stored-credential-gateway.js';
import type { ModelRequest } from '../src/model-gateway/types.js';
import { ModelSettings } from '../src/service/idk/model/settings.js';
import { Sealer } from '../src/service/idk/sealing.js';
import { PEOPLE, emptyDatabase, sharedDatabase, START } from './idk-ask-support.js';
import { testCipher } from './idk-sealing-support.js';

const KEY = `sk-synthetic-${randomBytes(24).toString('hex')}`;
const BEN = (() => {
  const found = PEOPLE['ben'];
  if (found === undefined) throw new Error('no such synthetic person');
  return found;
})();

const DEPLOYED = {
  VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_REGION: 'sin1',
  RI_ENVIRONMENT: 'deployed-preview',
  RI_MODEL_CALLS: 'enabled',
  RI_MODEL_ALLOWLIST: 'claude-sonnet-5-5',
  RI_MODEL_EFFORT: 'medium',
  RI_MODEL_MONTHLY_LIMIT_USD: '120',
  RI_MODEL_BILLING_RESET_DAY: '23',
};

const request: ModelRequest = {
  purpose: 'ask.answer',
  model: 'claude-sonnet-5-5',
  system: 'Answer from the synthetic article only.',
  input: [{ role: 'staff', text: 'When does synthetic setup start?' }],
  maxOutputTokens: 1_000,
};

interface Sent { url: string; headers: Headers; body: { model?: string; output_config?: { effort?: string } } }

function fakeApi() {
  const sent: Sent[] = [];
  const fetch = vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    sent.push({
      url: input instanceof Request ? input.url : String(input),
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : {},
    });
    return Promise.resolve(new Response(JSON.stringify({
      id: 'msg_synthetic_0001', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5',
      content: [{ type: 'text', text: 'Synthetic setup starts at seven.', citations: null }],
      stop_reason: 'end_turn', stop_sequence: null, stop_details: null,
      usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    }), { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_synthetic_0001' } }));
  });
  return { fetch, sent };
}

beforeEach(() => {
  vi.stubGlobal('fetch', () => { throw new Error('A test tried to use the real network.'); });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('nothing outside a live deployment can build the live provider', () => {
  for (const environment of ['local', 'test', 'ci']) {
    it(`${environment}: the stored-key gateway cannot be built, and never reads the source or the network`, async () => {
      const source: StoredCredentialSource = { read: vi.fn(() => Promise.resolve({ on: true as const, apiKey: KEY })) };
      const { fetch } = fakeApi();
      expect(() => createStoredCredentialGateway({
        env: { ...DEPLOYED, RI_ENVIRONMENT: environment }, source, fetch,
        spendReservations: () => { throw new Error('the ledger must not be built'); },
      })).toThrow(ModelAccessError);
      expect(source.read).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    });
  }

  it.each([
    { VERCEL_REGION: undefined }, { VERCEL_ENV: 'development' }, { VERCEL_ENV: 'production' }, { NODE_ENV: 'test' },
  ])('rejects copied deployment configuration outside hosted Preview (%j)', (override) => {
    const source = { read: vi.fn() };
    const spendReservations = vi.fn();
    const { fetch } = fakeApi();
    expect(() => createStoredCredentialGateway({ env: { ...DEPLOYED, ...override }, source, fetch, spendReservations }))
      .toThrow(/hosted Vercel runtime that matches RI_ENVIRONMENT/);
    expect(source.read).not.toHaveBeenCalled();
    expect(spendReservations).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('production answers only in its own Vercel production runtime, never a preview one carrying its settings', () => {
    const source = { read: () => Promise.resolve({ on: false as const }) };
    const spendReservations = () => { throw new Error('the ledger was built'); };
    const production = { ...DEPLOYED, RI_ENVIRONMENT: 'deployed-production' };
    // The environment check comes first: a refusal never gets as far as the ledger.
    expect(() => createStoredCredentialGateway({ env: production, source, spendReservations }))
      .toThrow(/hosted Vercel runtime that matches RI_ENVIRONMENT/);
    expect(() => createStoredCredentialGateway({ env: { ...DEPLOYED, VERCEL_ENV: 'production' }, source, spendReservations }))
      .toThrow(/matches RI_ENVIRONMENT/);
    // Matching production gets past the check and on to building the ledger.
    expect(() => createStoredCredentialGateway({ env: { ...production, VERCEL_ENV: 'production' }, source, spendReservations }))
      .toThrow(/the ledger was built/);
  });

  it('the key provider factory accepts only a live decision the gateway issued', () => {
    const forged: LiveModelAccess = { mode: 'live', environment: 'deployed-preview', allowedModels: ['claude-sonnet-5-5'] };
    expect(() => createStoredKeyProviderFactory(KEY)(DEPLOYED, forged)).toThrow(/issued by the model gateway/);
    // A local process is decided mock, so there is no live decision to hand it.
    expect(decideModelAccess({ ...DEPLOYED, RI_ENVIRONMENT: 'local' }).mode).toBe('mock');
    const real = decideModelAccess(DEPLOYED);
    if (real.mode !== 'live') throw new Error('expected live');
    expect(() => createStoredKeyProviderFactory(KEY)({ ...DEPLOYED, VERCEL_REGION: undefined }, real))
      .toThrow(/hosted Vercel runtime that matches RI_ENVIRONMENT/);
    expect(createStoredKeyProviderFactory(KEY)(DEPLOYED, real).kind).toBe('live');
    // The stored-key client gives up before the function does, so its spend reservation settles.
    const provider = createStoredKeyProviderFactory(KEY)(DEPLOYED, real) as unknown as { client: { timeout: number } };
    expect(provider.client.timeout).toBe(MODEL_CALL_TIMEOUT_MS);
  });

  it('refuses to run beside any other credential, so there is exactly one source', () => {
    const real = decideModelAccess(DEPLOYED);
    if (real.mode !== 'live') throw new Error('expected live');
    for (const extra of [{ ANTHROPIC_API_KEY: 'synthetic' }, { RI_CLAUDE_CREDENTIAL: 'api-key' }, { ANTHROPIC_FEDERATION_RULE_ID: 'x' }]) {
      expect(() => createStoredKeyProviderFactory(KEY)({ ...DEPLOYED, ...extra }, real)).toThrow(/must not be set/);
    }
  });

  it('an environment credential has no effect on a gateway that is not live', async () => {
    const { fetch } = fakeApi();
    const gateway = createModelGateway({
      env: { ...DEPLOYED, RI_ENVIRONMENT: 'local', RI_CLAUDE_CREDENTIAL: 'api-key', ANTHROPIC_API_KEY: KEY },
      liveProviderFactory: createStoredKeyProviderFactory(KEY, { fetch }),
    });
    expect(gateway.access.mode).toBe('mock');
    await gateway.complete(request);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses to start on missing settings, naming them and never a value', () => {
    for (const drop of ['RI_MODEL_EFFORT', 'RI_MODEL_MONTHLY_LIMIT_USD', 'RI_MODEL_BILLING_RESET_DAY']) {
      const env = Object.fromEntries(Object.entries(DEPLOYED).filter(([name]) => name !== drop));
      expect(() => createStoredCredentialGateway({
        env, source: { read: () => Promise.resolve({ on: false as const }) }, spendReservations: () => { throw new Error('unreachable'); },
      })).toThrow(ModelAccessError);
    }
  });
});

describe('answering with the stored key', () => {
  let db: PgliteDatabase;
  beforeAll(async () => { db = await sharedDatabase(); }, 60_000);
  beforeEach(async () => emptyDatabase(db));
  afterAll(async () => db.close());

  function live(options: { fetch?: ReturnType<typeof fakeApi>['fetch']; available?: boolean } = {}) {
    const api = fakeApi();
    const clock = { t: START };
    const settings = new ModelSettings({ db, sealer: new Sealer(testCipher()), environment: 'preview', available: options.available ?? true, now: () => clock.t });
    const gateway = createStoredCredentialGateway({
      env: DEPLOYED, source: settings.runtime, fetch: options.fetch ?? api.fetch, now: () => clock.t,
      spendReservations: (spend) => new PostgresSpendLedger(db, spend),
    });
    return { api, settings, gateway, clock };
  }

  const spent = async () => (await db.admin<{ settled: string; reserved: string }>(
    `SELECT coalesce(sum(settled_micros), 0) AS settled, coalesce(sum(reserved_micros), 0) AS reserved FROM idk.spend_periods`))[0] ?? { settled: '0', reserved: '0' };

  it('answers with the mock, and touches no network, until a key is stored and live answers are turned on', async () => {
    const { api, gateway, settings } = live();
    expect(gateway.access.mode).toBe('live');
    const mock = await gateway.complete(request);
    expect(mock.text).toContain('mock');
    await settings.setCredential(BEN, KEY);
    expect((await gateway.complete(request)).text).toContain('mock');
    expect(api.fetch).not.toHaveBeenCalled();
    expect(await db.admin('SELECT 1 FROM idk.spend_entries')).toEqual([]);
  });

  it('then calls the model with that key, the pinned model and effort, and records the spend', async () => {
    const { api, gateway, settings } = live();
    await settings.setCredential(BEN, KEY);
    await settings.setLive(BEN, true);
    const result = await gateway.complete(request);
    expect(result.text).toBe('Synthetic setup starts at seven.');
    expect(api.sent).toHaveLength(1);
    expect(api.sent[0]?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(api.sent[0]?.headers.get('authorization')).toBe(`Bearer ${KEY}`);
    expect(api.sent[0]?.body.model).toBe('claude-sonnet-5-5');
    expect(api.sent[0]?.body.output_config?.effort).toBe('medium');
    // 1000 input at $2/MTok and 200 output at $10/MTok = $0.004, settled; nothing left reserved.
    const totals = await spent();
    expect(Number(totals.settled)).toBe(4_000);
    expect(Number(totals.reserved)).toBe(0);
    expect(await db.admin(`SELECT limit_micros FROM idk.spend_periods`)).toEqual([{ limit_micros: 120000000 }]);
    // Streaming goes the same way.
    const deltas: string[] = [];
    await gateway.stream?.(request, { onDelta: (t) => { deltas.push(t); } });
    expect(deltas.join('')).toBe('Synthetic setup starts at seven.');
    expect(api.sent).toHaveLength(2);
  });

  it('goes back to the mock the moment live answers are turned off, and stops at once when the key is cleared', async () => {
    const { api, gateway, settings } = live();
    await settings.setCredential(BEN, KEY);
    await settings.setLive(BEN, true);
    await gateway.complete(request);
    await settings.setLive(BEN, false);
    expect((await gateway.complete(request)).text).toContain('mock');
    await settings.setLive(BEN, true);
    await settings.clearCredential(BEN);
    expect((await gateway.complete(request)).text).toContain('mock');
    expect(api.fetch).toHaveBeenCalledTimes(1);
  });

  it('uses a rotated key on the very next call', async () => {
    const { api, gateway, settings } = live();
    await settings.setCredential(BEN, KEY);
    await settings.setLive(BEN, true);
    await gateway.complete(request);
    const next = `sk-synthetic-${randomBytes(24).toString('hex')}`;
    await settings.setCredential(BEN, next);
    await gateway.complete(request);
    expect(api.sent.map((s) => s.headers.get('authorization'))).toEqual([`Bearer ${KEY}`, `Bearer ${next}`]);
  });

  it('keeps the US$120 limit: a call that would pass it is refused before any request is made', async () => {
    const { api, gateway, settings } = live();
    await settings.setCredential(BEN, KEY);
    await settings.setLive(BEN, true);
    // The clock is 2026-12-10, in the period that began on 2026-11-23. US$119.80 is spent, and a
    // call is reserved at no less than US$0.72, so the next one would pass US$120.
    await db.admin(`INSERT INTO idk.spend_periods (period_start, limit_micros, reserved_micros, settled_micros) VALUES ('2026-11-23', 120000000, 0, 119800000)`);
    await expect(gateway.complete(request)).rejects.toBeInstanceOf(ModelSpendLimitError);
    expect(api.fetch).not.toHaveBeenCalled();
  });

  it('charges nothing for a request refused before it is sent', async () => {
    const { api, gateway, settings } = live();
    await settings.setCredential(BEN, KEY);
    await settings.setLive(BEN, true);
    await expect(gateway.complete({ ...request, input: [] })).rejects.toMatchObject({ failure: 'invalid_request' });
    expect(api.fetch).not.toHaveBeenCalled();
    const totals = await spent();
    expect(Number(totals.settled)).toBe(0);
    expect(Number(totals.reserved)).toBe(0);
  });

  it('records only a live billing_error and refuses another call without hitting the provider', async () => {
    const failing = vi.fn((): Promise<Response> => Promise.resolve(new Response(JSON.stringify({
      type: 'error', error: { type: 'billing_error', message: 'synthetic billing failure' },
    }), { status: 402, headers: { 'content-type': 'application/json' } })));
    const { gateway, settings } = live({ fetch: failing });
    await settings.setCredential(BEN, KEY);
    await settings.setLive(BEN, true);
    await expect(gateway.complete(request)).rejects.toThrow();
    expect((await settings.status(BEN)).providerExhausted).toBe(true);
    await expect(gateway.complete(request)).rejects.toThrow(/usage is exhausted/);
    expect(failing).toHaveBeenCalledTimes(1);
  });

  it.each([429, 529])('does not turn HTTP %i into a provider billing stop', async (status) => {
    const failing = vi.fn((): Promise<Response> => Promise.resolve(new Response(JSON.stringify({
      type: 'error', error: { type: status === 429 ? 'rate_limit_error' : 'overloaded_error', message: 'synthetic' },
    }), { status, headers: { 'content-type': 'application/json' } })));
    const { gateway, settings } = live({ fetch: failing });
    await settings.setCredential(BEN, KEY);
    await settings.setLive(BEN, true);
    await expect(gateway.complete(request)).rejects.toThrow();
    expect((await settings.status(BEN)).providerExhausted).toBe(false);
  });

  it('answers nothing, and calls nothing, while idk has stopped itself, even if live answers were on', async () => {
    const { api, gateway, settings } = live();
    await settings.setCredential(BEN, KEY);
    await settings.setLive(BEN, true);
    await db.admin(`UPDATE idk.kill_switches SET engaged = true, reason = 'x'`);
    await expect(gateway.complete(request)).rejects.toBeInstanceOf(ModelAccessError);
    expect(api.fetch).not.toHaveBeenCalled();
  });

  it('refuses, with no model call, when the stored key cannot be opened', async () => {
    const { api, settings } = live();
    await settings.setCredential(BEN, KEY);
    await settings.setLive(BEN, true);
    const wrong = new ModelSettings({ db, sealer: new Sealer(testCipher({ keys: { 'another-2026a': new Uint8Array(randomBytes(32)) } })), environment: 'preview', available: true });
    const brokenGateway = createStoredCredentialGateway({
      env: DEPLOYED, source: wrong.runtime, fetch: api.fetch, spendReservations: (s) => new PostgresSpendLedger(db, s),
    });
    await expect(brokenGateway.complete(request)).rejects.toBeInstanceOf(ModelAccessError);
    expect(api.fetch).not.toHaveBeenCalled();
  });

  it('hides even a vendor echo of the key from errors and SDK debug logs, without retrying the HTTP attempt', async () => {
    vi.stubEnv('ANTHROPIC_LOG', 'debug');
    const logs = (['debug', 'info', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined));
    const failing = vi.fn((): Promise<Response> => Promise.resolve(new Response(JSON.stringify({
      type: 'error', error: { type: 'api_error', message: `synthetic echo: ${KEY}` },
    }), { status: 500, headers: { 'content-type': 'application/json' } })));
    const { gateway, settings } = live({ fetch: failing });
    await settings.setCredential(BEN, KEY);
    await settings.setLive(BEN, true);
    const error = await gateway.complete(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(JSON.stringify(error)).not.toContain(KEY);
    expect((error as Error).message).not.toContain(KEY);
    expect(String((error as Error).stack)).not.toContain(KEY);
    expect(failing).toHaveBeenCalledTimes(1);
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  });
});
