import type { ActorScope, Database } from '../../../ports/idk/database.js';
import type { PersonContext } from '../../../ports/idk/request-context.js';
import type { AdminCostReading } from '../../../model-gateway/admin-analytics.js';
import { billingPeriodContaining } from '../../../model-gateway/spend-guard.js';
import { usagePeriod } from '../../../model-gateway/usage-period.js';
import { at, Sealer } from '../sealing.js';

const RUNTIME: ActorScope = { role: 'app', actorId: 'service:admin-analytics', audiences: [] };
const ASK_SPEND_SCOPE: ActorScope = { role: 'app', actorId: 'service:ask-spend', audiences: [] };
const FIVE_MINUTES = 300_000;
type Stamp = string | Date;
const iso = (value: Stamp) => new Date(value).toISOString();

export interface UsageSettings { limitUsd: number; resetDay: number; resetHour: number; resetMinute: number }
export interface UsageReading {
  percent: number | null;
  resetsAt: string;
  updatedAt: string | null;
  source: 'admin' | 'ledger';
  spentUsd: number | null;
  limitUsd: number;
  failed: boolean;
  settings: UsageSettings;
}
export interface UsageOptions {
  db: Database;
  sealer: Sealer;
  environment: 'preview' | 'production';
  now?: () => number;
  /** Omitted in local/test/mock: the real client cannot be constructed there. */
  readCost?: (key: string, start: Date, end: Date) => Promise<AdminCostReading>;
}

/** Shared cross-instance cost cache. Never answers or changes the spend ledger. */
export class UsageService {
  readonly #now: () => number;
  constructor(readonly options: UsageOptions) { this.#now = options.now ?? Date.now; }

  async read(): Promise<UsageReading> {
    const now = new Date(this.#now());
    const result = await this.options.db.transaction(RUNTIME, async (tx) => {
      // A lock serializes checking and updating the cache, including across serverless instances.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('idk.usage-cache:' || $1, 0))`, [this.options.environment]);
      const config = await tx.query<{ limit_usd: string; reset_day: number; reset_hour: number; reset_minute: number }>(
        `SELECT limit_usd, reset_day, reset_hour, reset_minute FROM idk.usage_settings WHERE environment = $1`, [this.options.environment]);
      const settings = config.rows[0];
      const limitUsd = Number(settings?.limit_usd ?? 120);
      const configured: UsageSettings = { limitUsd, resetDay: settings?.reset_day ?? 23, resetHour: settings?.reset_hour ?? 0, resetMinute: settings?.reset_minute ?? 0 };
      const period = usagePeriod(now, configured.resetDay, configured.resetHour, configured.resetMinute);
      const keyRow = await tx.query<{ api_key_enc: unknown }>(`SELECT api_key_enc FROM idk.admin_credential WHERE environment = $1`, [this.options.environment]);
      if (!keyRow.rows[0]) return { source: 'ledger' as const, limitUsd, period, configured, cost: null, updated: null, failed: false };
      const prior = await tx.query<{ period_start: Stamp; last_attempt: Stamp; updated_at: Stamp | null; spent_usd: string | null; vendor_limit_usd: string | null; failed: boolean }>(
        `SELECT period_start, last_attempt, updated_at, spent_usd, vendor_limit_usd, failed FROM idk.usage_cache WHERE environment = $1`, [this.options.environment]);
      const cached = prior.rows[0];
      const samePeriod = cached !== undefined && iso(cached.period_start) === period.start.toISOString();
      let cost = samePeriod && cached.spent_usd !== null ? Number(cached.spent_usd) : null;
      let updated = samePeriod && cached.updated_at !== null ? iso(cached.updated_at) : null;
      let failed = samePeriod ? cached.failed : false;
      let vendorLimit = samePeriod && cached.vendor_limit_usd !== null ? Number(cached.vendor_limit_usd) : null;
      const due = cached === undefined || now.getTime() - new Date(cached.last_attempt).getTime() >= FIVE_MINUTES;
      if (due && this.options.readCost) {
        try {
          const key = await this.options.sealer.openText(keyRow.rows[0].api_key_enc, at.adminCredential(this.options.environment));
          const reading = await this.options.readCost(key, period.start, now);
          if (!Number.isFinite(reading.spentUsd) || reading.spentUsd < 0 || !Number.isFinite(Date.parse(reading.refreshedAt))) throw new Error('Invalid cost reading');
          cost = reading.spentUsd;
          vendorLimit = reading.limitUsd !== undefined && Number.isFinite(reading.limitUsd) && reading.limitUsd > 0 ? reading.limitUsd : null;
          updated = new Date(reading.refreshedAt).toISOString();
          failed = false;
        } catch {
          // No provider response or credential is ever recorded or logged.
          failed = true;
        }
        await tx.query(`INSERT INTO idk.usage_cache (environment, period_start, last_attempt, updated_at, spent_usd, failed, vendor_limit_usd)
          VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (environment) DO UPDATE SET
          period_start = EXCLUDED.period_start, last_attempt = EXCLUDED.last_attempt, updated_at = EXCLUDED.updated_at,
          spent_usd = EXCLUDED.spent_usd, failed = EXCLUDED.failed, vendor_limit_usd = EXCLUDED.vendor_limit_usd`,
        [this.options.environment, period.start.toISOString(), now.toISOString(), updated, cost, failed, vendorLimit]);
      }
      return { source: 'admin' as const, limitUsd: vendorLimit ?? limitUsd, period, configured, cost, updated, failed };
    });
    if (result.source === 'admin') return {
      percent: result.cost === null ? null : Math.min(100, Math.max(0, Math.round(result.cost / result.limitUsd * 100))),
      resetsAt: billingPeriodContaining(now, 23).end.toISOString(), updatedAt: result.updated, source: result.source,
      spentUsd: result.cost, limitUsd: result.limitUsd, failed: result.failed, settings: result.configured,
    };
    // The fallback is idk's ledger, not a guess at organization credit balance.
    const ledgerPeriod = billingPeriodContaining(now, 23);
    const ledger = await this.options.db.transaction(ASK_SPEND_SCOPE, (tx) => tx.query<{ spent: string; limit_micros: string }>(
      `SELECT settled_micros + reserved_micros AS spent, limit_micros FROM idk.spend_periods WHERE period_start = $1`, [ledgerPeriod.start.toISOString().slice(0, 10)]));
    const spent = Number(ledger.rows[0]?.spent ?? 0) / 1_000_000;
    const limit = Number(ledger.rows[0]?.limit_micros ?? 120_000_000) / 1_000_000;
    return { percent: Math.min(100, Math.max(0, Math.round(spent / limit * 100))), resetsAt: ledgerPeriod.end.toISOString(), updatedAt: now.toISOString(), source: 'ledger', spentUsd: spent, limitUsd: limit, failed: false, settings: result.configured };
  }

  /** Only durable ledger, latch and provider billing exhaustion may stop answers. */
  async availability(): Promise<{ reason: 'budget' | 'provider' | 'paused' | null; resetsAt: string }> {
    const period = billingPeriodContaining(new Date(this.#now()), 23);
    const [ledger, provider] = await Promise.all([
      this.options.db.transaction(ASK_SPEND_SCOPE, async (tx) => {
        const spend = await tx.query<{ exhausted: boolean }>(`SELECT settled_micros + reserved_micros >= limit_micros AS exhausted FROM idk.spend_periods WHERE period_start = $1`, [period.start.toISOString().slice(0, 10)]);
        const latch = await tx.query<{ engaged: boolean }>(`SELECT engaged FROM idk.kill_switches WHERE name = 'model-calls'`);
        const exhausted = await tx.query(`SELECT 1 FROM idk.budget_exhaustion WHERE period_start = $1`, [period.start.toISOString().slice(0, 10)]);
        return { paused: latch.rows[0]?.engaged === true, budget: spend.rows[0]?.exhausted === true || exhausted.rowCount > 0 };
      }),
      this.options.db.transaction(RUNTIME, async (tx) => {
        const row = await tx.query(`SELECT 1 FROM idk.provider_exhaustion WHERE environment = $1 AND period_start = $2`, [this.options.environment, period.start.toISOString()]);
        return row.rowCount > 0;
      }),
    ]);
    const reason = ledger.paused ? 'paused' : provider ? 'provider' : ledger.budget ? 'budget' : null;
    return { reason, resetsAt: period.end.toISOString() };
  }

  async configure(operator: PersonContext, settings: UsageSettings): Promise<void> {
    if (!operator.capabilities.has('operate')) throw new Error('forbidden');
    usagePeriod(new Date(this.#now()), settings.resetDay, settings.resetHour, settings.resetMinute);
    if (!Number.isFinite(settings.limitUsd) || settings.limitUsd <= 0 || settings.limitUsd > 1_000_000) throw new Error('invalid limit');
    await this.options.db.transaction({ role: 'worker', actorId: operator.principal.id, audiences: [] }, async (tx) => {
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('idk.usage-cache:' || $1, 0))`, [this.options.environment]);
      await tx.query(`INSERT INTO idk.usage_settings (environment, limit_usd, reset_day, reset_hour, reset_minute) VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (environment) DO UPDATE SET limit_usd = EXCLUDED.limit_usd, reset_day = EXCLUDED.reset_day,
        reset_hour = EXCLUDED.reset_hour, reset_minute = EXCLUDED.reset_minute`,
      [this.options.environment, settings.limitUsd, settings.resetDay, settings.resetHour, settings.resetMinute]);
      await tx.query(`UPDATE idk.usage_cache SET spent_usd = NULL, updated_at = NULL, failed = false WHERE environment = $1`, [this.options.environment]);
    });
  }
}
