// The article editor against the fake API: writing on a newer version keeps the blocks the text named.
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { setFetch } from '../src/api/http';
import { navigate } from '../src/app/router';
import { getState, update } from '../src/store/store';
import { render, settle, until, useFake } from './helpers';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('writing on a newer version', () => {
  it('sends the component the writer saw, not the one now in its place', async () => {
    const got = useFake('writer', 0.02);
    const tip = { t: 'callout', tone: 'tip', text: 'Ask your team lead first.' };
    const warning = { t: 'callout', tone: 'warning', text: 'A different callout that B3 added since.' };
    const sent: { baseRevisionId: string; blocks: unknown[] }[] = [];
    let moved = false;
    setFetch(async (input, init) => {
      if (/\/v1\/knowledge\/contributions$/.test(input) && init?.method === 'POST') {
        sent.push(JSON.parse(String(init.body)) as { baseRevisionId: string; blocks: unknown[] });
        if (!moved) {
          moved = true;
          return json({ error: 'stale', detail: ['The article changed since you opened it.'] }, 409);
        }
        return got.fake.fetch(input, init);
      }
      const answer = await got.fake.fetch(input, init);
      if (!/\/v1\/knowledge\/articles\/first-week$/.test(input)) return answer;
      const article = (await answer.json()) as { blocks: unknown[]; version: number };
      if (!moved) return json({ ...article, blocks: [tip, ...article.blocks] });
      return json({ ...article, blocks: [warning, tip, ...article.blocks], revisionId: 'synthetic-newer-revision', version: article.version + 1 });
    });
    update((s) => ({ ...s, phase: 'booting' }));
    await act(async () => navigate('/first-week/edit'));
    const { el, unmount } = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(8);
    const title = el.querySelector<HTMLInputElement>('#e-title');
    expect(el.querySelector<HTMLTextAreaElement>('#e-body')?.value).toMatch(/^\{\{ callout #1 \}\}/);
    await act(async () => {
      if (!title) return;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(title, `${title.value} (clearer)`);
      title.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => el.querySelector<HTMLFormElement>('form.form')?.requestSubmit());
    await settle(8);
    const onNew = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => /^write on version/.test(b.textContent ?? ''));
    await act(async () => onNew?.click());
    await act(async () => el.querySelector<HTMLFormElement>('form.form')?.requestSubmit());
    await settle(10);
    expect(sent).toHaveLength(2);
    expect(sent[1]?.baseRevisionId).toBe('synthetic-newer-revision');
    expect(sent[1]?.blocks[0]).toEqual(tip);
    await unmount();
  });
});
