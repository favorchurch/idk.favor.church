// The request safeguards carried from the existing Ask Rock page, plus the new ones for files.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Artifact, Attachment, Conversation } from '../src/data/types';
import { attach, complete, demo, detach, editField, runTurn, startConversation, stopTurn, submit } from '../src/services/askService';
import { KEEP_DAYS, keptUntil } from '../src/services/attachments';
import { actions, FILE_GONE, getState, restore } from '../src/store/store';

beforeEach(() => {
  actions.signIn('staff');
  actions.reset();
});

afterEach(() => {
  vi.useRealTimers();
  demo.failNext = false;
});

const artifact = (fields: Artifact['fields'], state: Artifact['state'] = 'needs_information'): Artifact => ({
  draftId: 'draft-test',
  revision: 1,
  state,
  template: { id: 'form', label: 'Form request' },
  title: 'A form',
  destination: { provider: 'basecamp', project: 'SYNTHETIC REQUEST PIPELINE', list: '[FOR TRIAGE]', verified: true },
  actingAs: { displayName: 'Sam Sample' },
  fields,
  attachments: [],
  problem: null,
  receipt: null,
});

const field = (key: string, value: string, provenance: Artifact['fields'][number]['provenance'] = null) => ({
  key,
  label: key,
  kind: 'text' as const,
  value,
  required: true,
  editable: true,
  provenance,
});

const file = (id: string, status: Attachment['status'] = 'ready'): Attachment => ({
  id,
  name: `${id}.png`,
  size: 1000,
  kind: 'image',
  type: 'image/png',
  status,
  progress: 1,
});

const conv = (id: string) => getState().conversations.find((c) => c.id === id)!;

describe('a request draft', () => {
  it('never overwrites what the requester typed while idk was working', () => {
    const edited = artifact([field('audience', 'Staff only', 'requester-stated'), field('needed_by', '')]);
    const done = complete(edited, { audience: 'Volunteers', needed_by: 'Friday, Dec 18' });
    expect(done.fields.find((f) => f.key === 'audience')).toMatchObject({ value: 'Staff only', provenance: 'requester-stated' });
    expect(done.fields.find((f) => f.key === 'needed_by')).toMatchObject({ value: 'Friday, Dec 18', provenance: 'model-suggested' });
  });

  it('is not ready while an attestation only the requester can give is empty', () => {
    const done = complete(artifact([field('audience', ''), field('qa', '')]), { audience: 'Volunteers' });
    expect(done.state).toBe('needs_information');
  });

  it('counts an edit as a change, so a confirmation in progress is void', () => {
    const before = conv('c-form').artifact!.revision;
    editField('c-form', 'audience', 'Volunteers');
    expect(conv('c-form').artifact!.revision).toBe(before + 1);
    expect(conv('c-form').artifact!.fields.find((f) => f.key === 'audience')).toMatchObject({ provenance: 'requester-stated' });
  });

  it('is filed only from "ready for review", and nothing is filed while details are missing', async () => {
    await submit('c-form');
    expect(conv('c-form').artifact).toMatchObject({ state: 'needs_information', receipt: null });
  });

  it('is not filed when Basecamp is not connected, and says so', async () => {
    for (const key of ['audience', 'needed_by', 'qa']) editField('c-form', key, 'Yes, they have');
    actions.setBasecamp(false);
    await submit('c-form');
    expect(conv('c-form').artifact).toMatchObject({ state: 'action_required', receipt: null });
  });

  it('comes back from a reload ready to confirm again, not stuck filing', () => {
    const c: Conversation = { ...conv('c-form'), busy: true, artifact: artifact([field('audience', 'Volunteers')], 'submitting') };
    expect(restore([c])[0]).toMatchObject({ busy: false, artifact: { state: 'ready_for_review', receipt: null } });
  });
});

describe('files on a request', () => {
  it('join it only when they finished attaching', () => {
    const next = attach(artifact([field('audience', 'Volunteers')], 'ready_for_review'), [file('a'), file('b', 'error'), file('c', 'uploading')]);
    expect(next.attachments.map((a) => a.id)).toEqual(['a']);
  });

  it('count as a change, so adding or removing one voids a confirmation', () => {
    const ready = artifact([field('audience', 'Volunteers')], 'ready_for_review');
    expect(attach(ready, [file('a')]).revision).toBe(ready.revision + 1);
    const before = conv('c-form').artifact!.revision;
    actions.patchConversation('c-form', (c) => ({ ...c, artifact: attach(c.artifact!, [file('a')]) }));
    detach('c-form', 'a');
    expect(conv('c-form').artifact!.revision).toBe(before + 2);
    expect(conv('c-form').artifact!.attachments).toEqual([]);
  });

  it('cannot be added to or taken off a request that is already filed', () => {
    const filed = conv('c-issue').artifact!;
    expect(attach(filed, [file('late')])).toBe(filed);
    detach('c-issue', 'a-i1');
    expect(conv('c-issue').artifact!.attachments).toHaveLength(1);
  });

  it('are given their 30 days when they are sent, then expire and leave a request that was not filed', async () => {
    const ask = 'The team schedule page shows last month for me.';
    const id = startConversation(ask);
    const sent = file('fresh');
    expect(sent.keptUntil).toBeUndefined();
    await runTurn(id, ask, [sent]);
    const c = conv(id);
    const kept = c.messages.find((m) => m.from === 'you')!.attachments![0]!;
    expect(kept.keptUntil).toBe(keptUntil());
    expect(c.artifact!.attachments.map((a) => a.id)).toContain(sent.id);
    // A day inside the 30 keeps it. The day after the last one, it is gone from the message and the draft.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + (KEEP_DAYS - 1) * 86_400_000);
    expect(restore([c])[0]!.messages.find((m) => m.from === 'you')!.attachments![0]!.status).toBe('ready');
    vi.setSystemTime(Date.now() + 3 * 86_400_000);
    const later = restore([c])[0]!;
    expect(later.messages.find((m) => m.from === 'you')!.attachments![0]!.status).toBe('expired');
    expect(later.artifact!.attachments.map((a) => a.id)).not.toContain(sent.id);
  }, 15000);

  it('expire in a tab that stayed open, without a reload, and say so on the draft', async () => {
    const ask = 'The team schedule page shows last month for me.';
    const id = startConversation(ask);
    await runTurn(id, ask, [{ ...file('open-tab'), preview: 'blob:local' }]);
    expect(actions.sweepFiles()).toBe(false);
    const before = conv(id).artifact!.revision;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + (KEEP_DAYS + 1) * 86_400_000);
    expect(actions.sweepFiles()).toBe(true);
    const c = conv(id);
    const gone = c.messages.find((m) => m.from === 'you')!.attachments![0]!;
    expect(gone).toMatchObject({ status: 'expired', name: 'open-tab.png' });
    expect(gone.preview).toBeUndefined();
    expect(c.artifact!.attachments).toHaveLength(0);
    expect(c.artifact!.revision).toBe(before + 1);
    expect(c.artifact!.problem).toEqual({ message: FILE_GONE, action: 'none' });
    // Nothing more to do the second time, and the note goes once the requester changes the draft.
    expect(actions.sweepFiles()).toBe(false);
    editField(id, c.artifact!.fields.find((f) => f.editable)!.key, 'It shows November.');
    expect(conv(id).artifact!.problem).toBeNull();
  }, 15000);

  it('are checked again at the moment of filing, and a request that lost one is not filed until it is read again', async () => {
    await runTurn('c-form', 'Here is the poster for it.', [file('poster')]);
    for (const key of ['audience', 'needed_by', 'qa']) editField('c-form', key, 'Yes, they have');
    expect(conv('c-form').artifact).toMatchObject({ state: 'ready_for_review' });
    expect(conv('c-form').artifact!.attachments.map((a) => a.id)).toContain('poster');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + (KEEP_DAYS + 1) * 86_400_000);
    await submit('c-form');
    expect(conv('c-form').artifact).toMatchObject({ state: 'ready_for_review', receipt: null });
    expect(conv('c-form').artifact!.attachments.map((a) => a.id)).not.toContain('poster');
    // Confirmed again, as it now reads, it is filed.
    await submit('c-form');
    expect(conv('c-form').artifact).toMatchObject({ state: 'submitted' });
  }, 15000);

  it('have their preview let go when the file expires or its conversation is deleted, so the tab keeps no copy', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    try {
      const one = URL.createObjectURL(new Blob(['one']));
      const two = URL.createObjectURL(new Blob(['two']));
      const ask = 'The team schedule page shows last month for me.';
      const first = startConversation(ask);
      await runTurn(first, ask, [{ ...file('expires'), preview: one }]);
      const second = startConversation(ask);
      await runTurn(second, ask, [{ ...file('deleted'), preview: two }]);
      // Sending lets nothing go: the conversation shows the picture.
      expect(revoke).not.toHaveBeenCalled();

      actions.deleteConversation('staff', second);
      expect(revoke.mock.calls.map((c) => c[0])).toEqual([two]);

      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.now() + (KEEP_DAYS + 1) * 86_400_000);
      actions.sweepFiles();
      expect(revoke.mock.calls.map((c) => c[0])).toEqual([two, one]);
    } finally {
      revoke.mockRestore();
    }
  }, 15000);

  it('lose their local preview when a conversation is saved and restored', () => {
    const c: Conversation = {
      ...conv('c-question'),
      messages: [{ id: 'm', from: 'you', text: 'See this', attachments: [{ ...file('a'), preview: 'blob:local' }] }],
    };
    expect(restore([c])[0]!.messages[0]!.attachments![0]).not.toHaveProperty('preview');
  });
});

describe('a reply', () => {
  it('that was interrupted by a reload is stopped and can be tried again', () => {
    const c: Conversation = {
      ...conv('c-question'),
      busy: true,
      messages: [
        { id: 'm1', from: 'you', text: 'What does Awaiting Reply mean?' },
        { id: 'm2', from: 'idk', text: '', streaming: true, steps: [{ id: 's1', label: 'Reading', status: 'running' }] },
      ],
    };
    const reply = restore([c])[0]!.messages[1]!;
    expect(reply).toMatchObject({ streaming: false, failed: true, text: 'The reply stopped before it finished.' });
    expect(reply.steps).toEqual([{ id: 's1', label: 'Reading', status: 'failed' }]);
  });

  it('can be stopped, and stopping drafts nothing', async () => {
    const id = startConversation('I need a sign-up form for our volunteer orientation night.');
    const turn = runTurn(id, 'I need a sign-up form for our volunteer orientation night.');
    stopTurn(id);
    await turn;
    const c = conv(id);
    expect(c.busy).toBe(false);
    expect(c.artifact).toBeNull();
    expect(c.messages.at(-1)).toMatchObject({ from: 'idk', stopped: true, streaming: false });
  });

  it('that stopped after the draft was made is written again as the opening, not read as an answer', async () => {
    const ask = 'I need a sign-up form for our volunteer orientation night.';
    const id = startConversation(ask);
    demo.failNext = true;
    await runTurn(id, ask);
    const broken = conv(id);
    expect(broken.artifact).not.toBeNull();
    expect(broken.messages.at(-1)).toMatchObject({ from: 'idk', failed: true, opened: 'form' });
    expect(broken.messages.at(-1)!.suggestedReply).toBeUndefined();

    await runTurn(id, ask, [], { again: true });
    const again = conv(id);
    const reply = again.messages.at(-1)!;
    // The same draft, the opening questions, and the sample answer the first try never got to offer.
    expect(again.artifact!.draftId).toBe(broken.artifact!.draftId);
    expect(reply).toMatchObject({ from: 'idk', card: true, streaming: false });
    expect(reply.failed).toBeFalsy();
    expect(reply.suggestedReply).toBeTruthy();
    expect(reply.text).not.toMatch(/scripted demo, so I can't read a free answer/);
    expect(again.messages.filter((m) => m.from === 'you')).toHaveLength(1);
  }, 15000);

  it('is written into its own message, and leaves alone what B3 sends while it is being written', async () => {
    const ask = 'I need a sign-up form for our volunteer orientation night.';
    const id = startConversation(ask);
    const fromB3 = { id: 'm-b3', from: 'idk' as const, text: 'B3 came back about your earlier question.', followUp: 'gap-earlier' };
    demo.failNext = true;
    const turn = runTurn(id, ask);
    await new Promise((r) => setTimeout(r, 60));
    actions.patchConversation(id, (c) => ({ ...c, messages: [...c.messages, fromB3] }));
    await turn;
    // B3's message is untouched, and the reply that failed is the one before it.
    expect(conv(id).messages.at(-1)).toEqual(fromB3);
    expect(conv(id).messages.at(-2)).toMatchObject({ from: 'idk', failed: true, streaming: false, opened: 'form' });

    await runTurn(id, ask, [], { again: true });
    const after = conv(id).messages;
    // Trying again replaces the failed reply only, and still knows it was the opening.
    expect(after.filter((m) => m.id === 'm-b3')).toEqual([fromB3]);
    expect(after.filter((m) => m.failed)).toHaveLength(0);
    expect(after.at(-1)).toMatchObject({ from: 'idk', card: true, streaming: false });
    expect(after.at(-1)!.suggestedReply).toBeTruthy();
  }, 15000);

  it('answers a question only from an article the asker may read', async () => {
    actions.signIn('member');
    const id = startConversation('Which template do I use for an email?');
    await runTurn(id, 'Which template do I use for an email?');
    const reply = conv(id).messages.at(-1)!;
    expect(reply.sources ?? []).not.toContain('which-request-template');
    expect(reply.sources ?? []).not.toContain('email-cut-offs');
  }, 15000);
});
