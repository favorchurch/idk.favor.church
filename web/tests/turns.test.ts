// A reply is written into its own message, found by its id. Stop and retry address it by id too.
import { beforeEach, describe, expect, it } from 'vitest';
import type { TurnEvent } from '../src/api/types';
import { applyTurnEvent, followWriting, retry, runTurn, startConversation, stopTurn } from '../src/services/ask';
import { setFetch } from '../src/api/http';
import { actions, getState, loadConversation } from '../src/store/store';
import { bootAs, until } from './helpers';

const conv = (id: string) => getState().conversations.find((c) => c.id === id)!;

describe('a streamed reply', () => {
  beforeEach(async () => {
    await bootAs('staff');
  });

  it('is changed only by its own id, so a follow-up from B3 that arrives mid-turn is never overwritten', () => {
    actions.putConversation({ id: 'c-x', owner: 'staff', startedAt: '', updatedAt: '', title: 't', messages: [], artifact: null, busy: true });
    actions.patchConversation('c-x', (c) => ({
      ...c,
      messages: [
        { id: 'you-tmp', from: 'you', text: 'How do I book the projector?' },
        { id: 'reply-tmp', from: 'idk', text: '', streaming: true, steps: [] },
      ],
    }));
    const turn = { pending: 'reply-tmp', youPending: 'you-tmp', replyId: null as string | null };
    const apply = (e: TurnEvent) => applyTurnEvent('c-x', e, turn);
    apply({ event: 'message', data: { youId: 'm-you', replyId: 'm-reply' } });
    apply({ event: 'delta', data: { replyId: 'm-reply', text: 'First ' } });
    // B3 comes back about an earlier question while the reply is still streaming. It is now the
    // last message from idk.
    actions.patchConversation('c-x', (c) => ({ ...c, messages: [...c.messages, { id: 'm-b3', from: 'idk', text: 'B3 looked into it.', followUp: 'gap-1' }] }));
    apply({ event: 'delta', data: { replyId: 'm-reply', text: 'part.' } });
    apply({ event: 'done', data: { replyId: 'm-reply', status: 'complete' } });
    const messages = conv('c-x').messages;
    expect(messages.map((m) => m.id)).toEqual(['m-you', 'm-reply', 'm-b3']);
    expect(messages.find((m) => m.id === 'm-reply')!.text).toBe('First part.');
    expect(messages.find((m) => m.id === 'm-b3')!.text).toBe('B3 looked into it.');
  });

  it('streams from the service into the reply it named, then reads back what the service saved', async () => {
    const id = await startConversation('What does Awaiting Reply mean?');
    const running = runTurn(id, 'What does Awaiting Reply mean?');
    await until(() => conv(id).messages.some((m) => m.from === 'idk' && m.text.length > 0));
    await running;
    const c = conv(id);
    const reply = c.messages.find((m) => m.from === 'idk' && !m.followUp)!;
    expect(reply.streaming).toBeFalsy();
    expect(reply.text.length).toBeGreaterThan(20);
    expect(reply.sources).toEqual(['awaiting-reply']);
    expect(c.busy).toBe(false);
  });

  it('can be stopped by its id; what arrived is kept and marked stopped, and nothing is drafted', async () => {
    const id = await startConversation('I need a sign-up form for our volunteer orientation night.');
    const running = runTurn(id, 'I need a sign-up form for our volunteer orientation night.');
    await until(() => (conv(id).messages.at(-1)?.steps?.length ?? 0) > 0);
    await stopTurn(id);
    await running;
    const reply = conv(id).messages.at(-1)!;
    expect(reply.stopped).toBe(true);
    expect(reply.failed).toBeFalsy();
    expect(conv(id).artifact).toBeNull();
  });

  it('stops at the service a reply stopped before the service named it, instead of only on screen', async () => {
    const { fake } = await bootAs('staff');
    const id = await startConversation('What does Awaiting Reply mean?');
    const stops: string[] = [];
    setFetch(async (input, init) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'POST' && /\/stop$/.test(input)) stops.push(input);
      return fake.fetch(input, init);
    });
    const running = runTurn(id, 'What does Awaiting Reply mean?');
    // Pressed at once, before the first event.
    await stopTurn(id);
    await running;
    expect(stops).toHaveLength(1);
    const reply = conv(id).messages.at(-1)!;
    expect(reply.stopped).toBe(true);
    expect(reply.streaming).toBeFalsy();
  });

  it('is tried again into the same reply id, and keeps the person’s message as it was', async () => {
    const id = await startConversation('What does Awaiting Reply mean?');
    const running = runTurn(id, 'What does Awaiting Reply mean?');
    await until(() => (conv(id).messages.at(-1)?.steps?.length ?? 0) > 0);
    await stopTurn(id);
    await running;
    const before = conv(id).messages.map((m) => m.id);
    await retry(id);
    const after = conv(id).messages;
    expect(after.map((m) => m.id)).toEqual(before);
    expect(after.at(-1)!.stopped).toBeFalsy();
    expect(after.at(-1)!.text.length).toBeGreaterThan(20);
  });

  it('keeps a message the service refused, says why, and sends it again on retry', async () => {
    const { fake } = await bootAs('staff');
    let refuse = true;
    const turnPosts: string[] = [];
    setFetch(async (input, init) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'POST' && /\/turns$/.test(input)) {
        turnPosts.push(input);
        if (refuse) {
          refuse = false;
          return new Response(JSON.stringify({ error: 'busy', detail: ['Another reply is still being written.'] }),
            { status: 409, headers: { 'content-type': 'application/json' } });
        }
      }
      return fake.fetch(input, init);
    });
    const id = await startConversation('Where is the projector booking form?');
    await runTurn(id, 'Where is the projector booking form?');
    const kept = conv(id).messages;
    expect(kept.find((m) => m.from === 'you')?.text).toBe('Where is the projector booking form?');
    const failed = kept.at(-1)!;
    expect(failed).toMatchObject({ from: 'idk', failed: true, failureCode: 'busy' });
    expect(failed.text).toContain('Another reply is still being written.');
    await retry(id);
    await until(() => !conv(id).busy && conv(id).messages.some((m) => m.from === 'idk' && !m.failed && m.text.length > 0));
    expect(turnPosts).toHaveLength(2);
    const after = conv(id).messages;
    expect(after.filter((m) => m.from === 'you' && m.text === 'Where is the projector booking form?')).toHaveLength(1);
    expect(after.some((m) => m.failed)).toBe(false);
  });

  it('keeps the person’s words when a device-protected turn is stopped before the service names it', async () => {
    const { fake } = await bootAs('staff');
    const id = await startConversation('Synthetic words only this tab can read');
    actions.patchConversation(id, (c) => ({ ...c, protection: 'device', deviceKeyId: 'key-synthetic' }));
    const reads: string[] = [];
    const keys: string[] = [];
    setFetch(async (input, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'POST' && /\/turns$/.test(input)) {
        keys.push((JSON.parse(String(init?.body)) as { clientKey: string }).clientKey);
        // The service has the request but answers nothing before the person stops.
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('stopped', 'AbortError')));
        });
      }
      if (method === 'GET' && input.endsWith(`/v1/conversations/${id}`)) reads.push(input);
      return fake.fetch(input, init);
    });
    const running = runTurn(id, 'Synthetic words only this tab can read');
    await until(() => keys.length === 1);
    await stopTurn(id);
    await running;
    const [you, reply] = conv(id).messages.slice(-2);
    expect(you).toMatchObject({ from: 'you', text: 'Synthetic words only this tab can read' });
    expect(reply).toMatchObject({ from: 'idk', failed: true });
    expect(reply?.stopped).toBeFalsy();
    // Nothing was read back over what this tab holds.
    expect(reads).toEqual([]);
  });

  it('reads a resent reply back until it settles when the first send is still being answered', async () => {
    const { fake } = await bootAs('staff');
    const id = await startConversation('Synthetic question asked twice');
    const youId = '11111111-1111-4111-8111-111111111111';
    const replyId = '22222222-2222-4222-8222-222222222222';
    let reads = 0;
    setFetch(async (input, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'POST' && /\/turns$/.test(input)) {
        const frames = [
          `event: message\ndata: ${JSON.stringify({ messageId: youId, replyId })}\n\n`,
          `event: delta\ndata: ${JSON.stringify({ replyId, text: 'Synthetic half' })}\n\n`,
          `event: done\ndata: ${JSON.stringify({ replyId, status: 'streaming', replay: true })}\n\n`,
        ].join('');
        return new Response(frames, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      }
      if (method === 'GET' && input.endsWith(`/v1/conversations/${id}`)) {
        reads += 1;
        const body = (await (await fake.fetch(input, init)).json()) as { conversation: { messages: unknown[] } };
        body.conversation.messages.push({ id: youId, from: 'you', text: 'Synthetic question asked twice' },
          reads === 1 ? { id: replyId, from: 'idk', text: 'Synthetic half', streaming: true }
            : { id: replyId, from: 'idk', text: 'Synthetic half, then the rest.' });
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return fake.fetch(input, init);
    });
    await runTurn(id, 'Synthetic question asked twice');
    expect(reads).toBe(2);
    const reply = conv(id).messages.find((m) => m.id === replyId);
    expect(reply).toMatchObject({ text: 'Synthetic half, then the rest.' });
    expect(reply?.streaming).toBeFalsy();
  }, 15_000);

  it('reads a reply cut off by a dropped connection back until the service finishes it', async () => {
    const { fake } = await bootAs('staff');
    const id = await startConversation('Synthetic question on a train');
    const youId = '33333333-3333-4333-8333-333333333333';
    const replyId = '44444444-4444-4444-8444-444444444444';
    let reads = 0;
    setFetch(async (input, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'POST' && /\/turns$/.test(input)) {
        // The connection drops after the first words: no done event.
        const frames = [
          `event: message\ndata: ${JSON.stringify({ messageId: youId, replyId })}\n\n`,
          `event: delta\ndata: ${JSON.stringify({ replyId, text: 'Synthetic first' })}\n\n`,
        ].join('');
        return new Response(frames, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      }
      if (method === 'GET' && input.endsWith(`/v1/conversations/${id}`)) {
        reads += 1;
        const body = (await (await fake.fetch(input, init)).json()) as { conversation: { messages: unknown[] } };
        body.conversation.messages.push({ id: youId, from: 'you', text: 'Synthetic question on a train' },
          reads === 1 ? { id: replyId, from: 'idk', text: 'Synthetic first', streaming: true }
            : { id: replyId, from: 'idk', text: 'Synthetic first words, and the rest.' });
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return fake.fetch(input, init);
    });
    await runTurn(id, 'Synthetic question on a train');
    expect(reads).toBe(2);
    const reply = conv(id).messages.find((m) => m.id === replyId);
    expect(reply).toMatchObject({ text: 'Synthetic first words, and the rest.' });
    expect(reply?.streaming).toBeFalsy();
  }, 15_000);

  it('opened while the service is still writing a reply, reads it back until it settles', async () => {
    const { fake } = await bootAs('staff');
    const id = await startConversation('Synthetic question before a reload');
    const replyId = '55555555-5555-4555-8555-555555555555';
    let reads = 0;
    setFetch(async (input, init) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'GET' && input.endsWith(`/v1/conversations/${id}`)) {
        reads += 1;
        const body = (await (await fake.fetch(input, init)).json()) as { conversation: { messages: unknown[] } };
        body.conversation.messages.push(reads === 1 ? { id: replyId, from: 'idk', text: 'Synthetic part', streaming: true }
          : { id: replyId, from: 'idk', text: 'Synthetic part, and the end.' });
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return fake.fetch(input, init);
    });
    await loadConversation(id, true);
    await followWriting(id);
    expect(reads).toBe(2);
    expect(conv(id).messages.find((m) => m.id === replyId)).toMatchObject({ text: 'Synthetic part, and the end.' });
  }, 15_000);

  it('sends a message that may not have arrived again with the same key, so the service never takes it twice', async () => {
    const { fake } = await bootAs('staff');
    let drop = true;
    const keys: string[] = [];
    setFetch(async (input, init) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'POST' && /\/turns$/.test(input)) {
        keys.push((JSON.parse(String(init?.body)) as { clientKey: string }).clientKey);
        if (drop) {
          drop = false;
          throw new TypeError('synthetic dropped connection');
        }
      }
      return fake.fetch(input, init);
    });
    const id = await startConversation('Where is the projector booking form?');
    await runTurn(id, 'Where is the projector booking form?');
    expect(conv(id).messages.at(-1)).toMatchObject({ from: 'idk', failed: true });
    await retry(id);
    await until(() => !conv(id).busy && conv(id).messages.some((m) => m.from === 'idk' && !m.failed && m.text.length > 0));
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });
});
