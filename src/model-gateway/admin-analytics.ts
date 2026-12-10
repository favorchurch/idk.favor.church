import Anthropic from '@anthropic-ai/sdk';
import { assertStoredKeyConfiguration, CLAUDE_API_BASE_URL } from './claude-client.js';
import { ModelAccessError } from './errors.js';
import { isIssuedLiveAccess, type LiveModelAccess } from './gateway.js';
import type { EnvSource } from '../config/environment.js';

/** A cost reading, before credits, and the vendor's freshness watermark. */
export interface AdminCostReading {
  readonly spentUsd: number;
  readonly refreshedAt: string;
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
    maxRetries: 0, fetchOptions: { redirect: 'error' },
  });
  return {
    async cost(start: Date, end: Date): Promise<AdminCostReading> {
      const startMs = start.getTime();
      const endMs = Math.floor(end.getTime() / 60_000) * 60_000;
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs % 60_000 || endMs <= startMs) {
        throw new Error('Invalid analytics period.');
      }
      let cents = 0;
      let refreshedAt: string | null = null;
      // One-minute buckets preserve a configured minute-boundary reset. The API permits at most
      // 24 hours per 1m request, so split and page; no filters or dimensions omit organization spend.
      for (let from = startMs; from < endMs;) {
        const until = Math.min(from + 86_400_000, endMs);
        let page = await client.beta.organization.analytics.cost.list({
          starting_at: new Date(from).toISOString(), ending_at: new Date(until).toISOString(),
          time_bucket_width: '1m', limit: 1000,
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
          page = await page.getNextPage();
        }
        from = until;
      }
      if (refreshedAt === null) throw new Error('Analytics not yet available.');
      return { spentUsd: cents / 100, refreshedAt };
    },
  };
}
