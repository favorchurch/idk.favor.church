import type { RenderedNotice } from './notice-renderer.js';
import type { VerifiedChatRecipient } from './recipient-directory.js';

export interface NoticeDeliveryInput {
  /**
   * The client-assigned message ID (`chatMessageId`). The destination must
   * treat a second message with the same ID as the same message, so a retry
   * after a crash cannot produce a second copy.
   */
  readonly messageId: string;
  readonly recipient: VerifiedChatRecipient;
  readonly notice: RenderedNotice;
}

export type NoticeDeliveryResult =
  | { readonly status: 'delivered' }
  /** The destination already holds a message with this ID. Counts as delivered. */
  | { readonly status: 'already-delivered' }
  | { readonly status: 'failed'; readonly retryable: boolean };

/**
 * One private message, from the app, to one person. Never a space. A
 * rejection means the outcome is unknown: the message may or may not exist.
 */
export interface NoticeDelivery {
  deliver(input: NoticeDeliveryInput): Promise<NoticeDeliveryResult>;
}
