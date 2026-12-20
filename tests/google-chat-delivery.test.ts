import { describe, expect, it } from 'vitest';
import { googleChatStewardSpaces } from '../src/adapters/google-chat/steward-chat.js';
import { AmbiguousDeliveryError, RejectedDeliveryError } from '../src/ports/idk/steward-runtime.js';

const WEBHOOK = 'https://chat.googleapis.com/v1/spaces/SYNTHETIC/messages?key=synthetic';
const answering = (status: number) => googleChatStewardSpaces({
  transport: () => Promise.resolve(new Response(status === 200 ? '{"name":"spaces/SYNTHETIC/messages/1"}' : 'x', { status })),
  webhooks: { 'synthetic-tech': WEBHOOK },
});
const send = (status: number) => answering(status).send({
  idempotencyKey: 'synthetic-key', recipient: { kind: 'space', space: 'synthetic-tech' }, text: 'Synthetic notice.',
});

describe('posting B3’s message to a chat space', () => {
  it('never follows a redirect with the webhook\'s message', async () => {
    const seen: RequestInit[] = [];
    await googleChatStewardSpaces({
      transport: (_url, init) => { seen.push(init); return Promise.resolve(new Response('{"name":"spaces/SYNTHETIC/messages/1"}', { status: 200 })); },
      webhooks: { 'synthetic-tech': WEBHOOK },
    }).send({ idempotencyKey: 'synthetic-key', recipient: { kind: 'space', space: 'synthetic-tech' }, text: 'Synthetic notice.' });
    expect(seen[0]?.redirect).toBe('error');
  });

  it('reports the posted message', async () => {
    expect(await send(200)).toEqual({ deliveryRef: 'spaces/SYNTHETIC/messages/1' });
  });

  it('calls a server error uncertain, since the post may have been taken, so it is not sent again blindly', async () => {
    for (const status of [500, 502, 503, 504]) await expect(send(status)).rejects.toBeInstanceOf(AmbiguousDeliveryError);
  });

  it('tries again when the connection never opened, and calls a dropped one uncertain', async () => {
    const failing = (code: string) => googleChatStewardSpaces({
      transport: () => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(code), { code }) })),
      webhooks: { 'synthetic-tech': WEBHOOK },
    }).send({ idempotencyKey: 'synthetic-key', recipient: { kind: 'space', space: 'synthetic-tech' }, text: 'Synthetic notice.' });
    for (const code of ['ENOTFOUND', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT']) {
      const refused = failing(code);
      await expect(refused).rejects.toBeInstanceOf(Error);
      await expect(refused).rejects.not.toBeInstanceOf(AmbiguousDeliveryError);
    }
    await expect(failing('ECONNRESET')).rejects.toBeInstanceOf(AmbiguousDeliveryError);
    await expect(failing('UND_ERR_SOCKET')).rejects.toBeInstanceOf(AmbiguousDeliveryError);
  });

  it('refuses for good on a client error, and leaves a rate limit to be tried again', async () => {
    await expect(send(403)).rejects.toBeInstanceOf(RejectedDeliveryError);
    const limited = send(429);
    await expect(limited).rejects.toBeInstanceOf(Error);
    await expect(limited).rejects.not.toBeInstanceOf(AmbiguousDeliveryError);
    await expect(limited).rejects.not.toBeInstanceOf(RejectedDeliveryError);
  });
});
