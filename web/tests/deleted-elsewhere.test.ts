// A conversation deleted in another tab: deleting it here succeeds, and a message to it says why it did not send.
import { describe, expect, it } from 'vitest';
import { setFetch } from '../src/api/http';
import { runTurn, startConversation } from '../src/services/ask';
import { actions, getState } from '../src/store/store';
import { bootAs } from './helpers';

const gone = () => new Response(JSON.stringify({ error: 'not_found' }), { status: 404, headers: { 'content-type': 'application/json' } });

describe('a conversation deleted in another tab', () => {
  it('leaves the list when deleted here too, instead of failing every time', async () => {
    const { fake } = await bootAs('staff');
    const id = await startConversation('Synthetic question');
    setFetch(async (input, init) =>
      (init?.method ?? 'GET').toUpperCase() === 'DELETE' && input.endsWith(`/v1/conversations/${id}`) ? gone() : fake.fetch(input, init));
    await actions.deleteConversation('staff', id);
    expect(getState().conversations.some((c) => c.id === id)).toBe(false);
  });

  it('says a message did not send because the conversation is gone', async () => {
    const { fake } = await bootAs('staff');
    const id = await startConversation('Synthetic question');
    setFetch(async (input, init) =>
      (init?.method ?? 'GET').toUpperCase() === 'POST' && /\/turns$/.test(input) ? gone() : fake.fetch(input, init));
    await runTurn(id, 'Synthetic question');
    const reply = getState().conversations.find((c) => c.id === id)?.messages.at(-1);
    expect(reply).toMatchObject({ failed: true });
    expect(reply?.text).toMatch(/no longer here/);
  });

  it('says why a message was refused while another reply is still being written', async () => {
    const { fake } = await bootAs('staff');
    const id = await startConversation('Synthetic question');
    setFetch(async (input, init) =>
      (init?.method ?? 'GET').toUpperCase() === 'POST' && /\/turns$/.test(input)
        ? new Response(JSON.stringify({ error: 'busy' }), { status: 409, headers: { 'content-type': 'application/json' } })
        : fake.fetch(input, init));
    await runTurn(id, 'Synthetic question');
    const reply = getState().conversations.find((c) => c.id === id)?.messages.at(-1);
    expect(reply?.text).toMatch(/still writing the reply before it/);
  });
});
