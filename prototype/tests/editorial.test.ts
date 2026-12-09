import { beforeEach, describe, expect, it } from 'vitest';
import type { Artifact, Block, Conversation } from '../src/data/types';
import { complete, runTurn, startConversation } from '../src/services/askService';
import { historyFor } from '../src/store/access';
import { actions, answerFrom, getState, restore } from '../src/store/store';

const corrected: Block[] = [
  { t: 'p', text: 'Emails need time for writing and a test send.' },
  { t: 'h2', text: 'the weekend cut-off' },
  { t: 'p', text: 'For a weekend email, your request needs to be in by **Wednesday, 6PM**.' },
];

function propose() {
  const article = getState().articles['email-cut-offs']!;
  actions.proposeChange('email-cut-offs', 'editor', {
    title: article.title,
    summary: article.summary,
    blocks: corrected,
    sources: article.sources,
    note: 'The template moved the cut-off.',
  });
  return getState().changes.find((c) => c.slug === 'email-cut-offs' && c.status === 'waiting')!;
}

beforeEach(() => {
  actions.signIn('staff');
  actions.reset();
});

describe('correcting and publishing an article', () => {
  it('leaves readers on the published version until a reviewer publishes', () => {
    propose();
    const text = JSON.stringify(getState().articles['email-cut-offs']!.blocks);
    expect(text).toContain('Thursday, 11:59PM');
    expect(text).not.toContain('Wednesday, 6PM');
  });

  it('keeps one waiting correction per article', () => {
    propose();
    propose();
    expect(getState().changes.filter((c) => c.slug === 'email-cut-offs' && c.status === 'waiting')).toHaveLength(1);
  });

  it('makes B3 answer from the published text, never from the old one', () => {
    const change = propose();
    actions.publish(change.id, 'reviewer', '');
    const article = getState().articles['email-cut-offs']!;
    expect(article.answer).toContain('Wednesday, 6PM');
    expect(article.answer).not.toContain('Thursday');
  });

  it('records who reviewed it, clears its flag, and writes the history', () => {
    const change = propose();
    actions.publish(change.id, 'reviewer', '');
    const state = getState();
    const article = state.articles['email-cut-offs']!;
    expect(article.reviewedBy).toBe('reviewer');
    expect(article.history.at(-1)).toMatchObject({ by: 'reviewer', action: 'published' });
    expect(state.flags.filter((f) => f.slug === 'email-cut-offs' && f.status === 'open')).toEqual([]);
  });

  it('takes the answer from the paragraph that states the fact', () => {
    expect(answerFrom('A summary.', corrected)).toBe('For a weekend email, your request needs to be in by Wednesday, 6PM.');
    expect(answerFrom('A summary.', [])).toBe('A summary.');
  });
});

const artifact = (fields: Artifact['fields'], state: Artifact['state'] = 'needs_information'): Artifact => ({
  draftId: 'draft-test',
  revision: 1,
  state,
  template: { id: 'form', label: 'Form request' },
  title: 'A form',
  destination: { provider: 'basecamp', project: 'SYNTHETIC REQUEST PIPELINE', list: '[FOR TRIAGE]', verified: true },
  actingAs: { displayName: 'Sample Staff' },
  fields,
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

describe('a request draft', () => {
  it('never overwrites what the requester typed while B3 was working', () => {
    const edited = artifact([field('audience', 'Staff only', 'requester-stated'), field('needed_by', '')]);
    const done = complete(edited, { audience: 'Volunteers', needed_by: 'Friday, Dec 18' });
    expect(done.fields.find((f) => f.key === 'audience')).toMatchObject({ value: 'Staff only', provenance: 'requester-stated' });
    expect(done.fields.find((f) => f.key === 'needed_by')).toMatchObject({ value: 'Friday, Dec 18', provenance: 'model-suggested' });
  });

  it('is not ready while an attestation only the requester can give is empty', () => {
    const done = complete(artifact([field('audience', ''), field('qa', '')]), { audience: 'Volunteers' });
    expect(done.state).toBe('needs_information');
  });

  it('comes back from a reload ready to confirm again, not stuck filing', () => {
    const conv: Conversation = {
      id: 'c-test',
      owner: 'staff',
      startedAt: '2026-12-09T00:00:00.000Z',
      title: 'A form',
      messages: [],
      artifact: artifact([field('audience', 'Volunteers')], 'submitting'),
      busy: true,
    };
    const [back] = restore([conv]);
    expect(back).toMatchObject({ busy: false, artifact: { state: 'ready_for_review', receipt: null } });
  });
});

describe('a conversation belongs to its owner', () => {
  it('records who started it', () => {
    const id = startConversation('What does Awaiting Reply mean?');
    expect(getState().conversations.find((c) => c.id === id)).toMatchObject({ owner: 'staff' });
  });

  it('refuses a turn from anyone else', async () => {
    const id = startConversation('What does Awaiting Reply mean?');
    actions.signIn('member');
    await runTurn(id, 'Let me in');
    expect(getState().conversations.find((c) => c.id === id)!.messages).toEqual([]);
  });
});

describe('what a reader wrote when flagging an article', () => {
  it('is shown to editors and to nobody else', () => {
    actions.flag('basecamp-101', 'member', 'The triage list was renamed.');
    const article = getState().articles['basecamp-101']!;
    const forReader = historyFor(article, false)[0]!;
    expect(forReader).toMatchObject({ action: 'flagged', by: null, note: 'Sent to the editors.' });
    expect(JSON.stringify(historyFor(article, false))).not.toContain('renamed');
    expect(historyFor(article, true)[0]).toMatchObject({ by: 'member', note: 'The triage list was renamed.' });
  });
});

describe('a reply interrupted by a reload', () => {
  it('is stopped and can be tried again, instead of looking like work in progress', () => {
    const conv: Conversation = {
      id: 'c-cut',
      owner: 'staff',
      startedAt: '2026-12-09T00:00:00.000Z',
      title: 'A question',
      messages: [
        { id: 'm1', from: 'you', text: 'What does Awaiting Reply mean?' },
        { id: 'm2', from: 'b3', text: '', streaming: true, steps: [{ id: 's1', label: 'Reading', status: 'running' }] },
      ],
      artifact: null,
      busy: true,
    };
    const reply = restore([conv])[0]!.messages[1]!;
    expect(reply).toMatchObject({ streaming: false, failed: true, text: 'The reply stopped before it finished.' });
    expect(reply.steps).toEqual([{ id: 's1', label: 'Reading', status: 'failed' }]);
  });
});
