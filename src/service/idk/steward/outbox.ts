import { backoffMs } from '../../../domain/idk/steward.js';
import type { ActorScope, Database } from '../../../ports/idk/database.js';
import {
  AmbiguousDeliveryError, RejectedDeliveryError, type ChatRecipient, type StewardChatChannel,
} from '../../../ports/idk/steward-runtime.js';
import { switchedOff } from './control-plane.js';
import { FORGET_TEXT } from '../jobs/queue.js';

/** A message held because delivery is off is forgotten after a week. */
const MAX_HOLD_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Delivers the Google Chat messages Bananabot chose to send (founder decision #59). Nothing here
 * decides to send anything. Off unless delivery is enabled and a channel is composed; until then
 * every message stays pending and says why. A delivery whose result is unknown becomes
 * `uncertain` and is not retried by guessing. A message about a question that was taken back is
 * cancelled, never sent. A message to an asker is addressed at delivery time, from the question's
 * receipt, so Bananabot never holds or names the person.
 *
 * Notices to the founder and Basecamp work items (kinds `steward-notice`, `steward-work-item`)
 * are retired; migration 0010 cancelled any that were pending, and this drain never picks them up.
 */

export const CHAT_KIND = 'steward-chat';

export type StoredRecipient = { readonly kind: 'asker'; readonly caseId: string } | { readonly kind: 'space'; readonly space: string };

export interface OutboxOptions {
  readonly db: Database;
  readonly clock: () => number;
  /** The scheduled runner's scope: the worker role, as the runner's own actor. */
  readonly scope: ActorScope;
  readonly deliveryEnabled: boolean;
  readonly chat?: StewardChatChannel | undefined;
  readonly maxAttempts?: number;
}

interface Item {
  idempotency_key: string;
  attempt: number;
  payload: { text?: string; recipient?: StoredRecipient };
  gap_case_id: string | null;
  created_at?: string | Date;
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

type Outcome = { ok: true; ref: string } | { ok: false; kind: 'ambiguous' | 'rejected' | 'failed' | 'cancelled'; error: string };

const at = (ms: number) => new Date(ms).toISOString();
const HOLD_MS = 60 * 60_000;
const CLAIM_MS = 10 * 60_000;

export class StewardOutbox {
  constructor(private readonly options: OutboxOptions) {}

  async drain(limit = 10): Promise<DrainSummary> {
    const { db, clock, scope, deliveryEnabled, chat } = this.options;
    const counts = { switchedOff: false, delivered: 0, held: 0, cancelled: 0, retried: 0, uncertain: 0, dead: 0 };
    const claimed = await db.transaction(scope, async (tx) => {
      if (await switchedOff(tx)) {
        counts.switchedOff = true;
        return [];
      }
      const now = clock();
      const due = await tx.query<Item & { case_status: string | null; pending_reason: string | null }>(
        `SELECT o.idempotency_key, o.attempt, o.payload, o.gap_case_id, o.created_at, o.pending_reason, c.status AS case_status
         FROM idk.steward_outbox o LEFT JOIN idk.gap_cases c ON c.id = o.gap_case_id
         WHERE o.state = 'pending' AND o.kind = $3 AND o.next_attempt_at <= $1::timestamptz
         ORDER BY o.next_attempt_at, o.idempotency_key LIMIT $2 FOR UPDATE OF o SKIP LOCKED`,
        [at(now), Math.max(1, Math.min(50, limit)), CHAT_KIND]);
      const ready: Item[] = [];
      for (const item of due.rows) {
        if (item.pending_reason === 'delivering') {
          // An earlier drain claimed this and stopped before it recorded the result: the message
          // may have been posted. Like any ambiguous delivery, it is not sent again by guessing.
          await tx.query(`UPDATE idk.steward_outbox SET state = 'uncertain', pending_reason = 'uncertain',
            last_error = 'The delivery stopped before its result was recorded.', payload = ${FORGET_TEXT}
            WHERE idempotency_key = $1`, [item.idempotency_key]);
          counts.uncertain += 1;
        } else if (item.case_status === 'withdrawn') {
          await tx.query(`UPDATE idk.steward_outbox SET state = 'cancelled', pending_reason = 'the question was taken back',
            payload = ${FORGET_TEXT} WHERE idempotency_key = $1`, [item.idempotency_key]);
          counts.cancelled += 1;
        } else if ((!deliveryEnabled || chat === undefined) && item.created_at !== undefined
            && now - new Date(item.created_at).getTime() > MAX_HOLD_MS) {
          // Held too long with nowhere to go: give up and forget the words, keep the trace.
          await tx.query(`UPDATE idk.steward_outbox SET state = 'cancelled', pending_reason = 'expired undelivered',
            payload = ${FORGET_TEXT} WHERE idempotency_key = $1`, [item.idempotency_key]);
          counts.cancelled += 1;
        } else if (!deliveryEnabled || chat === undefined) {
          await tx.query(`UPDATE idk.steward_outbox SET pending_reason = $2, next_attempt_at = $3::timestamptz
            WHERE idempotency_key = $1`,
          [item.idempotency_key, deliveryEnabled ? 'no-destination' : 'delivery-disabled', at(now + HOLD_MS)]);
          counts.held += 1;
        } else {
          // Claimed, not yet sending: a drain that stops before it reaches this one leaves it to be
          // tried again. It is marked delivering only just before it is sent.
          await tx.query(`UPDATE idk.steward_outbox SET attempt = attempt + 1, pending_reason = 'claimed',
            next_attempt_at = $2::timestamptz WHERE idempotency_key = $1`, [item.idempotency_key, at(now + CLAIM_MS)]);
          ready.push({ ...item, attempt: item.attempt + 1 });
        }
      }
      return ready;
    });

    for (const item of claimed) {
      try {
        await this.#settle(item, await this.#deliver(item), counts);
      } catch {
        // A read or a write here failed. The message stays claimed if it was not sent, and is tried
        // again later; if it was being sent, it stays delivering and is not sent again by guessing.
        // Either way the rest of the batch goes on.
      }
    }
    return counts;
  }

  async #settle(item: Item, outcome: Outcome, counts: { delivered: number; uncertain: number; dead: number; cancelled: number; retried: number }) {
    const { db, clock, scope } = this.options;
    await db.transaction(scope, async (tx) => {
      const now = clock();
      if (outcome.ok) {
        await tx.query(`UPDATE idk.steward_outbox SET state = 'delivered', delivered_at = $2::timestamptz, receipt_ref = $3,
          pending_reason = NULL, last_error = NULL, payload = ${FORGET_TEXT} WHERE idempotency_key = $1`,
        [item.idempotency_key, at(now), outcome.ref]);
        counts.delivered += 1;
        return;
      }
      const dead = outcome.kind === 'rejected' || item.attempt >= (this.options.maxAttempts ?? 5);
      const state = outcome.kind === 'cancelled' ? 'cancelled'
        : outcome.kind === 'ambiguous' ? 'uncertain' : dead ? 'dead' : 'pending';
      await tx.query(`UPDATE idk.steward_outbox SET state = $2, pending_reason = $3, last_error = $4,
        next_attempt_at = $5::timestamptz,
        payload = CASE WHEN $2 IN ('cancelled', 'dead', 'uncertain') THEN ${FORGET_TEXT} ELSE payload END
        WHERE idempotency_key = $1`,
      [item.idempotency_key, state, state === 'pending' ? 'retrying' : state, outcome.error.slice(0, 300),
        at(now + backoffMs(item.attempt))]);
      if (state === 'uncertain') counts.uncertain += 1;
      else if (state === 'dead') counts.dead += 1;
      else if (state === 'cancelled') counts.cancelled += 1;
      else counts.retried += 1;
    });
  }

  /** Who the message goes to now. A question taken back since the claim cancels it. */
  async #recipient(item: Item): Promise<ChatRecipient | 'cancelled' | null> {
    const stored = item.payload.recipient;
    if (item.gap_case_id !== null) {
      const found = await this.options.db.transaction(this.options.scope, async (tx) =>
        (await tx.query<{ status: string; owner_id: string | null }>(
          `SELECT c.status, r.owner_id FROM idk.gap_cases c LEFT JOIN idk.gap_receipts r ON r.id = c.receipt_id
           WHERE c.id = $1`, [item.gap_case_id])).rows[0]);
      if (found === undefined || found.status === 'withdrawn') return 'cancelled';
      if (stored?.kind === 'asker') return found.owner_id === null ? 'cancelled' : { kind: 'person', personId: found.owner_id };
    }
    if (stored?.kind === 'space') return { kind: 'space', space: stored.space };
    return null;
  }

  async #deliver(item: Item): Promise<Outcome> {
    const recipient = await this.#recipient(item);
    if (recipient === 'cancelled') return { ok: false, kind: 'cancelled', error: 'the question was taken back' };
    if (recipient === null || this.options.chat === undefined) return { ok: false, kind: 'rejected', error: 'no recipient' };
    // From here the message may reach the chat space. If this drain stops before the result is
    // recorded, the next one finds it delivering and does not send it again.
    await this.options.db.transaction(this.options.scope, async (tx) => {
      await tx.query(`UPDATE idk.steward_outbox SET pending_reason = 'delivering' WHERE idempotency_key = $1`, [item.idempotency_key]);
    });
    try {
      const sent = await this.options.chat.send({ idempotencyKey: item.idempotency_key, recipient, text: item.payload.text ?? '' });
      return { ok: true, ref: sent.deliveryRef };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'delivery failed';
      if (error instanceof AmbiguousDeliveryError) return { ok: false, kind: 'ambiguous', error: message };
      if (error instanceof RejectedDeliveryError) return { ok: false, kind: 'rejected', error: message };
      return { ok: false, kind: 'failed', error: message };
    }
  }
}
