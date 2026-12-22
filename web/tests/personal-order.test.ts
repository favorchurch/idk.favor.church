// Quick changes to a person's own settings reach the service in the order they were made, and
// "delete all" reaches conversations past the first page the service lists. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { setFetch } from '../src/api/http';
import { actions, getState } from '../src/store/store';
import { bootAs, settle } from './helpers';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('two quick changes', () => {
  it('sends the second preference only after the first was answered', async () => {
    const { fake } = await bootAs('staff');
    const order: string[] = [];
    let releaseFirst: () => void = () => {};
    let first = true;
    setFetch(async (input, init) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'PATCH' && input.endsWith('/v1/me/preferences')) {
        const body = String(init?.body);
        order.push(`sent ${body}`);
        if (first) {
          first = false;
          await new Promise<void>((done) => { releaseFirst = done; });
        }
        order.push(`answered ${body}`);
      }
      return fake.fetch(input, init);
    });
    actions.setHistoryPaused('staff', true);
    actions.setHistoryPaused('staff', false);
    await settle(4);
    // The second waits: only the first has been sent.
    expect(order.filter((o) => o.startsWith('sent'))).toHaveLength(1);
    releaseFirst();
    await settle(6);
    expect(order).toEqual([
      'sent {"historyPaused":true}', 'answered {"historyPaused":true}',
      'sent {"historyPaused":false}', 'answered {"historyPaused":false}',
    ]);
  });
});

describe('deleting all conversations', () => {
  it('asks again for what is left and deletes those too', async () => {
    const { fake } = await bootAs('staff');
    const loaded = getState().conversations.map((c) => c.id);
    const deletedIds: string[] = [];
    let lists = 0;
    setFetch(async (input, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      const one = /\/v1\/conversations\/([^/?]+)$/.exec(input);
      if (method === 'DELETE' && one?.[1]) {
        deletedIds.push(decodeURIComponent(one[1]));
        return json({ sentQuestions: 0, note: '' });
      }
      if (method === 'GET' && /\/v1\/conversations(\?.*)?$/.test(input)) {
        lists += 1;
        // Older ones the first list did not include, then nothing.
        const left = lists === 1 ? [{ id: 'c-older-synthetic', title: 'Older', startedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', protection: 'standard' }] : [];
        return json({ conversations: left });
      }
      return fake.fetch(input, init);
    });
    await actions.deleteAllConversations('staff');
    expect(deletedIds).toEqual([...loaded, 'c-older-synthetic']);
    expect(lists).toBe(2);
  });
});
