// The cache reads the service's id-keyed records as the slug-keyed shape the pages already use,
// and a star the service refuses does not stay on screen.
import { describe, expect, it } from 'vitest';
import { setFetch } from '../src/api/http';
import { actions, getState, loadArticle, loadConversation, personalOf } from '../src/store/store';
import { bootAs } from './helpers';

describe('the person’s own records', () => {
  it('arrive keyed by opaque article id and are read by slug', async () => {
    await bootAs('staff');
    const mine = personalOf(getState(), 'staff');
    expect(mine.stars).toEqual(['which-request-template', 'awaiting-reply']);
    expect(mine.reading['basecamp-101']?.section).toBe('how a request moves');
    expect(mine.rockUsage).toBe(false);
  });

  it('go back when the service refuses a change', async () => {
    await bootAs('staff');
    setFetch(async () => new Response(JSON.stringify({ error: 'failed' }), { status: 500 }));
    actions.toggleStar('staff', 'basecamp-101');
    expect(personalOf(getState(), 'staff').stars).toContain('basecamp-101');
    await new Promise((r) => setTimeout(r, 20));
    expect(personalOf(getState(), 'staff').stars).not.toContain('basecamp-101');
  });

  it('put back only what a refused change touched, so a change that was saved meanwhile stays', async () => {
    const { fake } = await bootAs('staff');
    // The rating is refused slowly; the star, sent meanwhile, is saved.
    setFetch(async (input, init) => {
      if (input.includes('/helpfulness')) {
        await new Promise((r) => setTimeout(r, 15));
        return new Response(JSON.stringify({ error: 'failed' }), { status: 503 });
      }
      return fake.fetch(input, init);
    });
    await loadArticle('basecamp-101');
    expect(getState().articles['basecamp-101']).toBeDefined();
    actions.rateArticle('staff', 'basecamp-101', 'useful');
    expect(personalOf(getState(), 'staff').useful['basecamp-101']).toBeDefined();
    actions.toggleStar('staff', 'basecamp-101');
    await new Promise((r) => setTimeout(r, 40));
    const mine = personalOf(getState(), 'staff');
    expect(mine.stars).toContain('basecamp-101');
    expect(mine.useful['basecamp-101']).toBeUndefined();
  });

  it('keep a later change to the same field when an earlier one is refused, by reading the records again', async () => {
    const { fake, calls } = await bootAs('staff');
    // The first star is refused slowly; the second, sent meanwhile on top of it, is saved.
    setFetch(async (input, init) => {
      calls.push({ method: (init?.method ?? 'GET').toUpperCase(), path: input, body: init?.body });
      if (input.includes('/stars/') && (init?.method ?? 'GET').toUpperCase() === 'PUT' && calls.filter((c) => c.path.includes('/stars/')).length === 1) {
        await new Promise((r) => setTimeout(r, 15));
        return new Response(JSON.stringify({ error: 'failed' }), { status: 503 });
      }
      return fake.fetch(input, init);
    });
    actions.toggleStar('staff', 'basecamp-101');
    actions.toggleStar('staff', 'connect-basecamp');
    await new Promise((r) => setTimeout(r, 60));
    const stars = personalOf(getState(), 'staff').stars;
    expect(stars).toContain('connect-basecamp');
    expect(stars).not.toContain('basecamp-101');
  });

  it('keep a later rename when an earlier one is refused', async () => {
    const { fake } = await bootAs('staff');
    const id = getState().conversations.find((c) => c.protection !== 'device')?.id;
    if (!id) throw new Error('no synthetic conversation');
    let first = true;
    setFetch(async (input, init) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'PATCH' && input.endsWith(`/v1/conversations/${id}`) && first) {
        first = false;
        await new Promise((r) => setTimeout(r, 15));
        return new Response(JSON.stringify({ error: 'unavailable' }), { status: 503 });
      }
      return fake.fetch(input, init);
    });
    actions.renameConversation('staff', id, 'Synthetic first name');
    actions.renameConversation('staff', id, 'Synthetic second name');
    await new Promise((r) => setTimeout(r, 40));
    expect(getState().conversations.find((c) => c.id === id)?.title).toBe('Synthetic second name');
  });

  it('are not recorded while reading history is paused', async () => {
    const { calls } = await bootAs('staff');
    actions.setHistoryPaused('staff', true);
    actions.recordReading('staff', 'basecamp-101', 0.5, null);
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.some((c) => c.path === '/v1/me/reading')).toBe(false);
  });
});

describe('a conversation deleted in this tab', () => {
  it('does not come back from a read that was already on its way', async () => {
    const { fake } = await bootAs('staff');
    const id = getState().conversations[0]?.id;
    if (!id) throw new Error('no synthetic conversation');
    let release: () => void = () => undefined;
    const held = new Promise<void>((done) => (release = done));
    setFetch(async (input, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && input.endsWith(`/v1/conversations/${id}`)) {
        const answer = await fake.fetch(input, init);
        await held;
        return answer;
      }
      return fake.fetch(input, init);
    });
    const reading = loadConversation(id, true).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 10));
    await actions.deleteConversation('staff', id);
    expect(getState().conversations.some((c) => c.id === id)).toBe(false);
    release();
    await reading;
    expect(getState().conversations.some((c) => c.id === id)).toBe(false);
  });
});
