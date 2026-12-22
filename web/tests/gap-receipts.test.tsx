// Questions sent to B3 stay readable: from another tab, without Ask, and with many files to pick from.
// Synthetic people and files only.
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { ApiError, setFetch } from '../src/api/http';
import { App } from '../src/app/App';
import { navigate } from '../src/app/router';
import { FILES_MAX, GapReceipt, GapSheet, previewFailure } from '../src/components/Gap';
import type { Attachment, Conversation, Gap } from '../src/data/types';
import { actions, getState, localDate, update } from '../src/store/store';
import { bootAs, render, settle, until, useFake } from './helpers';

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

describe('a question sent from another tab', () => {
  it('reads the questions again before saying it is gone', async () => {
    const { fake } = await bootAs('staff');
    const listed = (await (await fake.fetch('/v1/me/gaps', { method: 'GET' })).json()) as { gaps: Gap[] };
    const sent = listed.gaps[0]!;
    // This tab read its list before the question was sent elsewhere.
    actions.setGaps(listed.gaps.filter((g) => g.id !== sent.id));
    const { el, unmount } = await render(<GapReceipt id={sent.id} />);
    await until(() => getState().gaps.some((g) => g.id === sent.id));
    await settle(8);
    expect(el.textContent).not.toMatch(/no longer with B3/);
    expect(el.querySelector('[aria-label="Your question to B3"]')).not.toBeNull();
    await unmount();
  });
});

describe('questions sent before Ask was taken away', () => {
  it('are still listed, so they can be taken back', async () => {
    const got = useFake('staff', 0.02);
    setFetch(async (input, init) => {
      const answer = await got.fake.fetch(input, init);
      if (!input.endsWith('/v1/me')) return answer;
      const me = (await answer.json()) as { capabilities: string[] };
      return json({ ...me, capabilities: me.capabilities.filter((c) => c !== 'ask') });
    });
    update((s) => ({ ...s, phase: 'booting' }));
    await act(async () => navigate('/you'));
    const { unmount } = await render(<App />);
    await until(() => getState().phase !== 'booting');
    expect(getState().capabilities).not.toContain('ask');
    expect(getState().gaps.length).toBeGreaterThan(0);
    await unmount();
  });
});

describe('files to send with a question', () => {
  it(`stops at ${FILES_MAX}, and says why the service refuses more`, async () => {
    const { fake } = await bootAs('staff');
    setFetch(async (input, init) => {
      if (/\/gaps\/preview$/.test(input)) return json({ digest: 'synthetic-digest', shared: 'summary', summary: 'x', messages: [], files: [] });
      return fake.fetch(input, init);
    });
    const now = new Date().toISOString();
    const attachments: Attachment[] = Array.from({ length: FILES_MAX + 1 }, (_, i) => ({
      id: `att-${i}`, name: `synthetic-${i}.png`, size: 1200, kind: 'image', type: 'image/png', status: 'ready', progress: 1,
      keptUntil: localDate(Date.now() + 20 * 86400000),
    }));
    const conv: Conversation = {
      id: 'c-many', owner: 'staff', startedAt: now, updatedAt: now, title: 'A synthetic question', busy: false, artifact: null,
      messages: [{ id: 'm1', from: 'you', text: 'Where is the synthetic roster?', attachments }, { id: 'm2', from: 'idk', text: 'idk has no article on that.' }],
    };
    const { unmount } = await render(<GapSheet conv={conv} onClose={() => {}} />);
    await settle(20);
    const boxes = () => [...document.querySelectorAll<HTMLInputElement>('.gapsheet__pick input[type="checkbox"]')];
    expect(boxes()).toHaveLength(FILES_MAX + 1);
    for (const box of boxes().slice(0, FILES_MAX)) await act(async () => box.click());
    await settle(20);
    expect(boxes().filter((b) => b.checked)).toHaveLength(FILES_MAX);
    expect(boxes().at(-1)?.disabled).toBe(true);
    expect(previewFailure(new ApiError(400, 'invalid_files'))).toBe(`Tick up to ${FILES_MAX} files to send with one question.`);
    await unmount();
  });
});
