// Files: their local previews are let go at every moment their copy goes, and the 30 days are
// applied in an open tab, before a turn, and at the moment of filing.
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Composer } from '../src/components/Composer';
import type { Attachment, Conversation } from '../src/data/types';
import { runTurn } from '../src/services/ask';
import { fromFile } from '../src/services/attachments';
import { startLive } from '../src/services/live';
import { submit } from '../src/services/request';
import { actions, FILE_GONE, getState, loadConversation, localDate } from '../src/store/store';
import { setFetch } from '../src/api/http';
import { bootAs, render, settle } from './helpers';

const yesterday = () => localDate(Date.now() - 86400000);
const nextMonth = () => localDate(Date.now() + 20 * 86400000);

function withFile(id: string, file: Partial<Attachment>, state: 'ready_for_review' | 'submitted' = 'ready_for_review'): Conversation {
  const a: Attachment = { id: 'att-1', name: 'schedule.png', size: 1200, kind: 'image', type: 'image/png', status: 'ready', progress: 1, keptUntil: nextMonth(), ...file };
  return {
    id,
    owner: 'staff',
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    title: 'A request with a file',
    busy: false,
    messages: [{ id: 'm1', from: 'you', text: 'See the picture.', attachments: [a] }],
    artifact: {
      draftId: 'd1',
      revision: 3,
      state,
      template: { id: 'general-issue', label: 'General issue request' },
      title: 'A request with a file',
      destination: { provider: 'basecamp', project: 'P', list: 'L', verified: true },
      actingAs: { displayName: 'Sam Sample' },
      fields: [],
      attachments: [{ id: a.id, name: a.name, size: a.size, kind: a.kind }],
      problem: null,
      receipt: null,
    },
  };
}

describe('a picture preview', () => {
  beforeEach(async () => {
    await bootAs('staff');
  });

  it('is let go when its conversation is deleted', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const c = withFile('c-email', {});
    c.messages[0]!.attachments![0]!.preview = 'blob:test/kept';
    actions.putConversation(c);
    await actions.deleteConversation('staff', 'c-email');
    expect(getState().conversations.some((x) => x.id === 'c-email')).toBe(false);
    expect(revoke).toHaveBeenCalledWith('blob:test/kept');
  });

  it('stays when its conversation is read again from the service, which never has it', async () => {
    const { fake } = await bootAs('staff');
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const c = withFile('c-reread', {});
    setFetch(async (input, init) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'GET' && input.endsWith('/v1/conversations/c-reread')) {
        return new Response(JSON.stringify({ conversation: withFile('c-reread', {}) }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return fake.fetch(input, init);
    });
    c.messages[0]!.attachments![0]!.preview = 'blob:test/reread';
    actions.putConversation(c);
    await loadConversation('c-reread', true);
    const after = getState().conversations.find((x) => x.id === 'c-reread')!;
    expect(after.messages[0]!.attachments![0]!.preview).toBe('blob:test/reread');
    expect(revoke).not.toHaveBeenCalledWith('blob:test/reread');
  });

  it('is let go when its file passes its 30 days in an open tab', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const c = withFile('c-exp', { keptUntil: yesterday() });
    c.messages[0]!.attachments![0]!.preview = 'blob:test/expiring';
    actions.putConversation(c);
    expect(actions.sweepFiles()).toBe(true);
    const after = getState().conversations.find((x) => x.id === 'c-exp')!;
    expect(after.messages[0]!.attachments![0]!.status).toBe('expired');
    expect(after.messages[0]!.attachments![0]!.preview).toBeUndefined();
    expect(revoke).toHaveBeenCalledWith('blob:test/expiring');
    // An unfiled request loses the file, which is a change, and says so.
    expect(after.artifact!.attachments).toEqual([]);
    expect(after.artifact!.revision).toBe(4);
    expect(after.artifact!.problem?.message).toBe(FILE_GONE);
  });

  it('is let go when a file is taken off the composer, and when the composer goes away unsent', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const created: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:test/c${created.length}`;
      created.push(url);
      return url;
    });
    const view = await render(<Composer value="" onChange={() => {}} onSend={() => {}} hint="" placeholder="" conversationFor={() => Promise.resolve('c-email')} />);
    const area = view.el.querySelector('textarea')!;
    const paste = (name: string) => {
      const e = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'clipboardData', { value: { files: [new File(['x'], name, { type: 'image/png' })] } });
      area.dispatchEvent(e);
    };
    await act(async () => paste('one.png'));
    await act(async () => paste('two.png'));
    await settle();
    expect(created).toHaveLength(2);
    const remove = view.el.querySelector<HTMLButtonElement>('button[aria-label="Remove one.png"]')!;
    await act(async () => remove.click());
    expect(revoke).toHaveBeenCalledWith(created[0]);
    await view.unmount();
    expect(revoke).toHaveBeenCalledWith(created[1]);
  });

  it('is made only for images, and only by this tab', () => {
    const made = fromFile(new File(['%PDF'], 'brief.pdf', { type: 'application/pdf' }));
    expect(made.preview).toBeUndefined();
  });
});

describe('the 30 days on a file', () => {
  beforeEach(async () => {
    await bootAs('staff');
  });

  it('are checked again at the moment of filing: a request that lost a file is not filed', async () => {
    const { calls } = await bootAs('staff');
    const c = withFile('c-file', { keptUntil: yesterday() });
    actions.putConversation(c);
    await submit('c-file', { revision: 3, fingerprint: 'f', destination: c.artifact!.destination, actingAs: c.artifact!.actingAs, files: [] });
    expect(calls.some((x) => x.path.endsWith('/request/submit'))).toBe(false);
    const after = getState().conversations.find((x) => x.id === 'c-file')!.artifact!;
    expect(after.state).toBe('ready_for_review');
    expect(after.problem?.message).toBe(FILE_GONE);
  });

  it('leave a filed request alone when its file expires here, because Basecamp has its own copy', () => {
    actions.putConversation(withFile('c-filed', { keptUntil: yesterday() }, 'submitted'));
    actions.sweepFiles();
    const a = getState().conversations.find((x) => x.id === 'c-filed')!.artifact!;
    expect(a.attachments).toEqual([{ id: 'att-1', name: 'schedule.png', size: 1200, kind: 'image', expired: true }]);
    expect(a.revision).toBe(3);
  });

  it('are checked before a turn: an expired file is not sent', async () => {
    const { calls } = await bootAs('staff');
    const c = withFile('c-email', {});
    const expired = { ...c.messages[0]!.attachments![0]!, id: 'att-old', keptUntil: yesterday() };
    await runTurn('c-email', 'Here it is again.', [expired]);
    const sent = calls.find((x) => x.path.endsWith('/turns'));
    expect(sent?.body).toMatchObject({ attachmentIds: [] });
  });

  it('are checked each minute and when the tab comes back, without a reload', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      actions.putConversation(withFile('c-tab', { keptUntil: localDate(Date.now()) }));
      const stop = startLive();
      const realNow = Date.now;
      vi.spyOn(Date, 'now').mockImplementation(() => realNow() + 2 * 86400000);
      vi.advanceTimersByTime(60_000);
      expect(getState().conversations.find((x) => x.id === 'c-tab')!.messages[0]!.attachments![0]!.status).toBe('expired');
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
