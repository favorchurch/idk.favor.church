import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import { UsageService } from '../src/service/idk/model/usage.js';
import { ModelSettings } from '../src/service/idk/model/settings.js';
import { Sealer } from '../src/service/idk/sealing.js';
import { emptyDatabase, fakeAuthenticator, ORIGIN, PEOPLE, sharedDatabase, START } from './idk-ask-support.js';
import { createUsageRoutes } from '../src/service/idk/model/usage-routes.js';
import { createService } from '../src/service/router.js';
import { testCipher } from './idk-sealing-support.js';

let db: PgliteDatabase;
beforeAll(async () => { db = await sharedDatabase(); }, 60_000);
beforeEach(async () => emptyDatabase(db));
afterAll(async () => db.close());

describe('shared usage cache', () => {
  it('gates public usage by Ask and exposes only the approved fields', async () => {
    const usage = new UsageService({ db, sealer: new Sealer(testCipher()), environment: 'preview', now: () => START });
    const service = createService({ environment: 'test', modelMode: 'mock', routes: createUsageRoutes(fakeAuthenticator, ORIGIN, usage) });
    const call = (person: string | null, path: string) => service(new Request(`${ORIGIN}${path}`, { headers: person ? { 'x-synthetic-person': person } : {} }));
    expect((await call(null, '/v1/usage')).status).toBe(401);
    expect((await call('ana', '/v1/admin/model/usage')).status).toBe(404);
    const response = await call('ana', '/v1/usage');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(Object.keys(await response.json() as Record<string, unknown>).sort()).toEqual(['percent', 'resetsAt', 'updatedAt']);
  });
  it('says the reading resets when its configured period ends, and refuses a limit too small to store', async () => {
    const sealer = new Sealer(testCipher());
    const operator = PEOPLE['ben'];
    if (!operator) throw new Error('missing synthetic operator');
    const settings = new ModelSettings({ db, sealer, environment: 'preview', available: false, now: () => START });
    await settings.setAdminCredential(operator, 'sk-ant-admin-synthetic-value');
    const readCost = vi.fn().mockResolvedValue({ spentUsd: 10, refreshedAt: new Date(START).toISOString() });
    const usage = new UsageService({ db, sealer, environment: 'preview', now: () => START, readCost });
    await usage.configure(operator, { limitUsd: 100, resetDay: 1, resetHour: 0, resetMinute: 0 });
    const service = createService({ environment: 'test', modelMode: 'mock', routes: createUsageRoutes(fakeAuthenticator, ORIGIN, usage) });
    const reading = await service(new Request(`${ORIGIN}/v1/admin/model/usage`, { headers: { 'x-synthetic-person': 'ben' } }));
    expect(reading.status).toBe(200);
    expect((await reading.json() as { resetsAt: string }).resetsAt).toBe('2027-01-01T00:00:00.000Z');
    const tiny = await service(new Request(`${ORIGIN}/v1/admin/model/usage`, {
      method: 'PUT',
      headers: { 'x-synthetic-person': 'ben', origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ limitUsd: 0.00001, resetDay: 1, resetHour: 0, resetMinute: 0 }),
    }));
    expect(tiny.status).toBe(400);
  });
  it('shows 100% for durable provider billing or the spend latch, and never confuses a cost percentage with exhaustion', async () => {
    const sealer = new Sealer(testCipher());
    const settings = new ModelSettings({ db, sealer, environment: 'preview', available: false, now: () => START });
    const usage = new UsageService({ db, sealer, environment: 'preview', now: () => START });
    expect((await usage.availability()).reason).toBe(null);
    if (!settings.runtime.markProviderExhausted) throw new Error('missing provider exhaustion handler');
    await settings.runtime.markProviderExhausted();
    expect((await usage.availability()).reason).toBe('provider');
    const service = createService({ environment: 'test', modelMode: 'mock', routes: createUsageRoutes(fakeAuthenticator, ORIGIN, usage) });
    const result = await service(new Request(`${ORIGIN}/v1/usage`, { headers: { 'x-synthetic-person': 'ana' } }));
    expect(await result.json()).toMatchObject({ percent: 100 });
    const operator = PEOPLE['ben'];
    if (!operator) throw new Error('missing synthetic operator');
    await settings.clearProviderExhaustion(operator);
    expect((await usage.availability()).reason).toBe(null);
    await db.admin(`INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at) VALUES ('model-calls', true, 'synthetic', 'service:ask-spend', now())`);
    expect((await usage.availability()).reason).toBe('paused');
    const next = new UsageService({ db, sealer, environment: 'preview', now: () => Date.parse('2026-12-23T00:00:00Z') });
    expect((await next.availability()).reason).toBe('paused');
  });
  it('distinguishes ledger exhaustion from provider billing or a latch', async () => {
    const usage = new UsageService({ db, sealer: new Sealer(testCipher()), environment: 'preview', now: () => START });
    await db.admin(`INSERT INTO idk.budget_exhaustion (period_start, observed_at) VALUES ('2026-11-23', now())`);
    expect((await usage.availability()).reason).toBe(null); // stale refusal row alone is not exhaustion
    await db.admin(`INSERT INTO idk.spend_periods (period_start, limit_micros, settled_micros) VALUES ('2026-11-23', 100, 100)`);
    expect((await usage.availability()).reason).toBe('budget');
    const next = new UsageService({ db, sealer: new Sealer(testCipher()), environment: 'preview', now: () => Date.parse('2026-12-23T00:00:00Z') });
    expect((await next.availability()).reason).toBe(null);
  });
  it('reads the local ledger if no admin credential is set', async () => {
    const usage = new UsageService({ db, sealer: new Sealer(testCipher()), environment: 'preview', now: () => START });
    expect(await usage.read()).toMatchObject({ source: 'ledger', percent: 0, limitUsd: 120 });
  });
  it('makes no percent of this period from a cost read before it began', async () => {
    const sealer = new Sealer(testCipher());
    const operator = PEOPLE['ben'];
    if (!operator) throw new Error('missing synthetic operator');
    const settings = new ModelSettings({ db, sealer, environment: 'preview', available: false, now: () => START });
    await settings.setAdminCredential(operator, 'sk-ant-admin-synthetic-value');
    const before = new UsageService({ db, sealer, environment: 'preview', now: () => START,
      readCost: vi.fn().mockResolvedValue({ spentUsd: 116, refreshedAt: new Date(START).toISOString() }) });
    expect(await before.read()).toMatchObject({ spentUsd: 116, percent: 97 });
    // The next period, with the cost read failing every time.
    const after = Date.parse('2026-12-24T00:00:00Z');
    const next = new UsageService({ db, sealer, environment: 'preview', now: () => after,
      readCost: vi.fn().mockRejectedValue(new Error('synthetic outage')) });
    await next.read();
    expect(await next.read()).toMatchObject({ percent: null, failed: true });
  });

  it('releases the cache lock during refresh and preserves a stale reading after settings change', async () => {
    const sealer = new Sealer(testCipher());
    const operator = PEOPLE['ben'];
    if (!operator) throw new Error('missing synthetic operator');
    const settings = new ModelSettings({ db, sealer, environment: 'preview', available: false, now: () => START });
    await settings.setAdminCredential(operator, 'sk-ant-admin-synthetic-value');
    let resolve!: (value: { spentUsd: number; refreshedAt: string }) => void;
    const readCost = vi.fn().mockResolvedValueOnce({ spentUsd: 30, refreshedAt: new Date(START).toISOString() })
      .mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const usage = new UsageService({ db, sealer, environment: 'preview', now: () => START, readCost });
    await usage.read();
    await usage.configure(operator, { limitUsd: 100, resetDay: 22, resetHour: 0, resetMinute: 0 });
    const pending = usage.read();
    await vi.waitFor(() => expect(resolve).toBeDefined());
    expect(await usage.read()).toMatchObject({ spentUsd: 30, failed: true });
    await usage.configure(operator, { limitUsd: 90, resetDay: 21, resetHour: 0, resetMinute: 0 });
    resolve({ spentUsd: 99, refreshedAt: new Date(START).toISOString() });
    expect(await pending).toMatchObject({ spentUsd: 30, failed: true });
    const audit = await db.admin(`SELECT action FROM idk.audit_log WHERE action = 'admin.model.usage-settings-changed'`);
    expect(audit).toHaveLength(2);
  });
  it('shares refreshes between instances and keeps the last value on failure', async () => {
    let now = START;
    const sealer = new Sealer(testCipher());
    const operator = PEOPLE['ben'];
    if (!operator) throw new Error('missing synthetic operator');
    const settings = new ModelSettings({ db, sealer, environment: 'preview', available: false, now: () => now });
    await settings.setAdminCredential(operator, 'sk-ant-admin-synthetic-value');
    const readCost = vi.fn().mockResolvedValueOnce({ spentUsd: 30, refreshedAt: new Date(START - 60_000).toISOString() }).mockRejectedValueOnce(new Error('synthetic failure'));
    const options = { db, sealer, environment: 'preview' as const, now: () => now, readCost };
    const first = new UsageService(options);
    const second = new UsageService(options);
    expect(await first.read()).toMatchObject({ source: 'admin', percent: 25, failed: false });
    expect(await second.read()).toMatchObject({ source: 'admin', percent: 25, failed: false });
    expect(readCost).toHaveBeenCalledTimes(1);
    now += 300_001;
    expect(await second.read()).toMatchObject({ source: 'admin', percent: 25, failed: true });
    expect(readCost).toHaveBeenCalledTimes(2);
    await settings.clearAdminCredential(operator);
    expect(await first.read()).toMatchObject({ source: 'ledger', percent: 0 });
  });
});
