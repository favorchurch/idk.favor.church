// Search for a reader without Ask, a conversation that did not start, and sign-in problem codes.
// Synthetic people and articles only.
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { setFetch } from '../src/api/http';
import { App } from '../src/app/App';
import { navigate } from '../src/app/router';
import { setSearching, useSearching } from '../src/store/layout';
import { getState, update } from '../src/store/store';
import { render, settle, until, useFake } from './helpers';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function boot(path: string, fetchFor: (fake: ReturnType<typeof useFake>['fake']) => (input: string, init?: RequestInit) => Promise<Response>, as: string | null = 'staff') {
  const got = useFake(as, 0.02);
  setFetch(fetchFor(got.fake));
  update((s) => ({ ...s, phase: 'booting' }));
  await act(async () => navigate(path));
  const view = await render(<App />);
  await until(() => getState().phase !== 'booting');
  await settle(8);
  return view;
}

async function typeIn(value: string) {
  const input = document.querySelector<HTMLInputElement>('dialog input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return input;
}

describe('search for a reader without Ask', () => {
  it('searches only the knowledge base, and offers no conversation', async () => {
    const asked: string[] = [];
    const { unmount } = await boot('/', (fake) => async (input, init) => {
      if (input.startsWith('/v1/conversations')) asked.push(input);
      const answer = await fake.fetch(input, init);
      if (!input.endsWith('/v1/me')) return answer;
      const me = (await answer.json()) as { capabilities: string[] };
      return json({ ...me, capabilities: me.capabilities.filter((c) => c !== 'ask') });
    });
    await act(async () => setSearching(true));
    await typeIn('zzq synthetic nothing matches');
    await until(() => document.querySelector('.find__none') !== null);
    const text = document.querySelector('dialog')?.textContent ?? '';
    expect(text).not.toMatch(/could not search/);
    expect(text).toMatch(/Nothing in the knowledge base matches/);
    expect([...document.querySelectorAll('dialog button')].map((b) => b.textContent)).not.toContain('ask idk instead');
    expect(asked).toEqual([]);
    await act(async () => setSearching(false));
    await unmount();
  });
});

describe('asking idk from search', () => {
  it('opens the search again with what was typed when the conversation does not start', async () => {
    const { unmount } = await boot('/', (fake) => async (input, init) => {
      if (input === '/v1/conversations' && (init?.method ?? 'GET').toUpperCase() === 'POST') return json({ error: 'unavailable' }, 503);
      return fake.fetch(input, init);
    });
    await act(async () => setSearching(true));
    await typeIn('zzq synthetic nothing matches');
    await until(() => document.querySelector('.find__none button') !== null);
    await act(async () => document.querySelector<HTMLButtonElement>('.find__none button')?.click());
    await settle(8);
    let open = false;
    function Probe() { open = useSearching(); return null; }
    const probe = await render(<Probe />);
    expect(open).toBe(true);
    expect(document.querySelector<HTMLInputElement>('dialog input')?.value).toBe('zzq synthetic nothing matches');
    expect(document.querySelector('dialog')?.textContent).toMatch(/did not start, so nothing was asked/);
    await probe.unmount();
    await act(async () => setSearching(false));
    await unmount();
  });
});

describe('moving through results with the arrow keys', () => {
  it('tells a screen reader which result is highlighted', async () => {
    const { unmount } = await boot('/', (fake) => (input, init) => fake.fetch(input, init));
    await act(async () => setSearching(true));
    const input = await typeIn('basecamp');
    await until(() => document.querySelectorAll('.find__hit').length > 1);
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
    const id = input.getAttribute('aria-activedescendant');
    expect(id).toBeTruthy();
    const option = document.getElementById(id ?? '');
    expect(option?.getAttribute('role')).toBe('option');
    expect(option?.getAttribute('aria-selected')).toBe('true');
    expect(option).toBe(document.querySelectorAll('.find__hit')[1]);
    await act(async () => setSearching(false));
    await unmount();
  });
});

describe('a sign-in problem in the address', () => {
  it('ignores a name that only an object has, instead of failing to draw the page', async () => {
    for (const code of ['__proto__', 'toString', 'constructor']) {
      const { el, unmount } = await boot(`/?signin=${code}`, (fake) => (input, init) => fake.fetch(input, init), null);
      expect(el.textContent).toContain('idk who you are yet.');
      expect(el.querySelector('.signin__problem')).toBeNull();
      await unmount();
    }
  });
});
