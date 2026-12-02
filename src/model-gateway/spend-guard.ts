import { z } from 'zod';
import type { EnvSource } from '../config/environment.js';
import { ModelAccessError, ModelSpendLimitError } from './errors.js';
import type { UsageRecord } from './types.js';
import type { UsageLedger } from './usage-ledger.js';

/**
 * The gateway's own monthly spend limit. The workspace spend limit in the
 * vendor's console is the authority; this is a second, earlier stop that is
 * computed from the gateway's usage records and refuses before a call is made.
 *
 * Rules, each covered by a test in tests/spend-guard.test.ts:
 *
 * - **Configuration, never a guess.** A live gateway needs the limit and the
 *   reset day. Missing or malformed values stop the gateway from starting.
 * - **The period is computed in UTC.** A period starts at 00:00:00.000 UTC on
 *   the reset day and ends at the same instant a month later. When the reset
 *   day does not exist in a month (the 31st in April, the 29th to 31st in
 *   February), that month's reset falls on its last day.
 * - **Spend counts live calls only.** Mock calls cost nothing.
 * - **Unknown usage is costed high, never as zero.** A record whose token
 *   counts are unknown (the call failed after it was sent) is charged the
 *   larger of the model's `unknownCallUsd` and the dearest known call in the
 *   same period.
 * - **A record for a model with no configured price stops all calls.** The
 *   guard cannot cost it, so it refuses rather than guesses.
 * - **An unreadable ledger stops all calls.**
 *
 * The limit can be overshot, by a bounded amount: the check happens before a
 * call, and a call's cost is only known after it ends. Every call already in
 * flight when the limit is reached completes and is billed, so the overshoot
 * is at most the cost of the calls running concurrently at that moment, plus
 * the one call that crossed the limit. A usage record that fails to be written
 * is not counted at all, which is why the console limit stays the authority.
 */

export const SPEND_ENV = {
  limitUsd: 'RI_MODEL_MONTHLY_LIMIT_USD',
  resetDay: 'RI_MODEL_BILLING_RESET_DAY',
  prices: 'RI_MODEL_PRICES',
  armed: 'RI_USAGE_LEDGER_ARMED',
} as const;

/** US dollars per million tokens, plus the charge for a call of unknown usage. */
export interface ModelPrice {
  /** Uncached input tokens. */
  readonly inputPerMTok: number;
  readonly outputPerMTok: number;
  /** Cache hits and refreshes. */
  readonly cacheReadPerMTok: number;
  /**
   * Cache writes, at the 1-hour rate (2x base input). The provider only ever
   * asks for the 1-hour cache, so the cheaper 5-minute rate does not arise.
   */
  readonly cacheWritePerMTok: number;
  /** Floor charge for a call whose usage is unknown. */
  readonly unknownCallUsd: number;
}

export type PriceTable = Readonly<Record<string, ModelPrice>>;

/**
 * Default prices. Source: Anthropic's pricing page,
 * https://platform.claude.com/docs/en/about-claude/pricing, read 2026-12-01, cache-write rate re-read 2026-12-02
 * (first-party Claude API, global routing, standard speed, no batch discount).
 * Override per model with RI_MODEL_PRICES; check the page before relying on
 * these.
 *
 * `unknownCallUsd` is not a vendor price. It is this repository's assumption
 * of an expensive call: 100,000 input tokens and 32,000 output tokens, with
 * the input priced at the dearest way it can be billed. Since the provider asks
 * for the one-hour cache, that is a one-hour cache write (US$4.00/MTok, above
 * the US$2.00 uncached rate), so for claude-sonnet-5-5 it is
 * 0.40 + 0.32 = US$0.72. Reassessed 2026-12-02 when the cache became one hour.
 */
export const DEFAULT_MODEL_PRICES: PriceTable = {
  'claude-sonnet-5-5': {
    inputPerMTok: 2,
    outputPerMTok: 10,
    cacheReadPerMTok: 0.1,
    cacheWritePerMTok: 4,
    unknownCallUsd: 0.72,
  },
};

export interface SpendLimitConfig {
  readonly limitUsd: number;
  /** Day of the month, 1 to 31, on which a period starts (UTC). */
  readonly resetDay: number;
  readonly prices: PriceTable;
  /**
   * The marker the ledger must hold before any live call. An empty ledger
   * reads as "nothing spent", so a store that lost its data on a crash would
   * otherwise reopen the whole monthly limit. The marker is lost with the
   * data, so a wiped ledger refuses calls until an operator checks spend at
   * the vendor and arms it again. Required whenever live calls are enabled.
   */
  readonly armedAs?: string;
}

const nonNegative = z.number().nonnegative();
const PriceOverrideSchema = z.record(
  z.string().min(1),
  z
    .object({
      inputPerMTok: nonNegative,
      outputPerMTok: nonNegative,
      cacheReadPerMTok: nonNegative,
      cacheWritePerMTok: nonNegative,
      unknownCallUsd: nonNegative,
    })
    .strict(),
);

function parsePriceOverrides(raw: string | undefined): PriceTable {
  if (raw === undefined || raw.trim() === '') {
    return {};
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new ModelAccessError(`${SPEND_ENV.prices} is not valid JSON.`);
  }
  const parsed = PriceOverrideSchema.safeParse(json);
  if (!parsed.success) {
    throw new ModelAccessError(
      `${SPEND_ENV.prices} must map model IDs to objects with inputPerMTok, outputPerMTok, ` +
        'cacheReadPerMTok, cacheWritePerMTok and unknownCallUsd, each a non-negative number.',
    );
  }
  return parsed.data;
}

/** Read the spend limit from the environment. Throws rather than guess. */
export function parseSpendLimitConfig(env: EnvSource): SpendLimitConfig {
  const rawLimit = env[SPEND_ENV.limitUsd]?.trim() ?? '';
  if (!/^\d+(\.\d{1,2})?$/.test(rawLimit) || Number(rawLimit) <= 0) {
    throw new ModelAccessError(
      `${SPEND_ENV.limitUsd} must be set to a positive amount in US dollars, for example "120", ` +
        'before live model calls are enabled.',
    );
  }
  const rawDay = env[SPEND_ENV.resetDay]?.trim() ?? '';
  const resetDay = /^\d{1,2}$/.test(rawDay) ? Number(rawDay) : Number.NaN;
  if (!(resetDay >= 1 && resetDay <= 31)) {
    throw new ModelAccessError(
      `${SPEND_ENV.resetDay} must be set to a day of the month from 1 to 31 ` +
        'before live model calls are enabled.',
    );
  }
  const armedAs = env[SPEND_ENV.armed]?.trim() ?? '';
  if (!/^[A-Za-z0-9:._-]{8,80}$/.test(armedAs)) {
    throw new ModelAccessError(
      `${SPEND_ENV.armed} must be set, 8 to 80 letters, digits or ":._-", to the marker an operator ` +
        'wrote to the usage ledger, before live model calls are enabled.',
    );
  }
  return {
    limitUsd: Number(rawLimit),
    resetDay,
    armedAs,
    prices: { ...DEFAULT_MODEL_PRICES, ...parsePriceOverrides(env[SPEND_ENV.prices]) },
  };
}

export interface BillingPeriod {
  /** Inclusive. */
  readonly start: Date;
  /** Exclusive. */
  readonly end: Date;
}

function resetInstant(year: number, monthIndex: number, resetDay: number): number {
  // Date.UTC normalises an out-of-range month, so December + 1 is next January.
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  return Date.UTC(year, monthIndex, Math.min(resetDay, daysInMonth));
}

/** The billing period that contains `instant`. All arithmetic is in UTC. */
export function billingPeriodContaining(instant: Date, resetDay: number): BillingPeriod {
  const year = instant.getUTCFullYear();
  const month = instant.getUTCMonth();
  const thisMonthsReset = resetInstant(year, month, resetDay);
  if (instant.getTime() >= thisMonthsReset) {
    return { start: new Date(thisMonthsReset), end: new Date(resetInstant(year, month + 1, resetDay)) };
  }
  return { start: new Date(resetInstant(year, month - 1, resetDay)), end: new Date(thisMonthsReset) };
}

interface KnownUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadInputTokens: number;
  readonly cacheWriteInputTokens: number;
}

/** Cost in US dollars of a call whose usage is known. */
export function costOfUsage(usage: KnownUsage, price: ModelPrice): number {
  return (
    (usage.inputTokens * price.inputPerMTok +
      usage.outputTokens * price.outputPerMTok +
      usage.cacheReadInputTokens * price.cacheReadPerMTok +
      usage.cacheWriteInputTokens * price.cacheWritePerMTok) /
    1_000_000
  );
}

function knownUsage(record: UsageRecord): KnownUsage | null {
  const { inputTokens, outputTokens, cacheReadInputTokens, cacheWriteInputTokens } = record;
  if (
    inputTokens === null ||
    outputTokens === null ||
    cacheReadInputTokens === null ||
    cacheWriteInputTokens === null
  ) {
    return null;
  }
  return { inputTokens, outputTokens, cacheReadInputTokens, cacheWriteInputTokens };
}

/** What the live calls recorded in `period` cost, under the rules above. */
export function periodSpendUsd(
  records: readonly UsageRecord[],
  period: BillingPeriod,
  prices: PriceTable,
): number {
  const start = period.start.getTime();
  const end = period.end.getTime();
  let known = 0;
  let dearestKnownCall = 0;
  const unknownModels: string[] = [];

  for (const record of records) {
    const at = Date.parse(record.at);
    if (record.providerKind !== 'live' || !(at >= start && at < end)) {
      continue;
    }
    const price = prices[record.model];
    if (price === undefined) {
      throw new ModelAccessError(
        'The usage ledger holds a live call for a model with no configured price. ' +
          `Add it to ${SPEND_ENV.prices} so this period's spend can be costed.`,
      );
    }
    const usage = knownUsage(record);
    if (usage === null) {
      unknownModels.push(record.model);
      continue;
    }
    const cost = costOfUsage(usage, price);
    known += cost;
    dearestKnownCall = Math.max(dearestKnownCall, cost);
  }

  let unknown = 0;
  for (const model of unknownModels) {
    // The price exists: it was checked in the loop above.
    unknown += Math.max(prices[model]?.unknownCallUsd ?? 0, dearestKnownCall);
  }
  return known + unknown;
}

/**
 * Refuse before calling once the current period's spend has reached the
 * limit. Throws `ModelSpendLimitError` at or over the limit, and
 * `ModelAccessError` if the ledger cannot be read.
 */
export async function assertWithinSpendLimit(
  ledger: UsageLedger,
  config: SpendLimitConfig,
  now: Date,
): Promise<void> {
  const period = billingPeriodContaining(now, config.resetDay);
  if (config.armedAs !== undefined) {
    let marker: string | null;
    try {
      marker = ledger.armedMarker === undefined ? null : await ledger.armedMarker();
    } catch {
      throw new ModelAccessError('The usage ledger could not be read, so its arming is unknown. No model was called.');
    }
    if (marker !== config.armedAs) {
      throw new ModelAccessError(
        'The usage ledger is not armed, or was reset (for example by a store restart that lost its data), ' +
          "so this period's spend cannot be trusted. Check spend at the vendor, then arm the ledger again. " +
          'No model was called.',
      );
    }
  }
  let records: readonly UsageRecord[];
  try {
    records = await ledger.recordsBetween(period.start, period.end);
  } catch {
    throw new ModelAccessError(
      "The usage ledger could not be read, so this period's model spend is unknown. No model was called.",
    );
  }
  const spent = periodSpendUsd(records, period, config.prices);
  if (spent >= config.limitUsd) {
    throw new ModelSpendLimitError(spent, config.limitUsd, period.start, period.end);
  }
}
