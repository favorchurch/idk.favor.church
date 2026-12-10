// A reply is written into its own message, found by its id. Stop and retry address it by id too.
import { beforeEach, describe, expect, it } from 'vitest';
import type { TurnEvent } from '../src/api/types';
import { applyTurnEvent, retry, runTurn, startConversation, stopTurn } from '../src/services/ask';
import { actions, getState } from '../src/store/store';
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
    apply({ event: 'done', data: { replyId: 'm-reply', message: { id: 'm-reply', from: 'idk', text: 'First part.' } } });
    const messages = conv('c-x').messages;
    expect(messages.map((m) => m.id)).toEqual(['m-you', 'm-reply', 'm-b3']);
    expect(messages.find((m) => m.id === 'm-reply')!.text).toBe('First part.');
    expect(messages.find((m) => m.id === 'm-b3')!.text).toBe('B3 looked into it.');
  });

  it('streams from the service into the reply it named, with B3 writing alongside', async () => {
    const id = await startConversation('What does Awaiting Reply mean?');
    const running = runTurn(id, 'What does Awaiting Reply mean?');
    await until(() => conv(id).messages.some((m) => m.from === 'idk' && m.text.length > 0));
    actions.patchConversation(id, (c) => ({ ...c, messages: [...c.messages, { id: 'b3-late', from: 'idk', text: 'B3 came back.', followUp: 'g' }] }));
    await running;
    const c = conv(id);
    const reply = c.messages.find((m) => m.from === 'idk' && !m.followUp)!;
    expect(reply.streaming).toBe(false);
    expect(reply.text.length).toBeGreaterThan(20);
    expect(reply.sources).toEqual(['awaiting-reply']);
    expect(c.messages.find((m) => m.id === 'b3-late')!.text).toBe('B3 came back.');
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
});
