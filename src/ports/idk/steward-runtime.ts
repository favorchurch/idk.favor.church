import type { Audience } from './request-context.js';

/**
 * Ports the stewardship runtime depends on. Provider-neutral: the chat and work-tracking bindings
 * live in adapters, take an injected transport, and are composed only when delivery is enabled.
 */

/** A delivery whose result is unknown (a timeout after sending). Never retried by guessing. */
export class AmbiguousDeliveryError extends Error {
  override readonly name = 'AmbiguousDeliveryError';
}

/** A delivery the destination refused for good (bad request, no permission). Not retried. */
export class RejectedDeliveryError extends Error {
  override readonly name = 'RejectedDeliveryError';
}

/** A short notice from Bananabot to the founder, in Bananabot's own words. */
export interface StewardNoticeChannel {
  send(notice: { readonly idempotencyKey: string; readonly text: string }): Promise<{ readonly deliveryRef: string }>;
}

/** A work item Bananabot opens under its own identity. Never a request filed as a person. */
export interface StewardWorkItemChannel {
  open(item: { readonly idempotencyKey: string; readonly title: string; readonly body: string }):
    Promise<{ readonly reference: string; readonly url: string | null }>;
}

/**
 * A background job acts for the person who owns it, with that person's access now. Resolved from
 * current grants, not from a session. Null means unknown or revoked, and the job does not guess.
 */
export interface PersonAccessDirectory {
  audiencesOf(personId: string): Promise<readonly Audience[] | null>;
}
