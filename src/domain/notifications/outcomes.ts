import type { DeliverySkipReason, NotificationKind } from '../notification.js';

/**
 * Why a notice was not sent. The receipt reasons, plus one that can only be
 * known before a notice has a recipient and therefore before it has a key.
 */
export type NoticeSkipReason = DeliverySkipReason | 'requester-unknown';

/** Why the engine cannot say what happened to a notice. Never reported as "nothing happened". */
export type NoticeUnknownReason =
  | 'pause-switch-unavailable'
  | 'directory-unavailable'
  | 'preferences-unavailable'
  | 'ledger-unavailable'
  | 'access-check-unavailable'
  /** The delivery call rejected. The message may or may not exist; a retry reuses its ID. */
  | 'delivery-outcome-unknown'
  /** The message was delivered but its receipt could not be stored. A retry reuses its ID. */
  | 'receipt-not-recorded';

interface NoticeIdentity {
  readonly kind: NotificationKind;
  /** The provider person the notice is for. Null only when the requester is unknown. */
  readonly recipient: string | null;
  /** `deliveryDedupeKey`. Null only when there is no recipient to key on. */
  readonly dedupeKey: string | null;
}

/** What happened to one candidate notice. Carries identifiers and reasons, never content. */
export type NoticeOutcome =
  | (NoticeIdentity & {
      readonly status: 'sent';
      readonly recipient: string;
      readonly dedupeKey: string;
      readonly messageId: string;
      readonly attempt: number;
      /** The destination already held this message ID: an earlier attempt had in fact succeeded. */
      readonly alreadyAtDestination: boolean;
    })
  | (NoticeIdentity & { readonly status: 'skipped'; readonly reason: NoticeSkipReason })
  | (NoticeIdentity & {
      readonly status: 'failed';
      readonly recipient: string;
      readonly dedupeKey: string;
      readonly messageId: string;
      readonly attempt: number;
      readonly retryable: boolean;
    })
  | (NoticeIdentity & { readonly status: 'unknown'; readonly reason: NoticeUnknownReason });

export type RunOutcome =
  /** The hint was not even a well-formed pointer. Nothing was read. */
  | { readonly status: 'rejected'; readonly reason: 'invalid-hint' }
  /** This provider event was already processed to completion. Nothing was read. */
  | { readonly status: 'duplicate-event' }
  /** The fresh read found no such request. Nothing is sent. */
  | { readonly status: 'request-not-found' }
  /** The engine could not establish the facts. Not "nothing happened". */
  | {
      readonly status: 'unknown';
      readonly reason: 'read-failed' | 'read-invalid' | 'read-mismatch' | 'ledger-unavailable';
    }
  | {
      readonly status: 'processed';
      /** True when every notice ended as sent or skipped, so nothing is left to retry. */
      readonly complete: boolean;
      readonly notices: readonly NoticeOutcome[];
    };

export type NotificationRunResult = RunOutcome & {
  /** False when the run record or a receipt could not be stored. The outcome itself still stands. */
  readonly auditRecorded: boolean;
};

/**
 * The audit entry for one run of the engine. Identifiers, kinds, outcomes and
 * timings only: no title, no text, no payload.
 */
export interface NotificationRunRecord {
  readonly at: string;
  readonly source: 'webhook' | 'sweep' | 'unknown';
  readonly providerEventId: string | null;
  readonly providerEventKind: string | null;
  readonly request: {
    readonly provider: string;
    readonly account: string;
    readonly container: string;
    readonly recordId: string;
  } | null;
  readonly status: RunOutcome['status'];
  readonly reason: string | null;
  readonly notices: readonly {
    readonly kind: NotificationKind;
    readonly status: NoticeOutcome['status'];
    readonly reason: string | null;
    readonly dedupeKey: string | null;
  }[];
}
