// What is personal stays personal. Conversations, files, stars, reading history and
// suggestions belong to one person, and no role opens somebody else's.
import { beforeEach, describe, expect, it } from 'vitest';
import { person, SIGNALS } from '../src/data/people';
import { runTurn, startConversation } from '../src/services/askService';
import { conversationsOf, quickLinksFor, readable, searchConversations, suggestionsFor, usefulCounts, usefulOf } from '../src/store/access';
import { actions, getState, personalOf } from '../src/store/store';

beforeEach(() => {
  actions.signIn('staff');
  actions.reset();
});

describe('a conversation belongs to its owner', () => {
  it('lists a person only their own', () => {
    const state = getState();
    expect(conversationsOf(state, person('staff')).length).toBeGreaterThan(0);
    for (const who of ['member', 'captain', 'writer', 'owner']) {
      expect(conversationsOf(state, person(who))).toEqual([]);
    }
  });

  it('searches only the asker’s own conversations, whatever their role', () => {
    const state = getState();
    expect(searchConversations(state, person('staff'), 'schedule').length).toBeGreaterThan(0);
    expect(searchConversations(state, person('owner'), 'schedule')).toEqual([]);
  });

  it('records who started it, and refuses a turn from anyone else', async () => {
    const id = startConversation('What does Awaiting Reply mean?');
    expect(getState().conversations.find((c) => c.id === id)).toMatchObject({ owner: 'staff' });
    actions.signIn('owner');
    await runTurn(id, 'Let me in');
    expect(getState().conversations.find((c) => c.id === id)!.messages).toEqual([]);
  });

  it('can be deleted by its owner, and by nobody else', () => {
    actions.deleteConversation('owner', 'c-issue');
    expect(getState().conversations.some((c) => c.id === 'c-issue')).toBe(true);
    actions.deleteConversation('staff', 'c-issue');
    expect(getState().conversations.some((c) => c.id === 'c-issue')).toBe(false);
  });

  it('takes its attachments and its draft with it when deleted', () => {
    actions.deleteConversation('staff', 'c-issue');
    expect(JSON.stringify(getState().conversations)).not.toContain('schedule-page.png');
  });

  it('deletes all of one person’s without touching anyone else’s', () => {
    actions.signIn('writer');
    const theirs = startConversation('A question from someone else');
    actions.deleteAllConversations('staff');
    const left = getState().conversations;
    expect(left.map((c) => c.id)).toEqual([theirs]);
  });
});

describe('suggestions', () => {
  it('never suggest an article the person may not read', () => {
    const state = getState();
    for (const who of ['member', 'captain', 'staff', 'writer', 'owner']) {
      for (const s of suggestionsFor(state, person(who))) {
        expect(readable(state, person(who), s.article.slug)).not.toBeNull();
      }
    }
  });

  it('drop a restricted article even when a signal points at it', () => {
    // A captain's signal that pointed at a staff-only article would suggest nothing for it.
    SIGNALS.captain!.push({ id: 't', kind: 'role', label: 'Test', source: 'Test', suggests: ['first-week'] });
    const slugs = suggestionsFor(getState(), person('captain')).map((s) => s.article.slug);
    SIGNALS.captain!.pop();
    expect(slugs).not.toContain('first-week');
  });

  it('always come with the person’s own signal as the reason', () => {
    const mine = SIGNALS.staff!.map((s) => s.id);
    for (const s of suggestionsFor(getState(), person('staff'))) expect(mine).toContain(s.signal.id);
  });

  it('stop when the person turns them off', () => {
    actions.setSuggestions('staff', false);
    expect(suggestionsFor(getState(), person('staff'))).toEqual([]);
  });

  it('stop using one kind of signal when that kind is switched off', () => {
    actions.setSignalKind('staff', 'feature', false);
    expect(suggestionsFor(getState(), person('staff')).some((s) => s.signal.kind === 'feature')).toBe(false);
  });

  it('do not bring back an article the person said was not useful', () => {
    actions.dismissSuggestion('staff', 'first-week');
    expect(suggestionsFor(getState(), person('staff')).map((s) => s.article.slug)).not.toContain('first-week');
  });

  it('are one person’s: switching them off for one changes nothing for another', () => {
    const before = suggestionsFor(getState(), person('captain')).length;
    actions.setSuggestions('staff', false);
    expect(suggestionsFor(getState(), person('captain')).length).toBe(before);
  });
});

describe('a person’s own knowledge page', () => {
  it('keeps stars per person', () => {
    actions.toggleStar('captain', 'basecamp-101');
    expect(personalOf(getState(), 'captain').stars).toContain('basecamp-101');
    expect(personalOf(getState(), 'staff').stars).not.toContain('basecamp-101');
  });

  it('gives B3 a count of who found an article useful, and never a name', () => {
    const article = () => getState().articles['basecamp-101']!;
    actions.rateArticle('staff', 'basecamp-101', 'not');
    actions.rateArticle('captain', 'basecamp-101', 'useful');
    expect(usefulOf(getState(), 'staff', article())).toBe('not');
    expect(usefulOf(getState(), 'captain', article())).toBe('useful');
    const signal = usefulCounts(getState(), article());
    expect(signal).toEqual({ useful: 1, not: 1 });
    expect(JSON.stringify(signal)).not.toMatch(/staff|captain/);
    // Changing your mind replaces your answer. Taking it back removes it.
    actions.rateArticle('staff', 'basecamp-101', 'useful');
    expect(usefulCounts(getState(), article())).toEqual({ useful: 2, not: 0 });
    actions.rateArticle('staff', 'basecamp-101', null);
    expect(usefulCounts(getState(), article())).toEqual({ useful: 1, not: 0 });
  });

  it('asks again when the article changes, because the answer was about the old version', () => {
    actions.rateArticle('staff', 'basecamp-101', 'not');
    actions.autoUpdate('basecamp-101', getState().articles['basecamp-101']!.blocks, 'A source changed.');
    const article = getState().articles['basecamp-101']!;
    expect(usefulOf(getState(), 'staff', article)).toBeNull();
    expect(usefulCounts(getState(), article)).toEqual({ useful: 0, not: 0 });
  });

  it('remembers where you stopped, and not while history is paused', () => {
    actions.recordReading('staff', 'how-idk-works', 0.4, 'who B3 is');
    expect(personalOf(getState(), 'staff').reading['how-idk-works']).toMatchObject({ progress: 0.4, section: 'who B3 is' });
    actions.setHistoryPaused('staff', true);
    actions.recordReading('staff', 'first-week', 0.9, null);
    expect(personalOf(getState(), 'staff').reading['first-week']).toBeUndefined();
  });

  it('records the version that was on the page, which is not always the newest', () => {
    // B3 published version 5 while version 4 was still on this reader's page.
    const blocks = getState().articles['basecamp-101']!.blocks;
    actions.autoUpdate('basecamp-101', blocks, 'A source changed.');
    expect(getState().articles['basecamp-101']!.version).toBe(5);
    actions.recordReading('staff', 'basecamp-101', 0.6, null, 4);
    expect(personalOf(getState(), 'staff').reading['basecamp-101']).toMatchObject({ version: 4, progress: 0.6 });
    // So their knowledge page still says there is an update to read.
    actions.recordReading('staff', 'basecamp-101', 0.2, null);
    expect(personalOf(getState(), 'staff').reading['basecamp-101']).toMatchObject({ version: 5, progress: 0.2 });
  });

  it('clears reading history without touching stars', () => {
    const before = personalOf(getState(), 'staff');
    actions.clearReading('staff');
    const after = personalOf(getState(), 'staff');
    expect(after.reading).toEqual({});
    expect(after.stars).toEqual(before.stars);
  });

  it('never offers a quick link to an article the person may not read', () => {
    actions.setQuickLinks('member', ['template', 'connect', 'rock']);
    expect(quickLinksFor(getState(), person('member')).map((l) => l.id)).toEqual(['rock']);
  });
});
