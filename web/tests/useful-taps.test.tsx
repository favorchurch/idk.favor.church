// Reader feedback against the fake API: answers reach the service in the order they were given.
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { setFetch } from '../src/api/http';
import { App } from '../src/app/App';
import { navigate } from '../src/app/router';
import { getState, update } from '../src/store/store';
import { render, settle, until, useFake } from './helpers';

describe('was this useful?', () => {
  it('sends a second quick tap only after the first has reached the service', async () => {
    const got = useFake('staff', 0.02);
    const sent: unknown[] = [];
    let release: () => void = () => {};
    setFetch(async (input, init) => {
      if (input.includes('/helpfulness')) {
        sent.push(JSON.parse(String(init?.body)).value);
        if (sent.length === 1) await new Promise<void>((done) => { release = done; });
      }
      return got.fake.fetch(input, init);
    });
    update((s) => ({ ...s, phase: 'booting' }));
    await act(async () => navigate('/connect-basecamp'));
    const { el, unmount } = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(8);
    const useful = () => [...el.querySelectorAll<HTMLButtonElement>('.useful__acts button')].find((b) => /This is useful/.test(b.textContent ?? ''));
    await act(async () => useful()?.click());
    await act(async () => useful()?.click());
    await settle(3);
    expect(sent).toEqual(['useful']);
    await act(async () => release());
    await settle(4);
    expect(sent).toEqual(['useful', null]);
    expect(useful()?.getAttribute('aria-pressed')).toBe('false');
    await unmount();
  });

  it('takes a note only as long as the service does', async () => {
    useFake('staff', 0.02);
    update((s) => ({ ...s, phase: 'booting' }));
    await act(async () => navigate('/connect-basecamp'));
    const { el, unmount } = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(8);
    const not = [...el.querySelectorAll<HTMLButtonElement>('.useful__acts button')].find((b) => /Not useful/.test(b.textContent ?? ''));
    await act(async () => not?.click());
    await settle(3);
    const say = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => /say what was missing or wrong/.test(b.textContent ?? ''));
    await act(async () => say?.click());
    expect(el.querySelector<HTMLTextAreaElement>('textarea#wrong')?.maxLength).toBe(2000);
    await unmount();
  });
});
