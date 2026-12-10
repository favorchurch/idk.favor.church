import {
  AmbiguousDeliveryError, RejectedDeliveryError, type StewardNoticeChannel,
} from '../../ports/idk/steward-runtime.js';

/**
 * Bananabot's notice to the founder through a Google Chat incoming webhook for one space. The
 * webhook address is a secret from the secret store; it is never logged. The transport is
 * injected: nothing here reaches a network unless the composition root passes `fetch`, which it
 * does only when `IDK_STEWARD_DELIVERY=enabled` and the address is configured.
 */
export type HttpTransport = (url: string, init: RequestInit) => Promise<Response>;

export interface GoogleChatNoticeOptions {
  readonly transport: HttpTransport;
  /** The space's incoming webhook URL (`https://chat.googleapis.com/v1/spaces/.../messages?key=...`). */
  readonly webhookUrl: string;
}

export function googleChatStewardNotice({ transport, webhookUrl }: GoogleChatNoticeOptions): StewardNoticeChannel {
  const target = new URL(webhookUrl);
  if (target.protocol !== 'https:' || target.hostname !== 'chat.googleapis.com') {
    throw new Error('The steward notice destination is not a Google Chat webhook.');
  }
  return {
    async send({ idempotencyKey, text }) {
      const url = new URL(target);
      // The same key gives the same message thread, so a retry lands beside the first attempt.
      url.searchParams.set('threadKey', idempotencyKey);
      url.searchParams.set('messageReplyOption', 'REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD');
      let response: Response;
      try {
        response = await transport(url.toString(), {
          method: 'POST',
          headers: { 'content-type': 'application/json; charset=utf-8' },
          body: JSON.stringify({ text: `B3: ${text}` }),
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        throw new AmbiguousDeliveryError('The notice may or may not have been delivered.');
      }
      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        throw new RejectedDeliveryError(`The chat space refused the notice (${response.status}).`);
      }
      if (!response.ok) throw new Error(`The chat space did not take the notice (${response.status}).`);
      const body = await response.json().catch(() => ({})) as { name?: unknown };
      return { deliveryRef: typeof body.name === 'string' ? body.name : idempotencyKey };
    },
  };
}
