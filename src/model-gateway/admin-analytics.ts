import Anthropic, { APIError } from '@anthropic-ai/sdk';
import { assertStoredKeyConfiguration, CLAUDE_API_BASE_URL } from './claude-client.js';
import { ModelAccessError } from './errors.js';
import { isIssuedLiveAccess, type LiveModelAccess } from './gateway.js';
import type { EnvSource } from '../config/environment.js';

/** A cost reading, before credits, and the vendor's freshness watermark. */
export interface AdminCostReading {
  readonly spentUsd: number;
  readonly refreshedAt: string;
  readonly limitUsd?: number;
}

/**
 * The credential is supplied only by the sealed store. The same issued live decision and hosted
 * preview gate used for answering are required before constructing an SDK client. No fallback to
 * ambient credentials or custom hosts, and no retries that could hide request counts.
 */
export function createAdminAnalytics(env: EnvSource, access: LiveModelAccess, apiKey: string, transport?: typeof fetch) {
  if (!isIssuedLiveAccess(access)) throw new ModelAccessError('A live model access decision is required.');
  assertStoredKeyConfiguration(env);
  if (!/^sk-ant-admin[\x21-\x7e]{1,500}$/.test(apiKey)) throw new ModelAccessError('An admin credential is required.');
  const client = new Anthropic({
    apiKey, baseURL: CLAUDE_API_BASE_URL, fetch: transport, logLevel: 'off', openTelemetry: false,
    maxRetries: 0, timeout: 10_000, fetchOptions: { redirect: 'error' },
  });
  async function legacy(start: Date, end: Date): Promise<AdminCostReading> {
    // Daily legacy buckets cannot faithfully represent a non-midnight reset.
    if (start.getUTCHours() || start.getUTCMinutes() || start.getUTCSeconds()) throw new Error('Legacy cost data cannot represent this reset time.');
    let page: string | undefined;
    let cents = 0;
    let refreshedAt: string | null = null;
    const seen = new Set<string>();
    for (let pages = 0; pages < 100; pages++) {
      const response = await client.get<{ data: { ending_at: string; results: { amount: string; currency: string }[] }[]; has_more: boolean; next_page: string | null }>(
        '/v1/organizations/cost_report', { query: { starting_at: start.toISOString(), ending_at: end.toISOString(), limit: 31, ...(page ? { page } : {}) } });
      if (!Array.isArray(response.data) || typeof response.has_more !== 'boolean') throw new Error('Invalid legacy cost report.');
      for (const bucket of response.data) {
        if (!Number.isFinite(Date.parse(bucket.ending_at)) || !Array.isArray(bucket.results)) throw new Error('Invalid legacy cost report.');
        if (refreshedAt === null || Date.parse(bucket.ending_at) > Date.parse(refreshedAt)) refreshedAt = bucket.ending_at;
        for (const row of bucket.results) {
          const amount = Number(row.amount);
          if (row.currency !== 'USD' || !Number.isFinite(amount) || amount < 0) throw new Error('Invalid legacy cost report.');
          cents += amount;
        }
      }
      if (!response.has_more) {
        if (refreshedAt === null) throw new Error('Legacy cost data not yet available.');
        return { spentUsd: cents / 100, refreshedAt };
      }
      if (!response.next_page || seen.has(response.next_page)) throw new Error('Invalid legacy cost pagination.');
      page = response.next_page;
      seen.add(page);
    }
    throw new Error('Legacy cost pagination exceeded the safety limit.');
  }
  return {
    async cost(start: Date, end: Date): Promise<AdminCostReading> {
      let reading: AdminCostReading;
      try { reading = await analytics(start, end); } catch (error) {
        // Unavailable legacy organizations may return 400, 403 or 404; rate limits and network
        // failures retain the cached value instead of multiplying requests.
        if (!(error instanceof APIError) || ![400, 403, 404].includes(error.status ?? 0)) throw error;
        reading = await legacy(start, end);
      }
      let limitUsd: number | undefined;
      try {
        for await (const limit of client.beta.organization.spendLimits.list()) {
          if (limit.scope.type === 'organization' && limit.period === 'monthly' && limit.is_enabled && limit.currency === 'USD' && limit.amount !== null) {
            const amount = Number(limit.amount);
            if (Number.isFinite(amount) && amount > 0) { limitUsd = amount / 100; break; }
          }
        }
      } catch { /* Optional early-access endpoint: use the operator's configured limit. */ }
      return { ...reading, ...(limitUsd === undefined ? {} : { limitUsd }) };
    },
  };
  async function analytics(start: Date, end: Date): Promise<AdminCostReading> {
      const startMs = start.getTime();
      const endMs = Math.floor(end.getTime() / 60_000) * 60_000;
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs % 60_000 || endMs <= startMs) {
        throw new Error('Invalid analytics period.');
      }
      let cents = 0;
      let refreshedAt: string | null = null;
      let requests = 0;
      // Unbucketed reports round to the hour. For a non-hour boundary use minute buckets,
      // split into at most 24-hour ranges; neither form filters out any organization cost.
      const minuteBuckets = startMs % 3_600_000 !== 0;
      for (let from = startMs; from < endMs;) {
        const until = Math.min(from + (minuteBuckets ? 86_400_000 : 31 * 86_400_000), endMs);
        if (++requests > 100) throw new Error('Analytics request limit exceeded.');
        let page = await client.beta.organization.analytics.cost.list({
          starting_at: new Date(from).toISOString(), ending_at: new Date(until).toISOString(),
          ...(minuteBuckets ? { time_bucket_width: '1m' as const } : {}), limit: 1000,
        });
        for (;;) {
          if (page.data_refreshed_at === null || !Number.isFinite(Date.parse(page.data_refreshed_at))) throw new Error('Analytics not yet available.');
          if (refreshedAt === null || Date.parse(page.data_refreshed_at) < Date.parse(refreshedAt)) refreshedAt = page.data_refreshed_at;
          for (const item of page.data) {
            const amount = Number(item.cost.amount);
            if (item.cost.currency !== 'USD' || !Number.isFinite(amount) || amount < 0) throw new Error('Invalid analytics cost.');
            cents += amount;
          }
          if (!page.hasNextPage()) break;
          if (++requests > 100) throw new Error('Analytics request limit exceeded.');
          page = await page.getNextPage();
        }
        from = until;
      }
      if (refreshedAt === null || Date.parse(refreshedAt) <= startMs) throw new Error('Analytics not yet available for this period.');
      return { spentUsd: cents / 100, refreshedAt };
  }
}
