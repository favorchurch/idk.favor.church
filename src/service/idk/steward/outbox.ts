import { backoffMs } from '../../../domain/idk/steward.js';
import type { ActorScope, Database, Queryable } from '../../../ports/idk/database.js';
import {
  AmbiguousDeliveryError, RejectedDeliveryError,
  type StewardNoticeChannel, type StewardWorkItemChannel,
} from '../../../ports/idk/steward-runtime.js';
import { switchedOff } from './control-plane.js';

/**
 * Delivers Bananabot's outbox: notices to the founder and Bananabot's own work items. Off unless
 * delivery is enabled and a destination is composed; until then every item stays pending and
 * says why. A delivery whose result is unknown becomes `uncertain` and is not retried by
 * guessing. An item about a question that was taken back is cancelled, never sent. Receipts are
 * updated only from a delivery that succeeded.
 */

export interface OutboxOptions {
  readonly db: Database;
  readonly clock: () => number;
  /** The scheduled runner's scope: the worker role, as the runner's own actor. */
  readonly scope: ActorScope;
  readonly deliveryEnabled: boolean;
  readonly notices?: StewardNoticeChannel | undefined;
  readonly workItems?: StewardWorkItemChannel | undefined;
  readonly maxAttempts?: number;
}

interface Item {
  idempotency_key: string;
  kind: 'steward-notice' | 'steward-work-item' | 'knowledge-publication';
  record_id: string;
  attempt: number;
  payload: { text?: string; title?: string; body?: string };
  gap_case_id: string | null;
}

export interface DrainSummary {
  readonly switchedOff: boolean;
  readonly delivered: number;
  readonly held: number;
  readonly cancelled: number;
  readonly retried: number;
  readonly uncertain: number;
  readonly dead: number;
}

const at = (ms: number) => new Date(ms).toISOString();
const HOLD_MS = 60 * 60_000;
const CLAIM_MS = 10 * 60_000;

export class StewardOutbox {
  constructor(private readonly options: OutboxOptions) {}

  async drain(limit = 10): Promise<DrainSummary> {
    const { db, clock, scope, deliveryEnabled } = this.options;
    const counts = { switchedOff: false, delivered: 0, held: 0, cancelled: 0, retried: 0, uncertain: 0, dead: 0 };
    const claimed = await db.transaction(scope, async (tx) => {
      if (await switchedOff(tx)) {
        counts.switchedOff = true;
        return [];
      }
      const now = clock();
      const due = await tx.query<Item & { case_status: string | null }>(
        `SELECT o.idempotency_key, o.kind, o.record_id, o.attempt, o.payload, o.gap_case_id, c.status AS case_status
         FROM idk.steward_outbox o LEFT JOIN idk.gap_cases c ON c.id = o.gap_case_id
         WHERE o.state = 'pending' AND o.kind IN ('steward-notice', 'steward-work-item') AND o.next_attempt_at <= $1::timestamptz
         ORDER BY o.next_attempt_at, o.idempotency_key LIMIT $2 FOR UPDATE OF o SKIP LOCKED`,
        [at(now), Math.max(1, Math.min(50, limit))]);
      const ready: Item[] = [];
      for (const item of due.rows) {
        const channel = item.kind === 'steward-notice' ? this.options.notices : this.options.workItems;
        if (item.case_status === 'withdrawn') {
          await tx.query(`UPDATE idk.steward_outbox SET state = 'cancelled', pending_reason = 'the question was taken back'
            WHERE idempotency_key = $1`, [item.idempotency_key]);
          if (item.kind === 'steward-work-item') {
            await tx.query(`UPDATE idk.steward_work_items SET state = 'disabled' WHERE id = $1`, [item.record_id]);
          }
          counts.cancelled += 1;
        } else if (!deliveryEnabled || channel === undefined) {
          await tx.query(`UPDATE idk.steward_outbox SET pending_reason = $2, next_attempt_at = $3::timestamptz
            WHERE idempotency_key = $1`,
          [item.idempotency_key, deliveryEnabled ? 'no-destination' : 'delivery-disabled', at(now + HOLD_MS)]);
          counts.held += 1;
        } else {
          await tx.query(`UPDATE idk.steward_outbox SET attempt = attempt + 1, pending_reason = 'delivering',
            next_attempt_at = $2::timestamptz WHERE idempotency_key = $1`, [item.idempotency_key, at(now + CLAIM_MS)]);
          if (item.kind === 'steward-work-item') {
            await tx.query(`UPDATE idk.steward_work_items SET state = 'opening' WHERE id = $1`, [item.record_id]);
          }
          ready.push({ ...item, attempt: item.attempt + 1 });
        }
      }
      return ready;
    });

    for (const item of claimed) {
      const outcome = await this.#deliver(item);
      await db.transaction(scope, async (tx) => {
        const now = clock();
        if (outcome.ok) {
          await tx.query(`UPDATE idk.steward_outbox SET state = 'delivered', delivered_at = $2::timestamptz, receipt_ref = $3,
            pending_reason = NULL, last_error = NULL WHERE idempotency_key = $1`, [item.idempotency_key, at(now), outcome.ref]);
          await this.#recordDelivery(tx, item, outcome.ref, at(now));
          counts.delivered += 1;
          return;
        }
        const dead = outcome.kind === 'rejected' || item.attempt >= (this.options.maxAttempts ?? 5);
        const state = outcome.kind === 'cancelled' ? 'cancelled'
          : outcome.kind === 'ambiguous' ? 'uncertain' : dead ? 'dead' : 'pending';
        await tx.query(`UPDATE idk.steward_outbox SET state = $2, pending_reason = $3, last_error = $4,
          next_attempt_at = $5::timestamptz WHERE idempotency_key = $1`,
        [item.idempotency_key, state, state === 'pending' ? 'retrying' : state, outcome.error.slice(0, 300),
          at(now + backoffMs(item.attempt))]);
        if (item.kind === 'steward-work-item' && state !== 'pending') {
          await tx.query(`UPDATE idk.steward_work_items SET state = $2 WHERE id = $1`,
            [item.record_id, state === 'uncertain' ? 'opening' : state === 'cancelled' ? 'disabled' : 'failed']);
        }
        if (state === 'uncertain') counts.uncertain += 1;
        else if (state === 'dead') counts.dead += 1;
        else if (state === 'cancelled') counts.cancelled += 1;
        else counts.retried += 1;
      });
    }
    return counts;
  }

  async #deliver(item: Item): Promise<{ ok: true; ref: string; url?: string | null } |
    { ok: false; kind: 'ambiguous' | 'rejected' | 'failed' | 'cancelled'; error: string }> {
    // A last look: a question taken back since the claim is not acted on.
    if (item.gap_case_id !== null) {
      const status = await this.options.db.transaction(this.options.scope, async (tx) =>
        (await tx.query<{ status: string }>('SELECT status FROM idk.gap_cases WHERE id = $1', [item.gap_case_id])).rows[0]?.status);
      if (status === 'withdrawn') return { ok: false, kind: 'cancelled', error: 'the question was taken back' };
    }
    try {
      if (item.kind === 'steward-notice' && this.options.notices !== undefined) {
        const sent = await this.options.notices.send({ idempotencyKey: item.idempotency_key, text: item.payload.text ?? '' });
        return { ok: true, ref: sent.deliveryRef };
      }
      if (item.kind === 'steward-work-item' && this.options.workItems !== undefined) {
        const opened = await this.options.workItems.open({ idempotencyKey: item.idempotency_key,
          title: item.payload.title ?? '', body: item.payload.body ?? '' });
        return { ok: true, ref: opened.reference, url: opened.url };
      }
      return { ok: false, kind: 'rejected', error: 'no destination' };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'delivery failed';
      if (error instanceof AmbiguousDeliveryError) return { ok: false, kind: 'ambiguous', error: message };
      if (error instanceof RejectedDeliveryError) return { ok: false, kind: 'rejected', error: message };
      return { ok: false, kind: 'failed', error: message };
    }
  }

  async #recordDelivery(tx: Queryable, item: Item, ref: string, now: string) {
    if (item.kind === 'steward-work-item') {
      await tx.query(`UPDATE idk.steward_work_items SET state = 'opened', reference = $2, opened_at = $3::timestamptz WHERE id = $1`,
        [item.record_id, ref, now]);
    }
    if (item.gap_case_id === null) return;
    const kase = await tx.query<{ receipt_id: string }>('SELECT receipt_id FROM idk.gap_cases WHERE id = $1', [item.gap_case_id]);
    const receiptId = kase.rows[0]?.receipt_id;
    if (receiptId === undefined) return;
    // The worker's row policy refuses a withdrawn receipt, so this writes nothing to one.
    if (item.kind === 'steward-work-item') {
      await tx.query(`UPDATE idk.gap_receipts SET work_item_reference = $2, work_item_title = $3, updated_at = $4::timestamptz
        WHERE id = $1`, [receiptId, ref, item.payload.title ?? '', now]);
    } else {
      await tx.query(`UPDATE idk.gap_receipts SET told_founder = true, updated_at = $2::timestamptz WHERE id = $1`, [receiptId, now]);
    }
  }
}
