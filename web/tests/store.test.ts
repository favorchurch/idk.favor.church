// The cache reads the service's id-keyed records as the slug-keyed shape the pages already use,
// and a star the service refuses does not stay on screen.
import { describe, expect, it } from 'vitest';
import { setFetch } from '../src/api/http';
import { actions, getState, refreshGaps, isLocked, loadArticle, loadConversation, personalOf, signedOut, uid } from '../src/store/store';
import { withdraw } from '../src/services/gaps';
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

  it('keep a finished article finished on the service when it is opened again at the top', async () => {
    const { calls } = await bootAs('staff');
    actions.recordReading('staff', 'basecamp-101', 1, 'the end');
    actions.recordReading('staff', 'basecamp-101', 0.1, null);
    await new Promise((r) => setTimeout(r, 20));
    const sent = calls.filter((c) => c.path === '/v1/me/reading').map((c) => (c.body as { progress: number }).progress);
    expect(sent).toEqual([1, 1]);
    const at = personalOf(getState(), 'staff').reading['basecamp-101']?.at ?? '';
    expect(at.length).toBeGreaterThan(10);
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

describe('device protection turned off in this tab', () => {
  it('locks the passkey’s conversations at once and drops what was opened with it', async () => {
    await bootAs('staff');
    const id = getState().conversations[0]?.id;
    if (!id) throw new Error('no synthetic conversation');
    actions.patchConversation(id, (c) => ({ ...c, protection: 'device', deviceKeyId: 'key-gone', title: 'Synthetic private title',
      messages: [{ id: 'm-1', from: 'you', text: 'Synthetic words opened here' }] }));
    const conv = getState().conversations.find((c) => c.id === id);
    if (!conv) throw new Error('missing');
    // Opened earlier in this tab, so marked not locked; the key is gone now, and that wins.
    expect(isLocked({ locked: { [id]: false } }, conv)).toBe(true);
    actions.lockKey('key-gone');
    const after = getState().conversations.find((c) => c.id === id);
    expect(after?.messages).toEqual([]);
    expect(after?.title).toBe('');
    expect(getState().locked[id]).toBe(true);
    expect(getState().loaded[id]).toBe(false);
    expect(JSON.stringify(getState())).not.toContain('Synthetic words opened here');
  });
});

describe('a sign-out while a conversation is being read', () => {
  it('keeps what the read opened out of the signed-out page', async () => {
    const { fake } = await bootAs('staff');
    const id = getState().conversations[0]?.id;
    if (!id) throw new Error('no synthetic conversation');
    let release: () => void = () => undefined;
    const held = new Promise<void>((done) => (release = done));
    setFetch(async (input, init) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'GET' && input.endsWith(`/v1/conversations/${id}`)) {
        const answer = await fake.fetch(input, init);
        await held;
        return answer;
      }
      return fake.fetch(input, init);
    });
    const reading = loadConversation(id, true).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 10));
    signedOut();
    release();
    await reading;
    expect(getState().conversations).toEqual([]);
  });
});

describe('questions sent to B3', () => {
  it('keeps a question taken back while an older list of questions was still on its way', async () => {
    const { fake } = await bootAs('staff');
    const listed = await (await fake.fetch('/v1/me/gaps', { method: 'GET' })).json() as { gaps: { id: string; status: string }[] };
    const open = listed.gaps.find((g) => g.status === 'received' || g.status === 'researching');
    expect(open).toBeDefined();
    actions.setGaps(listed.gaps as never);
    let release: (r: Response) => void = () => {};
    setFetch(async (input, init) => {
      // The list read before the question was taken back, answering after it.
      if (input.endsWith('/v1/me/gaps')) return new Promise<Response>((done) => { release = done; });
      return fake.fetch(input, init);
    });
    const reading = refreshGaps();
    await withdraw(open!.id);
    expect(getState().gaps.find((g) => g.id === open!.id)?.status).toBe('withdrawn');
    release(new Response(JSON.stringify(listed), { status: 200, headers: { 'content-type': 'application/json' } }));
    await reading;
    expect(getState().gaps.find((g) => g.id === open!.id)?.status).toBe('withdrawn');
  });
});

describe('ids this tab makes', () => {
  it('are long enough for a filing key in a browser without randomUUID', () => {
    const had = Object.getOwnPropertyDescriptor(crypto, 'randomUUID');
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
    try {
      // The service takes a filing key of at least 16 characters.
      expect(uid('file').length).toBeGreaterThanOrEqual(16);
    } finally {
      if (had) Object.defineProperty(crypto, 'randomUUID', had);
      else delete (crypto as { randomUUID?: unknown }).randomUUID;
    }
  });
});
