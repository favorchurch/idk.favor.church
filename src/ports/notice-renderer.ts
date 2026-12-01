import type { NotificationKind } from '../domain/notification.js';

/**
 * Everything a notice may say. There is no field for a request body or a
 * comment: what happened, the request title and a link (ADR 0005).
 */
export interface NoticeContent {
  readonly kind: NotificationKind;
  readonly requestTitle: string;
  readonly requestUrl: string;
}

export interface RenderedNotice {
  readonly text: string;
}

/**
 * Turns notice content into the words a person reads. The wording is not
 * decided yet, so the only implementation in the core is a labelled
 * placeholder. A destination adapter escapes the result for its own markup.
 */
export interface NoticeRenderer {
  /** Identifies the wording in use, so a change of wording is traceable. */
  readonly wordingVersion: string;
  render(content: NoticeContent): RenderedNotice;
}
