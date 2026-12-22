// A link to a section whose heading was reworded finds the section under its new anchor.
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { setFetch } from '../src/api/http';
import { App } from '../src/app/App';
import { navigate } from '../src/app/router';
import { getState, update } from '../src/store/store';
import { render, settle, until, useFake } from './helpers';

describe('a link to a renamed section', () => {
  it('moves to where the service says the section is now', async () => {
    const got = useFake('staff', 0.02);
    const asked: string[] = [];
    setFetch(async (input, init) => {
      const found = /\/v1\/knowledge\/articles\/first-week\/sections\/([^/?]+)$/.exec(input);
      if (found?.[1]) {
        asked.push(decodeURIComponent(found[1]));
        return new Response(JSON.stringify({ canonicalSlug: 'first-week', anchor: 'your-team' }), { headers: { 'content-type': 'application/json' } });
      }
      return got.fake.fetch(input, init);
    });
    update((s) => ({ ...s, phase: 'booting' }));
    await act(async () => navigate('/first-week#the-team-you-join'));
    const { el, unmount } = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(10);
    expect(el.querySelector('#your-team')).not.toBeNull();
    expect(asked).toEqual(['the-team-you-join']);
    expect(location.pathname).toBe('/first-week');
    expect(location.hash).toBe('#your-team');
    history.replaceState(null, '', '/');
    await unmount();
  });

  it('asks nothing when the section is on the page', async () => {
    const got = useFake('staff', 0.02);
    const asked: string[] = [];
    setFetch(async (input, init) => {
      if (/\/sections\//.test(input)) asked.push(input);
      return got.fake.fetch(input, init);
    });
    update((s) => ({ ...s, phase: 'booting' }));
    await act(async () => navigate('/first-week#your-team'));
    const { unmount } = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(10);
    expect(asked).toEqual([]);
    history.replaceState(null, '', '/');
    await unmount();
  });
});
