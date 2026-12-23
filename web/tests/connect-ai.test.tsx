// The way to connect an assistant, in the sidebar: there only when the service offers it.
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { navigate } from '../src/app/router';
import { getState, update } from '../src/store/store';
import { render, settle, until, useFake } from './helpers';

async function open(path: string, as: string | null) {
  useFake(as);
  update((s) => ({ ...s, phase: 'booting' }));
  await act(async () => navigate(path));
  const view = await render(<App />);
  await until(() => getState().phase !== 'booting');
  await settle(8);
  return view;
}
const control = (el: HTMLElement) => el.querySelector('nav.side favor-connect-ai');

describe('connecting an assistant', () => {
  it('sits in the sidebar of someone signed in, and goes when the service stops offering it', async () => {
    const { el, unmount } = await open('/', 'staff');
    expect(control(el)?.getAttribute('variant')).toBe('nav');
    await act(async () => update((s) => ({ ...s, connectAi: undefined })));
    expect(control(el)).toBeNull();
    await unmount();
  });

  it('is not shown signed out, or inside Rock', async () => {
    const out = await open('/', null);
    expect(out.el.querySelector('favor-connect-ai')).toBeNull();
    await out.unmount();
    const inside = await open('/?embed=rock', 'staff');
    await act(async () => inside.el.querySelector<HTMLElement>('[aria-label="Open the sidebar"]')!.click());
    expect(inside.el.querySelector('nav.side')).not.toBeNull();
    expect(inside.el.querySelector('favor-connect-ai')).toBeNull();
    await inside.unmount();
  });
});
