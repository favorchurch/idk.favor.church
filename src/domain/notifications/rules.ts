import type { NotificationKind } from '../notification.js';
import type { RequestComment, RequestState } from './request-state.js';

/**
 * The small named rules the engine is built from. Each one is a place where a
 * founder decision lives, or where a still-open question was answered
 * conservatively, so it can be changed in one place with its test.
 */

const instant = (iso: string): number => Date.parse(iso);

// ---------------------------------------------------------------------------
// Completion evidence (open: Decision: Awaiting Reply, completion and QA evidence)
// ---------------------------------------------------------------------------

export type CompletionEvidence = 'satisfied' | 'pending' | 'unknown';

/**
 * Whether a ticked request may be announced as complete. Which request types
 * need QA, and what proves it, is not decided yet, so this is pluggable.
 */
export type CompletionEvidenceRule = (state: RequestState) => CompletionEvidence;

/** The default until the QA decision is made: the completion tick is enough. */
export const tickIsEnough: CompletionEvidenceRule = () => 'satisfied';

/**
 * An alternative ready for when the decision lands: the tick plus approved QA
 * evidence, unless QA does not apply. Unknown evidence is not treated as fine.
 */
export const tickPlusQaWhereApplicable: CompletionEvidenceRule = (state) => {
  switch (state.qaEvidence) {
    case 'approved':
    case 'not-applicable':
      return 'satisfied';
    case 'pending':
      return 'pending';
    case 'unknown':
      return 'unknown';
  }
};

// ---------------------------------------------------------------------------
// Awaiting reply (decided: option B)
// ---------------------------------------------------------------------------

/**
 * How a structured mention of the requester, by someone else, is read.
 *
 * - `awaiting-reply`: made in a comment while the request was open. One
 *   notice of kind "awaiting reply" and never also "mentioned" (founder,
 *   2026-12-01).
 * - `mentioned`: made after the request was completed, or in the request's
 *   own text. Awaiting reply cannot apply, so it is an ordinary mention.
 *   (Conservative reading; listed as a question for the founder.)
 */
export function classifyRequesterMention(
  state: RequestState,
  carrier: { readonly isRequestText: boolean; readonly writtenAt: string },
): 'awaiting-reply' | 'mentioned' {
  if (carrier.isRequestText) {
    return 'mentioned';
  }
  if (state.completion !== null && instant(carrier.writtenAt) >= instant(state.completion.completedAt)) {
    return 'mentioned';
  }
  return 'awaiting-reply';
}

/**
 * Awaiting reply ends when the requester next comments, or when the request is
 * completed (ADR 0007, proposed). Both are read from the fresh read; nothing
 * is stored as a status. A notice whose awaiting reply has already ended is
 * not sent.
 */
export function awaitingReplyHasEnded(state: RequestState, mention: RequestComment): boolean {
  if (state.completion !== null) {
    return true;
  }
  const askedAt = instant(mention.writtenAt);
  return state.comments.some(
    (comment) => comment.author === state.requester && instant(comment.writtenAt) > askedAt,
  );
}

// ---------------------------------------------------------------------------
// Self-inflicted changes
// ---------------------------------------------------------------------------

/**
 * No notice for a change made by this system's own identity, and none to the
 * person who made the change. "Received" is the one exception to the second
 * half: it confirms to the requester that the request they filed arrived, so
 * the requester is both its actor and its recipient by design.
 */
export function isSelfInflicted(
  candidate: { readonly kind: NotificationKind; readonly actor: string; readonly recipient: string },
  systemPersonIds: ReadonlySet<string>,
): boolean {
  if (systemPersonIds.has(candidate.actor)) {
    return true;
  }
  if (candidate.kind === 'request-received') {
    return false;
  }
  return candidate.actor === candidate.recipient;
}

// ---------------------------------------------------------------------------
// Opt-in and age (decided: opt-in; the horizon and the age limit are conservative choices)
// ---------------------------------------------------------------------------

export type OptInDecision = 'eligible' | 'not-opted-in' | 'before-opt-in';

/**
 * Nobody is notified of a kind they have not turned on, and nobody is told
 * about something that happened before they turned it on. The second half
 * stops a first read, or a late opt-in, from replaying a request's history.
 */
export function optInDecision(optedInSince: string | null, occurredAt: string): OptInDecision {
  if (optedInSince === null) {
    return 'not-opted-in';
  }
  const since = instant(optedInSince);
  if (Number.isNaN(since)) {
    return 'not-opted-in';
  }
  return instant(occurredAt) < since ? 'before-opt-in' : 'eligible';
}

/** Three days: long enough to survive a missed webhook and a slow sweep. A conservative placeholder. */
export const DEFAULT_MAX_NOTICE_AGE_MS = 72 * 60 * 60 * 1000;

/**
 * A change older than the limit is not announced. It bounds what a late
 * retry, a newly verified mapping or a resumed bridge can send.
 */
export function isTooOld(occurredAt: string, now: Date, maxAgeMs: number): boolean {
  return now.getTime() - instant(occurredAt) > maxAgeMs;
}
