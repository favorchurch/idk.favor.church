import type { Worker } from './access.js';
import type { PublishOutcome } from './publisher.js';
import type { Audience } from './request-context.js';

/**
 * Ports idk's stewardship tools depend on. Bananabot itself runs in Dots (founder decision #64):
 * nothing here schedules, orchestrates or calls a model. Delivery bindings live in adapters, take
 * an injected transport, and are composed only when delivery is enabled.
 */

/** A delivery whose result is unknown (a timeout after sending). Never retried by guessing. */
export class AmbiguousDeliveryError extends Error {
  override readonly name = 'AmbiguousDeliveryError';
}

/** A delivery the destination refused for good (bad request, no permission). Not retried. */
export class RejectedDeliveryError extends Error {
  override readonly name = 'RejectedDeliveryError';
}

/**
 * Who a chat message from B3 goes to. `person` is the asker of a question, resolved by idk
 * at delivery time; Bananabot never names a person. `space` is a configured space key.
 */
export type ChatRecipient =
  | { readonly kind: 'person'; readonly personId: string }
  | { readonly kind: 'space'; readonly space: string };

/** A message B3 chose to send, in its own words, carrying no conversation by default. */
export interface StewardChatChannel {
  send(message: { readonly idempotencyKey: string; readonly recipient: ChatRecipient; readonly text: string }):
    Promise<{ readonly deliveryRef: string }>;
}

/**
 * Retiring an article, against the version the writer read. The knowledge lane's publisher
 * implements it; the shared `KnowledgePublisher` port does not declare it yet.
 */
export interface ArticleRetirer {
  deprecate(input: { worker: Worker; articleId: string; expectedRevisionId: string; replacementId: string | null;
    reason: string }): Promise<PublishOutcome>;
}

/**
 * A background job acts for the person who owns it, with that person's access now. Resolved from
 * current grants, not from a session. Null means unknown or revoked, and the job does not guess.
 */
export interface PersonAccessDirectory {
  audiencesOf(personId: string): Promise<readonly Audience[] | null>;
  knowledgeOf?(personId: string): Promise<import('../../domain/idk/access-v2.js').KnowledgeAccess | null>;
}
