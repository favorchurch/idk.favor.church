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
    expect((await usage.availability()).reason).toBe('budget');
  });
  it('reads the local ledger if no admin credential is set', async () => {
    const usage = new UsageService({ db, sealer: new Sealer(testCipher()), environment: 'preview', now: () => START });
    expect(await usage.read()).toMatchObject({ source: 'ledger', percent: 0, limitUsd: 120 });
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
