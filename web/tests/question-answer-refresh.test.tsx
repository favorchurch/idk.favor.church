// An operator adds an answer to a question sent to B3. The answer is saved; then the page's own
// refresh fails. The page must keep saying the answer was added, so nobody adds it twice.
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { setFetch } from '../src/api/http';
import type { AdminGap } from '../src/api/types';
import { QuestionPage } from '../src/pages/Questions';
import { update } from '../src/store/store';
import { render, settle } from './helpers';

const ID = '00000000-0000-4000-8000-0000000000a1';
const GAP: AdminGap = {
  id: ID, status: 'received', resolution: null, triage: null, kept: true,
  sentAt: '2025-12-01T08:00:00.000Z', updatedAt: '2025-12-01T08:00:00.000Z', expectedBy: null, answers: 0,
  shared: { kind: 'summary', summary: 'Synthetic summary of a question.', messages: [], files: [] },
};

afterEach(() => update((s) => ({ ...s, capabilities: [] })));

describe('adding an answer', () => {
  it('keeps "Added" on screen when the refresh after it fails', async () => {
    let reads = 0;
    const posts: unknown[] = [];
    setFetch((input, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      const answer = (status: number, value: unknown) =>
        Promise.resolve(new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } }));
      if (input === `/v1/admin/gaps/${ID}` && method === 'GET') {
        reads += 1;
        return reads === 1 ? answer(200, { gap: GAP, answers: [] }) : answer(503, { error: 'unavailable' });
      }
      if (input === `/v1/admin/gaps/${ID}/answers` && method === 'POST') {
        posts.push(JSON.parse(String(init?.body)));
        return answer(201, { id: crypto.randomUUID() });
      }
      return answer(404, { error: 'not_found' });
    });
    update((s) => ({ ...s, phase: 'ready', capabilities: ['ask', 'operate'] }));
    const { el, unmount } = await render(<QuestionPage id={ID} />);
    await settle();
    const box = el.querySelector<HTMLTextAreaElement>('#q-body');
    if (!box) throw new Error('no answer box');
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      set?.call(box, 'A synthetic answer.');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const form = el.querySelector('form');
    await act(async () => form?.requestSubmit());
    await settle();
    expect(posts).toHaveLength(1);
    expect(reads).toBe(2);
    expect(el.textContent).toContain('Added.');
    expect(el.textContent).not.toContain('couldn’t open that page');
    await unmount();
  });

  it('reads the question again when it was taken back meanwhile, and stops offering the form', async () => {
    let reads = 0;
    setFetch((input, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      const answer = (status: number, value: unknown) =>
        Promise.resolve(new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } }));
      if (input === `/v1/admin/gaps/${ID}` && method === 'GET') {
        reads += 1;
        return answer(200, { gap: reads === 1 ? GAP : { ...GAP, status: 'withdrawn', kept: false, shared: null }, answers: [] });
      }
      if (input === `/v1/admin/gaps/${ID}/answers` && method === 'POST') {
        return answer(409, { error: 'not_kept', detail: ['This question was taken back or closed. There is nothing to answer.'] });
      }
      return answer(404, { error: 'not_found' });
    });
    update((s) => ({ ...s, phase: 'ready', capabilities: ['ask', 'operate'] }));
    const { el, unmount } = await render(<QuestionPage id={ID} />);
    await settle();
    expect(el.textContent).toContain('Synthetic summary of a question.');
    const box = el.querySelector<HTMLTextAreaElement>('#q-body');
    if (!box) throw new Error('no answer box');
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      set?.call(box, 'A synthetic answer.');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => el.querySelector('form')?.requestSubmit());
    await settle();
    expect(reads).toBe(2);
    expect(el.querySelector('form')).toBeNull();
    expect(el.textContent).toContain('nothing to answer');
    expect(el.textContent).not.toContain('Synthetic summary of a question.');
    await unmount();
  });
});
