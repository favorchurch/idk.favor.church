import { ModelAccessError, ModelSpendLimitError } from '../../model-gateway/errors.js';
import { billingPeriodContaining, costOfUsage, type SpendLimitConfig } from '../../model-gateway/spend-guard.js';
import type { SpendReservations } from '../../model-gateway/spend-reservations.js';
import type { ModelUsage } from '../../model-gateway/types.js';
import type { ActorScope, Database, Queryable } from '../../ports/idk/database.js';

/** The kill switch every instance reads before a paid call. */
export const MODEL_CALLS_SWITCH = 'model-calls';

/**
 * Ask's spend, run as the interactive role on the service's own behalf: no person, no audiences.
 * Row policies (0005) limit it to `principal = 'ask'` entries; 0007 lets it engage the latch and
 * never release it.
 */
export const ASK_SPEND_SCOPE: ActorScope = { role: 'app', actorId: 'service:ask-spend', audiences: [] };

const MICROS = 1_000_000;
const toMicros = (usd: number) => Math.ceil(usd * MICROS);

function periodStart(at: Date, resetDay: number): { key: string; start: Date; end: Date } {
  const period = billingPeriodContaining(at, resetDay);
  return { key: period.start.toISOString().slice(0, 10), ...period };
}

class LedgerRefused extends Error {}

/**
 * The durable spend ledger in Postgres (`idk.spend_periods`, `idk.spend_entries`,
 * `idk.kill_switches`). Holds nothing in memory: two instances, or two of these objects on one
 * database, see exactly the same state, which is the point.
 *
 * Armed means the `model-calls` row exists with `engaged = false`, written by an operator after
 * they checked spend at the vendor. No row is unarmed; an engaged row is latched. Either refuses.
 */
export class PostgresSpendLedger implements SpendReservations {
  constructor(
    private readonly db: Database,
    private readonly config: SpendLimitConfig,
    private readonly scope: ActorScope = ASK_SPEND_SCOPE,
  ) {}

  async reserve(input: { callId: string; model: string; purpose: string; at: Date }): Promise<void> {
    const price = this.config.prices[input.model];
    if (price === undefined) {
      throw new ModelAccessError('The requested model has no configured price, so its spend cannot be limited. No model was called.');
    }
    const period = periodStart(input.at, this.config.resetDay);
    const limitMicros = toMicros(this.config.limitUsd);
    let outcome: { kind: 'reserved' } | { kind: 'limit'; spentMicros: number } | { kind: 'refused'; reason: string };
    try {
      outcome = await this.db.transaction(this.scope, async (tx) => {
        const latch = await tx.query<{ engaged: boolean }>(
          `SELECT engaged FROM idk.kill_switches WHERE name = $1`, [MODEL_CALLS_SWITCH]);
        const row = latch.rows[0];
        if (row === undefined) return { kind: 'refused' as const, reason: 'not armed' };
        if (row.engaged) return { kind: 'refused' as const, reason: 'latched' };
        await tx.query(
          `INSERT INTO idk.spend_periods (period_start, limit_micros) VALUES ($1, $2)
           ON CONFLICT (period_start) DO UPDATE SET limit_micros = EXCLUDED.limit_micros`,
          [period.key, limitMicros]);
        // The upsert locks the period row, serializing this repair with reservations and settlements.
        // A refusal for a large reservation does not mean that the whole budget is exhausted.
        await tx.query(`DELETE FROM idk.budget_exhaustion WHERE period_start = $1 AND EXISTS
          (SELECT 1 FROM idk.spend_periods WHERE period_start = $1 AND settled_micros + reserved_micros < limit_micros)`, [period.key]);
        const amount = await this.#unknownCallMicros(tx, period.key, toMicros(price.unknownCallUsd));
        const updated = await tx.query<{ settled_micros: string }>(
          `UPDATE idk.spend_periods SET reserved_micros = reserved_micros + $2
           WHERE period_start = $1 AND settled_micros + reserved_micros + $2 <= limit_micros
           RETURNING settled_micros`, [period.key, amount]);
        if (updated.rowCount === 0) {
          const spent = await tx.query<{ spent: string }>(
            `SELECT settled_micros + reserved_micros AS spent FROM idk.spend_periods WHERE period_start = $1`, [period.key]);
          await tx.query(`INSERT INTO idk.budget_exhaustion (period_start, observed_at)
            SELECT period_start, $2 FROM idk.spend_periods
            WHERE period_start = $1 AND settled_micros + reserved_micros >= limit_micros
            ON CONFLICT DO NOTHING`, [period.key, input.at.toISOString()]);
          return { kind: 'limit' as const, spentMicros: Number(spent.rows[0]?.spent ?? limitMicros) };
        }
        await tx.query(
          `INSERT INTO idk.spend_entries (call_id, period_start, principal, model, reserved_micros, state, created_at)
           VALUES ($1, $2, 'ask', $3, $4, 'reserved', $5)`,
          [input.callId, period.key, input.model, amount, input.at.toISOString()]);
        return { kind: 'reserved' as const };
      });
    } catch {
      await this.trip('the spend ledger could not be read or written');
      throw new ModelAccessError("The spend ledger could not be read, so this period's model spend is unknown. No model was called.");
    }
    if (outcome.kind === 'refused') {
      // A missing row also means an operator intentionally turned live off. A turn that read
      // the key just before that must not turn an ordinary off into a spend-failure latch.
      throw new ModelAccessError(
        outcome.reason === 'latched'
          ? 'Model calls are switched off for every instance until an operator checks spend and re-arms the ledger. No model was called.'
          : 'The spend ledger is not armed, so spend cannot be trusted. Check spend at the vendor, then arm it. No model was called.',
      );
    }
    if (outcome.kind === 'limit') {
      throw new ModelSpendLimitError(outcome.spentMicros / MICROS, this.config.limitUsd, period.start, period.end);
    }
  }

  async settle(input: { callId: string; model: string; usage: ModelUsage | null; at: Date }): Promise<void> {
    try {
      const settled = await this.db.transaction(this.scope, async (tx) => {
        const entry = await tx.query<{ period_start: string; reserved_micros: string; state: string }>(
          `SELECT period_start::text AS period_start, reserved_micros, state FROM idk.spend_entries
           WHERE call_id = $1 FOR UPDATE`, [input.callId]);
        const row = entry.rows[0];
        if (row === undefined || row.state !== 'reserved') throw new LedgerRefused('no open reservation');
        const price = this.config.prices[input.model];
        if (price === undefined) throw new LedgerRefused('no price');
        const reserved = Number(row.reserved_micros);
        let cost: number;
        let state: 'settled' | 'unknown';
        if (input.usage === null) {
          cost = await this.#unknownCallMicros(tx, row.period_start, toMicros(price.unknownCallUsd));
          state = 'unknown';
        } else {
          cost = toMicros(costOfUsage({
            inputTokens: input.usage.inputTokens,
            outputTokens: input.usage.outputTokens,
            cacheReadInputTokens: input.usage.cacheReadInputTokens ?? 0,
            cacheWriteInputTokens: input.usage.cacheWriteInputTokens ?? 0,
          }, price));
          state = 'settled';
        }
        await tx.query(
          `UPDATE idk.spend_entries SET settled_micros = $2, state = $3, settled_at = $4 WHERE call_id = $1`,
          [input.callId, cost, state, input.at.toISOString()]);
        // The limit may be passed by a settled call: it is checked before calls, never by refusing to record.
        await tx.query(
          `UPDATE idk.spend_periods SET reserved_micros = greatest(reserved_micros - $2, 0),
             settled_micros = settled_micros + $3 WHERE period_start = $1`,
          [row.period_start, reserved, cost]);
        // An in-flight reservation can settle for less; let the next reserve re-evaluate the budget.
        await tx.query(`DELETE FROM idk.budget_exhaustion WHERE period_start = $1 AND EXISTS
          (SELECT 1 FROM idk.spend_periods WHERE period_start = $1 AND settled_micros + reserved_micros < limit_micros)`, [row.period_start]);
        return true;
      });
      if (!settled) throw new LedgerRefused('not settled');
    } catch (error) {
      await this.trip('a model call could not be settled in the spend ledger');
      throw error;
    }
  }

  /**
   * Engage the latch for every instance. Best effort: if even this write fails the database is out
   * of reach, and then every instance's reservation fails too, which refuses all the same.
   */
  async trip(reason: string): Promise<void> {
    try {
      await this.db.transaction(this.scope, (tx) => tx.query(
        `INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at) VALUES ($1, true, $2, $3, now())
         ON CONFLICT (name) DO UPDATE SET engaged = true, reason = EXCLUDED.reason, set_by = EXCLUDED.set_by, set_at = EXCLUDED.set_at`,
        [MODEL_CALLS_SWITCH, reason, this.scope.actorId ?? 'system']));
    } catch {
      // Nothing more can be done from here; see above.
    }
  }

  /** The charge for a call whose cost is not known: the larger of the floor and the dearest known call. */
  async #unknownCallMicros(tx: Queryable, period: string, floor: number): Promise<number> {
    const dearest = await tx.query<{ dearest: string | null }>(
      `SELECT max(settled_micros) AS dearest FROM idk.spend_entries WHERE period_start = $1 AND state = 'settled'`, [period]);
    return Math.max(floor, Number(dearest.rows[0]?.dearest ?? 0));
  }
}
