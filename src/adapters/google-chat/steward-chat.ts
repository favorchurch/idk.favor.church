import {
  AmbiguousDeliveryError, RejectedDeliveryError, type StewardChatChannel,
} from '../../ports/idk/steward-runtime.js';

/**
 * B3's Google Chat messages, posted to configured spaces through each space's incoming webhook.
 * A message is something Bananabot chose to send (founder decision #59); idk never sends one on
 * its own. The webhook addresses are secrets from the secret store and are never logged. The
 * transport is injected: nothing here reaches a network unless the composition root passes
 * `fetch`, which it does only when `IDK_STEWARD_DELIVERY=enabled` and the spaces are configured.
 *
 * A direct message to a person needs a Google Chat app with its own service identity, which does
 * not exist yet. Until it does, a message to a person is refused for good, not guessed at.
 */
export type HttpTransport = (url: string, init: RequestInit) => Promise<Response>;

export interface GoogleChatSpacesOptions {
  readonly transport: HttpTransport;
  /** Space key to incoming webhook URL (`https://chat.googleapis.com/v1/spaces/.../messages?key=...`). */
  readonly webhooks: Readonly<Record<string, string>>;
}

export function googleChatStewardSpaces({ transport, webhooks }: GoogleChatSpacesOptions): StewardChatChannel {
  const targets = new Map<string, URL>();
  for (const [key, address] of Object.entries(webhooks)) {
    const target = new URL(address);
    if (target.protocol !== 'https:' || target.hostname !== 'chat.googleapis.com') {
      throw new Error('A steward chat destination is not a Google Chat webhook.');
    }
    targets.set(key, target);
  }
  return {
    async send({ idempotencyKey, recipient, text }) {
      if (recipient.kind !== 'space') {
        throw new RejectedDeliveryError('Direct messages need a Google Chat app, which is not configured.');
      }
      const target = targets.get(recipient.space);
      if (target === undefined) throw new RejectedDeliveryError('That chat space is not configured.');
      const url = new URL(target);
      // The same key gives the same thread, so a retry lands beside the first attempt.
      url.searchParams.set('threadKey', idempotencyKey);
      url.searchParams.set('messageReplyOption', 'REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD');
      let response: Response;
      try {
        // The webhook's key is in its address; a redirect would carry the message somewhere else.
        response = await transport(url.toString(), {
          method: 'POST',
          redirect: 'error',
          headers: { 'content-type': 'application/json; charset=utf-8' },
          body: JSON.stringify({ text: `B3: ${text}` }),
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        throw new AmbiguousDeliveryError('The message may or may not have been delivered.');
      }
      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        throw new RejectedDeliveryError(`The chat space refused the message (${response.status}).`);
      }
      // A server error can come after the post was accepted, so it is not known to be unsent.
      if (response.status >= 500) throw new AmbiguousDeliveryError(`The chat space answered ${response.status}; the message may have been posted.`);
      if (!response.ok) throw new Error(`The chat space did not take the message (${response.status}).`);
      const body = await response.json().catch(() => ({})) as { name?: unknown };
      return { deliveryRef: typeof body.name === 'string' ? body.name : idempotencyKey };
    },
  };
}
