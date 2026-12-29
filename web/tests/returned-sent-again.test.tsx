// "Your writing" against the fake API: a returned correction that was sent again is not offered a second time.
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { navigate } from '../src/app/router';
import { getState, update } from '../src/store/store';
import { render, settle, until, useFake } from './helpers';

describe('a returned correction', () => {
  it('stops offering "fix it and send again" once the writer has sent it again', async () => {
    useFake('writer', 0.02);
    update((s) => ({ ...s, phase: 'booting' }));
    await act(async () => navigate('/knowledge/yours'));
    const { el, unmount } = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(8);
    const again = () => el.querySelector('a[href^="/running-check-in/edit?draft="]');
    expect(again()?.textContent).toMatch(/fix it and send again/);
    await act(async () => (again() as HTMLAnchorElement).click());
    await settle(8);
    const title = el.querySelector<HTMLInputElement>('#e-title');
    expect(title).not.toBeNull();
    await act(async () => {
      if (!title) return;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(title, `${title.value} (with its source)`);
      title.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => el.querySelector<HTMLFormElement>('form.form')?.requestSubmit());
    await settle(10);
    expect(location.pathname).toBe('/knowledge/yours');
    expect(again()).toBeNull();
    await unmount();
  });
});
