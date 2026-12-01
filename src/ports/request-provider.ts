import type { ExternalRequestRef } from '../domain/refs.js';
import type { RequestDraft } from '../domain/request-draft.js';

/**
 * What a request system can actually do. An adapter states this honestly and
 * the core adapts to it. A capability that is `false` is designed around, not
 * papered over, so no adapter has to pretend to a lowest common denominator.
 */
export interface RequestProviderCapabilities {
  /** A request can be created as the requester, through their own delegated grant. */
  readonly delegatedSubmission: boolean;
  /** Mentions are machine-readable, so a recipient never has to be inferred from a name. */
  readonly structuredMentions: boolean;
  readonly assignmentEvents: boolean;
  readonly completionEvents: boolean;
  /** Inbound events are signed. When false, a payload is only a hint to re-read the record. */
  readonly signedEvents: boolean;
  /** The system has its own "waiting on the requester" state. */
  readonly nativeAwaitingReply: boolean;
}

export type QaEvidence = 'not-applicable' | 'pending' | 'approved' | 'unknown';

/** A fresh read of a request. The system of record stays the truth. */
export interface RequestSnapshot {
  readonly ref: ExternalRequestRef;
  readonly title: string;
  readonly completed: boolean;
  readonly qaEvidence: QaEvidence;
  /** Changes whenever the record's state changes. Opaque to the core. */
  readonly stateVersion: string;
}

export interface SubmitRequestInput {
  /** The same key always yields the same request. Submitting twice creates one record. */
  readonly idempotencyKey: string;
  readonly draft: RequestDraft;
  /** The authenticated staff member whose own grant performs the write. */
  readonly actingRockPersonId: string;
}

/**
 * The port between the intelligence core and whichever system holds requests.
 * The core depends on this interface only. Rendering a draft into a system's
 * own format, and every identifier that system uses, live in its adapter.
 */
export interface RequestProvider {
  readonly provider: string;
  readonly capabilities: RequestProviderCapabilities;
  submit(input: SubmitRequestInput): Promise<ExternalRequestRef>;
  read(ref: ExternalRequestRef): Promise<RequestSnapshot>;
}
