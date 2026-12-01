import type { NotificationKind } from '../notification.js';
import type { NoticeContent, NoticeRenderer, RenderedNotice } from '../../ports/notice-renderer.js';

const PLACEHOLDER_PHRASES: Readonly<Record<NotificationKind, string>> = {
  'request-received': 'request received',
  mentioned: 'you were mentioned',
  assigned: 'you were assigned',
  'awaiting-reply': 'awaiting your reply',
  'request-completed': 'request completed',
};

/**
 * PLACEHOLDER WORDING. Not approved for anyone to read.
 *
 * The real wording waits on "Prototype: the five notification messages". This
 * exists so the pipeline can run end to end, and it says what it is in every
 * message it produces. It uses only the kind, the title and the link.
 */
export class PlaceholderNoticeRenderer implements NoticeRenderer {
  readonly wordingVersion = 'placeholder-0';

  render(content: NoticeContent): RenderedNotice {
    return {
      text: `[placeholder wording, automated notice] ${PLACEHOLDER_PHRASES[content.kind]}: ${content.requestTitle} ${content.requestUrl}`,
    };
  }
}
