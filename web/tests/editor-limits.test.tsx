// The article editor against the fake API: it holds a writer to the limits the service checks.
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { navigate } from '../src/app/router';
import { getState, update } from '../src/store/store';
import { render, settle, until, useFake } from './helpers';

function type(box: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = box instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(box, value);
  box.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('the article editor and the service limits', () => {
  it('takes a summary only as long as the service does, and says when the article has too many parts', async () => {
    useFake('writer', 0.02);
    update((s) => ({ ...s, phase: 'booting' }));
    await act(async () => navigate('/first-week/edit'));
    const { el, unmount } = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(8);
    expect(el.querySelector<HTMLInputElement>('#e-sum')?.maxLength).toBe(400);
    const body = el.querySelector<HTMLTextAreaElement>('#e-body');
    const send = () => [...el.querySelectorAll<HTMLButtonElement>('form.form button')].find((b) => /Send suggestion|Publish edit/.test(b.textContent ?? ''));
    expect(body).not.toBeNull();
    if (!body) return;
    await act(async () => type(body, Array.from({ length: 201 }, (_, n) => `Paragraph ${n + 1}.`).join('\n\n')));
    expect(el.textContent).toMatch(/201 parts, and an article can have up to 200/);
    expect(send()?.disabled).toBe(true);
    await act(async () => type(body, Array.from({ length: 200 }, (_, n) => `Paragraph ${n + 1}.`).join('\n\n')));
    expect(el.textContent).not.toMatch(/an article can have up to 200/);
    expect(send()?.disabled).toBe(false);
    await unmount();
  });
});
