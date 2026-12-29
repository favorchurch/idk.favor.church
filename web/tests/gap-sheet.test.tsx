// The "send to B3" sheet only ever asks for files it still offers. Synthetic people and files only.
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { setFetch } from '../src/api/http';
import { GapSheet } from '../src/components/Gap';
import type { Attachment, Conversation } from '../src/data/types';
import { localDate } from '../src/store/store';
import { bootAs, render, settle } from './helpers';

function withPicture(status: Attachment['status']): Conversation {
  const now = new Date().toISOString();
  return {
    id: 'c-sheet', owner: 'staff', startedAt: now, updatedAt: now, title: 'A synthetic question', busy: false, artifact: null,
    messages: [
      { id: 'm1', from: 'you', text: 'Where is the synthetic roster?', attachments: [{ id: 'att-sheet', name: 'roster.png', size: 1200, kind: 'image', type: 'image/png', status, progress: 1, keptUntil: localDate(Date.now() + 20 * 86400000) }] },
      { id: 'm2', from: 'idk', text: 'idk has no article on that.' },
    ],
  };
}

describe('the send to B3 sheet', () => {
  it('stops asking for a ticked file once it has expired, so the preview is not refused for it', async () => {
    const { fake } = await bootAs('staff');
    const asked: string[][] = [];
    setFetch(async (input, init) => {
      if (/\/gaps\/preview$/.test(input)) {
        asked.push((JSON.parse(String(init?.body)) as { attachmentIds: string[] }).attachmentIds);
        return new Response(JSON.stringify({ digest: 'synthetic-digest', shared: 'summary', summary: 'x', messages: [], files: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return fake.fetch(input, init);
    });
    const { root, unmount } = await render(<GapSheet conv={withPicture('ready')} onClose={() => {}} />);
    await settle(40);
    const box = document.querySelector<HTMLInputElement>('.gapsheet__pick input[type="checkbox"]');
    expect(box).not.toBeNull();
    await act(async () => box?.click());
    await settle(40);
    expect(asked.at(-1)).toEqual(['att-sheet']);
    await act(async () => root.render(<GapSheet conv={withPicture('expired')} onClose={() => {}} />));
    await settle(40);
    expect(asked.at(-1)).toEqual([]);
    await unmount();
  });
});
