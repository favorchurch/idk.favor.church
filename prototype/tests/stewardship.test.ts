// Written, checked and stamped are three different claims. These tests pin that the product never
// turns one into another, and that B3's work never passes for a person's.
import { beforeEach, describe, expect, it } from 'vitest';
import { person } from '../src/data/people';
import type { Block } from '../src/data/types';
import { canStamp, contributionsOf, escalationsFor, historyFor, stampState } from '../src/store/access';
import { actions, answerFrom, getState } from '../src/store/store';

const corrected: Block[] = [
  { t: 'p', text: 'Emails need time for writing and a test send.' },
  { t: 'h2', text: 'the weekend cut-off' },
  { t: 'p', text: 'For a weekend email, your request needs to be in by **Wednesday, 6PM**.' },
];

const article = (slug: string) => getState().articles[slug]!;

beforeEach(() => {
  actions.signIn('staff');
  actions.reset();
});

describe('a person’s stamp', () => {
  it('is on this version, on an earlier one, or absent, and the three are told apart', () => {
    expect(stampState(article('basecamp-101'))).toBe('current');
    expect(stampState(article('first-week'))).toBe('earlier');
    expect(stampState(article('which-request-template'))).toBe('none');
  });

  it('is not carried forward when B3 updates the article', () => {
    actions.autoUpdate('basecamp-101', corrected, 'A source changed.');
    const a = article('basecamp-101');
    expect(a.version).toBe(5);
    expect(a.publishedBy).toBe('b3');
    expect(a.stamp).toMatchObject({ by: 'owner', version: 4 });
    expect(stampState(a)).toBe('earlier');
  });

  it('can be given only by someone who owns the section and may read the article', () => {
    expect(canStamp(person('owner'), article('basecamp-101'))).toBe(true);
    expect(canStamp(person('writer'), article('basecamp-101'))).toBe(false);
    expect(canStamp(person('staff'), article('basecamp-101'))).toBe(false);
    // The owner of "requests" does not own "serving teams".
    expect(canStamp(person('owner'), article('running-check-in'))).toBe(false);
  });

  it('names its version and its person, and can be withdrawn only by that person', () => {
    actions.stamp('which-request-template', 'owner');
    expect(article('which-request-template').stamp).toMatchObject({ by: 'owner', version: 2 });
    actions.withdrawStamp('which-request-template', 'writer');
    expect(article('which-request-template').stamp).not.toBeNull();
    actions.withdrawStamp('which-request-template', 'owner');
    expect(article('which-request-template').stamp).toBeNull();
  });
});

describe('what B3 publishes on its own', () => {
  it('is recorded as published by B3, never by a person', () => {
    actions.autoUpdate('which-request-template', corrected, 'A source changed.');
    const a = article('which-request-template');
    expect(a.publishedBy).toBe('b3');
    expect(a.history.at(-1)).toMatchObject({ by: 'b3', action: 'updated', version: 3 });
    expect(a.stamp).toBeNull();
  });

  it('makes idk answer from the published text, never from the old one', () => {
    actions.autoUpdate('email-cut-offs', corrected, 'A source changed.');
    expect(article('email-cut-offs').answer).toContain('Wednesday, 6PM');
    expect(article('email-cut-offs').answer).not.toContain('Thursday');
    expect(answerFrom('A summary.', [])).toBe('A summary.');
  });

  it('records a check that changed nothing as a check, and leaves the version alone', () => {
    actions.recordCheck('basecamp-101', 'All 3 sources still match.');
    const a = article('basecamp-101');
    expect(a.version).toBe(4);
    expect(a.history.at(-1)).toMatchObject({ by: 'b3', action: 'checked' });
    expect(stampState(a)).toBe('current');
  });
});

describe('what B3 will not decide alone', () => {
  it('goes to the owner of the section and to nobody else', () => {
    const state = getState();
    expect(escalationsFor(state, person('owner')).map((e) => e.id).sort()).toEqual(['esc-1', 'esc-2']);
    for (const who of ['member', 'captain', 'staff', 'writer']) {
      expect(escalationsFor(state, person(who))).toEqual([]);
    }
  });

  it('leaves readers on the published version until a person decides', () => {
    expect(JSON.stringify(article('email-cut-offs').blocks)).toContain('Thursday, 11:59PM');
    expect(article('email-cut-offs').watch?.state).toBe('escalated');
  });

  it('records a person’s decision as theirs, and does not stamp it for them', () => {
    actions.decide('esc-1', 'owner', 'publish', '', false);
    const a = article('email-cut-offs');
    expect(JSON.stringify(a.blocks)).toContain('Wednesday, 6PM');
    expect(a.publishedBy).toBe('owner');
    expect(a.writtenBy).toBe('b3');
    expect(a.watch).toBeNull();
    // The old stamp is on version 1. Deciding did not move it.
    expect(a.stamp).toMatchObject({ version: 1 });
    expect(stampState(a)).toBe('earlier');
  });

  it('stamps the decided version only when the person asks for that too', () => {
    actions.decide('esc-1', 'owner', 'publish', '', true);
    expect(stampState(article('email-cut-offs'))).toBe('current');
    expect(article('email-cut-offs').stamp).toMatchObject({ by: 'owner', version: 2 });
  });

  it('can end with the current version kept', () => {
    actions.decide('esc-1', 'owner', 'keep', 'The GUIDE list is right.', false);
    const a = article('email-cut-offs');
    expect(a.version).toBe(1);
    expect(JSON.stringify(a.blocks)).toContain('Thursday, 11:59PM');
    expect(a.watch).toBeNull();
    expect(getState().flags.filter((f) => f.slug === 'email-cut-offs' && f.status === 'open')).toEqual([]);
  });

  it('can publish an article that did not exist, at the visibility it was proposed for', () => {
    actions.decide('esc-2', 'owner', 'publish', '', false);
    expect(article('who-sees-request-notes')).toMatchObject({ visibility: 'leaders', version: 1, publishedBy: 'owner' });
  });
});

describe('a writer’s own work', () => {
  it('is listed to its writer and to nobody else, owners included', () => {
    const state = getState();
    expect(contributionsOf(state, person('writer')).length).toBe(3);
    expect(contributionsOf(state, person('owner'))).toEqual([]);
    expect(contributionsOf(state, person('staff'))).toEqual([]);
  });

  it('names the writer as writer and B3 as publisher when a check passes', () => {
    const id = actions.saveContribution('writer', 'running-check-in', {
      title: 'running check-in',
      summary: 'Opening a check-in station.',
      blocks: corrected,
      sources: article('running-check-in').sources,
      note: 'Fixed a step.',
    });
    actions.publishContribution(id);
    const a = article('running-check-in');
    expect(a).toMatchObject({ writtenBy: 'writer', publishedBy: 'b3', version: 2 });
    expect(a.stamp).toBeNull();
    expect(getState().contributions.find((c) => c.id === id)!.status).toBe('published');
  });

  it('does not let a correction written against an older version erase what was published since', () => {
    const before = article('running-check-in');
    const draft = { title: before.title, summary: before.summary, blocks: corrected, sources: before.sources, note: 'Fixed a step.' };
    const id = actions.saveContribution('writer', 'running-check-in', draft);
    expect(getState().contributions.find((c) => c.id === id)!.from).toBe(before.version);
    // B3 publishes an update while the correction is still being written.
    const between = [...before.blocks, { t: 'p' as const, text: 'Added in between.' }];
    expect(actions.autoUpdate('running-check-in', between, 'A source changed.', before.version)).toBe(true);
    // False is what stops B3 announcing "published" for it.
    expect(actions.publishContribution(id)).toBe(false);
    expect(article('running-check-in').version).toBe(before.version + 1);
    expect(article('running-check-in').blocks).toEqual(between);
    const returned = getState().contributions.find((c) => c.id === id)!;
    expect(returned.status).toBe('returned');
    expect(returned.outcome).toMatch(/moved on to version/);
    // Sent again by a writer who has the new version open, it is published as the next one.
    actions.saveContribution('writer', 'running-check-in', draft, id, before.version + 1);
    expect(actions.publishContribution(id)).toBe(true);
    expect(article('running-check-in')).toMatchObject({ version: before.version + 2, writtenBy: 'writer' });
  });

  it('carries the version a proposal was written against to the owner who decides', () => {
    const before = article('running-check-in');
    const id = actions.saveContribution('writer', 'running-check-in', {
      title: before.title,
      summary: before.summary,
      blocks: corrected,
      sources: before.sources,
      note: 'Fixed a step.',
    });
    const c = getState().contributions.find((x) => x.id === id)!;
    actions.escalate({
      slug: c.slug,
      topic: c.topic,
      visibility: c.visibility,
      reason: 'conflict',
      summary: 'Publish a correction.',
      why: 'Two sources disagree.',
      evidence: [],
      proposal: { title: c.title, summary: c.summary, blocks: c.blocks, sources: c.sources, writtenBy: c.by, from: c.from },
      contributionId: c.id,
    });
    actions.autoUpdate('running-check-in', [...before.blocks, { t: 'p', text: 'Added in between.' }], 'A source changed.', before.version);
    const waiting = getState().escalations.find((e) => e.contributionId === id)!;
    // The page compares these two numbers and tells the owner the article has moved on.
    expect(waiting.proposal!.from).toBe(before.version);
    expect(article('running-check-in').version).toBe(before.version + 1);

    // An owner who has not seen the version readers see today cannot publish over it.
    actions.decide(waiting.id, 'owner', 'publish', '', false);
    actions.decide(waiting.id, 'owner', 'publish', '', false, before.version);
    expect(article('running-check-in').version).toBe(before.version + 1);
    expect(getState().escalations.find((e) => e.id === waiting.id)!.status).toBe('open');
    // With that version in front of them, the decision is theirs and it is recorded.
    actions.decide(waiting.id, 'owner', 'publish', '', false, before.version + 1);
    expect(article('running-check-in')).toMatchObject({ version: before.version + 2, publishedBy: 'owner' });
    expect(getState().escalations.find((e) => e.id === waiting.id)!.status).toBe('decided');
  });

  it('keeps a draft away from readers', () => {
    actions.saveContribution('writer', 'basecamp-101', {
      title: 'Basecamp 101',
      summary: 'Changed.',
      blocks: corrected,
      sources: [],
      note: 'A draft.',
    });
    expect(article('basecamp-101').summary).not.toBe('Changed.');
    expect(article('basecamp-101').version).toBe(4);
  });
});

describe('what a reader wrote when flagging an article', () => {
  it('is shown to them and to the section’s owner, and to no other reader', () => {
    actions.flag('basecamp-101', 'member', 'The spare station moved upstairs.');
    const a = article('basecamp-101');
    const forReader = historyFor(a, person('captain'))[0]!;
    expect(forReader).toMatchObject({ action: 'flagged', by: null });
    expect(JSON.stringify(historyFor(a, person('captain')))).not.toContain('upstairs');
    expect(historyFor(a, person('member'))[0]).toMatchObject({ by: 'member', note: 'The spare station moved upstairs.' });
    expect(historyFor(a, person('owner'))[0]).toMatchObject({ by: 'member', note: 'The spare station moved upstairs.' });
  });
});
