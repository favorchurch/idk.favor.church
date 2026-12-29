// The "your writing" page against the fake API: it offers only what the service takes.
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { navigate } from '../src/app/router';
import { getState, update } from '../src/store/store';
import { render, settle, until, useFake } from './helpers';

describe('your writing', () => {
  it('offers no new-article page, since new articles are not taken from writers yet', async () => {
    useFake('writer', 0.02);
    update((s) => ({ ...s, phase: 'booting' }));
    await act(async () => navigate('/knowledge/yours'));
    const { el, unmount } = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(8);
    expect(el.textContent).toMatch(/your writing/);
    expect(el.querySelector('a[href="/knowledge/new"]')).toBeNull();
    await unmount();
  });
});
