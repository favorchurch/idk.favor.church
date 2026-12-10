import type { ModelUsage } from './types.js';

/**
 * A durable, cross-instance spend fence for live calls (ADR 0019, decision 3). Where
 * `UsageLedger` reads every record of the period back and sums it, this reserves the most a call
 * can cost before it is made and settles it after, against one row per period that every
 * instance updates atomically. Its failure latch is one row too, so a failure on one instance
 * stops paid calls on all of them.
 *
 * The rules are the spend guard's (`spend-guard.ts`), applied at reservation time:
 *
 * - A model with no configured price is refused; nothing guesses its cost.
 * - A reservation is the larger of the model's `unknownCallUsd` and the dearest call already
 *   settled this period. A call whose usage stays unknown is settled at that same amount.
 * - The period starts on the configured reset day, in UTC.
 * - A ledger that is not armed, whose latch is engaged, or that cannot be read or written, refuses
 *   and, where it still can, engages the latch.
 */
export interface SpendReservations {
  /**
   * Reserve before calling. Rejects with `ModelSpendLimitError` when the reservation would pass
   * the limit, and with `ModelAccessError` when the ledger is unarmed, latched or unreachable.
   * Nothing is called after a rejection.
   */
  reserve(input: { readonly callId: string; readonly model: string; readonly purpose: string; readonly at: Date }): Promise<void>;
  /**
   * Settle after the call, with its usage, or `null` when it is unknown (the call failed after it
   * was sent, or was stopped). Rejects if it could not be written, after engaging the latch.
   */
  settle(input: { readonly callId: string; readonly model: string; readonly usage: ModelUsage | null; readonly at: Date }): Promise<void>;
}
