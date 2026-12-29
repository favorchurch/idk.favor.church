// A finder query with no word filters nothing, and a read that answers after sign-out is dropped.
// Synthetic people and articles only.
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { setFetch } from '../src/api/http';
import { navigate } from '../src/app/router';
import { ExplorePage } from '../src/pages/Explore';
import { getState, loadChanges, signedOut } from '../src/store/store';
import { bootAs, render, settle } from './helpers';

describe('the finder on Explore', () => {
  it('lists every article for a one-letter or punctuation query, instead of saying nothing matches', async () => {
    await bootAs('staff');
    for (const q of ['a', '7', '?']) {
      await act(async () => navigate(`/?q=${encodeURIComponent(q)}`));
      const { el, unmount } = await render(<ExplorePage />);
      await settle(8);
      expect(el.textContent).not.toMatch(/Nothing you can read matches that/);
      await unmount();
    }
  });
});

describe('reading the record of changes', () => {
  it('drops an answer that arrives after sign-out', async () => {
    const { fake } = await bootAs('staff');
    let release: (r: Response) => void = () => {};
    setFetch(async (input, init) => {
      if (/\/v1\/knowledge\/changes$/.test(input)) {
        const answer = await fake.fetch(input, init);
        return new Promise<Response>((done) => { release = () => done(answer); });
      }
      return fake.fetch(input, init);
    });
    const reading = loadChanges();
    await settle(4);
    signedOut();
    release(new Response());
    await reading.catch(() => {});
    expect(getState().changes).toEqual([]);
  });
});
