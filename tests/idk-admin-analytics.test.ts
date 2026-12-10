import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAdminAnalytics } from '../src/model-gateway/admin-analytics.js';
import { decideModelAccess, type LiveModelAccess } from '../src/model-gateway/gateway.js';

const env = { RI_ENVIRONMENT: 'deployed-preview', RI_MODEL_CALLS: 'enabled', RI_MODEL_ALLOWLIST: 'synthetic', VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_REGION: 'sin1' };
const key = 'sk-ant-admin-synthetic-test';
afterEach(() => vi.unstubAllGlobals());

describe('admin analytics runtime', () => {
  it('refuses local and forged access before constructing the client', () => {
    const forged = { mode: 'live', environment: 'deployed-preview', allowedModels: ['synthetic'] } as LiveModelAccess;
    expect(() => createAdminAnalytics(env, forged, key)).toThrow();
    const access = decideModelAccess(env) as LiveModelAccess;
    expect(() => createAdminAnalytics({ ...env, NODE_ENV: 'test' }, access, key)).toThrow();
    expect(() => createAdminAnalytics({ ...env, VERCEL_ENV: 'development' }, access, key)).toThrow();
  });

  it('sums fractional cents and preserves the freshness watermark with a fake transport', async () => {
    vi.stubGlobal('fetch', () => { throw new Error('network forbidden'); });
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      data: [{ cost: { amount: '250.25', currency: 'USD' } }], has_more: false, next_page: null,
      data_refreshed_at: '2026-12-23T03:00:00Z',
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const access = decideModelAccess(env) as LiveModelAccess;
    const client = createAdminAnalytics(env, access, key, fetcher);
    await expect(client.cost(new Date('2026-12-23T00:00:00Z'), new Date('2026-12-23T04:00:00Z')))
      .resolves.toEqual({ spentUsd: 2.5025, refreshedAt: '2026-12-23T03:00:00Z' });
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
