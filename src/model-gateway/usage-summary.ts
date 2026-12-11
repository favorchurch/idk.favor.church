import type { UsageRecord } from './types.js';

/**
 * Model calls per day, counted from the usage ledger, so rate-limit hits can
 * be seen here rather than relied on in the vendor console (the founder,
 * 2026-12-02: no spend alert in-app; show rate-limit hits). Counts only.
 */
export interface UsageDay {
  /** UTC calendar day, `YYYY-MM-DD`. */
  readonly day: string;
  readonly calls: number;
  readonly failed: number;
  /** The provider said too many requests (HTTP 429). */
  readonly rateLimited: number;
  /** The provider said it was overloaded. Not our limit, but felt the same way. */
  readonly overloaded: number;
}

export interface UsageSummary {
  readonly from: string;
  readonly to: string;
  readonly totals: Omit<UsageDay, 'day'>;
  /** Oldest first. Only days with at least one call. */
  readonly days: readonly UsageDay[];
}

export function summarizeUsage(records: readonly UsageRecord[], from: Date, to: Date): UsageSummary {
  const byDay = new Map<string, { calls: number; failed: number; rateLimited: number; overloaded: number }>();
  for (const record of records) {
    const day = record.at.slice(0, 10);
    const entry = byDay.get(day) ?? { calls: 0, failed: 0, rateLimited: 0, overloaded: 0 };
    entry.calls += 1;
    if (record.outcome === 'failed') entry.failed += 1;
    if (record.failure === 'rate_limited') entry.rateLimited += 1;
    if (record.failure === 'overloaded') entry.overloaded += 1;
    byDay.set(day, entry);
  }
  const days = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, counts]) => ({ day, ...counts }));
  const totals = days.reduce(
    (sum, d) => ({
      calls: sum.calls + d.calls,
      failed: sum.failed + d.failed,
      rateLimited: sum.rateLimited + d.rateLimited,
      overloaded: sum.overloaded + d.overloaded,
    }),
    { calls: 0, failed: 0, rateLimited: 0, overloaded: 0 },
  );
  return { from: from.toISOString(), to: to.toISOString(), totals, days };
}
