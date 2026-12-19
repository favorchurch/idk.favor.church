import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAdminAnalytics } from '../src/model-gateway/admin-analytics.js';

const env = { RI_ENVIRONMENT: 'deployed-preview', RI_MODEL_CALLS: 'enabled', RI_MODEL_ALLOWLIST: 'synthetic', VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_REGION: 'sin1' };
const key = 'sk-ant-admin-synthetic-test';
afterEach(() => vi.unstubAllGlobals());

describe('admin analytics runtime', () => {
  it('refuses local, test and development runtimes before constructing the client', () => {
    expect(() => createAdminAnalytics({ ...env, NODE_ENV: 'test' }, key)).toThrow();
    expect(() => createAdminAnalytics({ ...env, VERCEL_ENV: 'development' }, key)).toThrow();
    expect(() => createAdminAnalytics({ ...env, VERCEL: undefined }, key)).toThrow();
    expect(() => createAdminAnalytics({ ...env, ANTHROPIC_API_KEY: 'sk-ant-synthetic' }, key)).toThrow();
  });

  it('reads cost in the hosted production runtime while answers are the mock', () => {
    const prod = { RI_ENVIRONMENT: 'deployed-production', RI_MODEL_CALLS: 'mock', VERCEL: '1', VERCEL_ENV: 'production', VERCEL_REGION: 'sin1' };
    expect(() => createAdminAnalytics(prod, key)).not.toThrow();
    expect(() => createAdminAnalytics(prod, 'not-an-admin-key')).toThrow();
  });

  it('falls back to daily legacy cost and reads the optional organization limit', async () => {
    vi.stubGlobal('fetch', () => { throw new Error('network forbidden'); });
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/analytics/cost')) return new Response(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'unavailable' } }), { status: 404, headers: { 'content-type': 'application/json' } });
      const data = url.includes('/cost_report')
        ? { data: [{ ending_at: '2026-12-24T00:00:00Z', results: [{ amount: '123.45', currency: 'USD' }] }], has_more: false, next_page: null }
        : { data: [{ scope: { type: 'organization' }, period: 'monthly', is_enabled: true, amount: '15000', currency: 'USD' }], has_more: false, next_page: null };
      return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const client = createAdminAnalytics(env, key, fetcher);
    await expect(client.cost(new Date('2026-12-23T00:00:00Z'), new Date('2026-12-25T00:00:00Z')))
      .resolves.toEqual({ spentUsd: 1.2345, refreshedAt: '2026-12-24T00:00:00Z', limitUsd: 150 });
  });

  it('sums fractional cents and preserves the freshness watermark with a fake transport', async () => {
    vi.stubGlobal('fetch', () => { throw new Error('network forbidden'); });
    const fetcher = vi.fn(async (input: string | URL | Request) => new Response(JSON.stringify(String(input).includes('spend_limits')
      ? { data: [], has_more: false, next_page: null }
      : { data: [{ cost: { amount: '250.25', currency: 'USD' } }], has_more: false, next_page: null, data_refreshed_at: '2026-12-23T03:00:00Z' }),
    { status: 200, headers: { 'content-type': 'application/json' } }));
    const client = createAdminAnalytics(env, key, fetcher);
    await expect(client.cost(new Date('2026-12-23T00:00:00Z'), new Date('2026-12-23T04:00:00Z')))
      .resolves.toEqual({ spentUsd: 2.5025, refreshedAt: '2026-12-23T03:00:00Z' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
