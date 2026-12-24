import { randomUUID } from 'node:crypto';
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
      // Claim a refresh under the cross-instance lock, but never hold it during vendor I/O.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('idk.usage-cache:' || $1, 0))`, [this.options.environment]);
      const config = await tx.query<{ limit_usd: string; reset_day: number; reset_hour: number; reset_minute: number }>(
        `SELECT limit_usd, reset_day, reset_hour, reset_minute FROM idk.usage_settings WHERE environment = $1`, [this.options.environment]);
      const settings = config.rows[0];
      const configured: UsageSettings = { limitUsd: Number(settings?.limit_usd ?? 120), resetDay: settings?.reset_day ?? 23, resetHour: settings?.reset_hour ?? 0, resetMinute: settings?.reset_minute ?? 0 };
      const period = usagePeriod(now, configured.resetDay, configured.resetHour, configured.resetMinute);
      const keyRow = await tx.query<{ api_key_enc: unknown }>(`SELECT api_key_enc FROM idk.admin_credential WHERE environment = $1`, [this.options.environment]);
      if (!keyRow.rows[0]) return { source: 'ledger' as const, configured };
      const prior = await tx.query<{ period_start: Stamp; last_attempt: Stamp; updated_at: Stamp | null; spent_usd: string | null; vendor_limit_usd: string | null; failed: boolean }>(
        `SELECT period_start, last_attempt, updated_at, spent_usd, vendor_limit_usd, failed FROM idk.usage_cache WHERE environment = $1`, [this.options.environment]);
      const cached = prior.rows[0];
      const due = !cached || now.getTime() - new Date(cached.last_attempt).getTime() >= FIVE_MINUTES;
      const claim = due && this.options.readCost ? randomUUID() : null;
      if (claim) {
        await tx.query(`INSERT INTO idk.usage_cache (environment, period_start, last_attempt, refresh_claim, updated_at, spent_usd, failed, vendor_limit_usd)
          VALUES ($1, $2, $3, $4, NULL, NULL, true, NULL) ON CONFLICT (environment) DO UPDATE SET
          period_start = EXCLUDED.period_start, last_attempt = EXCLUDED.last_attempt, refresh_claim = EXCLUDED.refresh_claim, failed = true`,
        [this.options.environment, period.start.toISOString(), now.toISOString(), claim]);
      }
      return { source: 'admin' as const, configured, period, claim, key: keyRow.rows[0].api_key_enc,
        cost: cached?.spent_usd == null ? null : Number(cached.spent_usd),
        updated: cached?.updated_at == null ? null : iso(cached.updated_at),
        failed: !!claim || (cached ? cached.failed || iso(cached.period_start) !== period.start.toISOString() : true),
        vendorLimit: cached?.vendor_limit_usd == null ? null : Number(cached.vendor_limit_usd) };
    });
    if (result.source === 'admin' && result.claim && this.options.readCost) {
      let reading: AdminCostReading | null = null;
      try {
        const key = await this.options.sealer.openText(result.key, at.adminCredential(this.options.environment));
        reading = await this.options.readCost(key, result.period.start, now);
        if (!Number.isFinite(reading.spentUsd) || reading.spentUsd < 0 || !Number.isFinite(Date.parse(reading.refreshedAt))) throw new Error('Invalid cost reading');
      } catch { reading = null; }
      if (reading) {
        const vendorLimit = reading.limitUsd !== undefined && Number.isFinite(reading.limitUsd) && reading.limitUsd > 0 ? reading.limitUsd : null;
        const committed = await this.options.db.transaction(RUNTIME, (tx) => tx.query(`UPDATE idk.usage_cache SET spent_usd = $4, updated_at = $5, vendor_limit_usd = $6, failed = false
          WHERE environment = $1 AND period_start = $2 AND refresh_claim = $3
          AND COALESCE((SELECT limit_usd FROM idk.usage_settings WHERE environment = $1), 120) = $7
          AND COALESCE((SELECT reset_day FROM idk.usage_settings WHERE environment = $1), 23) = $8
          AND COALESCE((SELECT reset_hour FROM idk.usage_settings WHERE environment = $1), 0) = $9
          AND COALESCE((SELECT reset_minute FROM idk.usage_settings WHERE environment = $1), 0) = $10`,
        [this.options.environment, result.period.start.toISOString(), result.claim, reading.spentUsd, new Date(reading.refreshedAt).toISOString(), vendorLimit,
          result.configured.limitUsd, result.configured.resetDay, result.configured.resetHour, result.configured.resetMinute]));
        if (committed.rowCount > 0) { result.cost = reading.spentUsd; result.updated = new Date(reading.refreshedAt).toISOString(); result.vendorLimit = vendorLimit; result.failed = false; }
      }
    }
    // A cost read before this period began is the last period's spending: kept for the operator, but
    // no percent of this period is made from it, or the meter would open the new period nearly full.
    const earlier = result.source === 'admin' && result.updated !== null && Date.parse(result.updated) < result.period.start.getTime();
    if (result.source === 'admin') return {
      percent: result.cost === null || earlier ? null : Math.min(100, Math.max(0, Math.round(result.cost / (result.vendorLimit ?? result.configured.limitUsd) * 100))),
      resetsAt: result.period.end.toISOString(), updatedAt: result.updated, source: result.source,
      spentUsd: result.cost, limitUsd: result.vendorLimit ?? result.configured.limitUsd, failed: result.failed, settings: result.configured,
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
        return { paused: latch.rows[0]?.engaged === true, budget: spend.rows[0]?.exhausted === true };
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
      await tx.query(`UPDATE idk.usage_cache SET last_attempt = '1970-01-01T00:00:00Z', refresh_claim = NULL, failed = true WHERE environment = $1`, [this.options.environment]);
      await tx.query(`INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id, detail)
        VALUES (now(), 'person', $1, 'admin.model.usage-settings-changed', 'model', $2, '{}')`, [operator.principal.id, this.options.environment]);
    });
  }
}
