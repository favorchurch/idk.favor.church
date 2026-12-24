// The service's real wire shapes, turned into what the pages read. Built from what
// src/service/idk/** sends (reconciled 2026-12-10). Synthetic values only.
import { describe, expect, it } from 'vitest';
import {
  fromActivity,
  fromChanges,
  fromConfirmation,
  fromConnection,
  fromContribution,
  fromEscalations,
  fromFiling,
  fromGapPreview,
  fromSummary,
  fromTree,
  fromTurnEvent,
  type WireArtifact,
} from '../src/api/wire';

const artifact = { draftId: 'd1', revision: 3, fingerprint: 'f'.repeat(64), destination: { provider: 'basecamp', project: 'Synthetic', list: 'Issues', verified: true } } as unknown as WireArtifact;

describe('the turn stream', () => {
  it('names the person’s message and the reply from the service’s first event', () => {
    expect(fromTurnEvent({ event: 'message', data: { messageId: 'm1', replyId: 'r1' } })).toEqual({ event: 'message', data: { youId: 'm1', replyId: 'r1' } });
  });
  it('carries a step as a step, and an error with its code and words', () => {
    expect(fromTurnEvent({ event: 'step', data: { replyId: 'r1', id: 'scope', label: 'Checked what you are asking', status: 'done' } }))
      .toEqual({ event: 'step', data: { replyId: 'r1', step: { id: 'scope', label: 'Checked what you are asking', status: 'done' } } });
    expect(fromTurnEvent({ event: 'error', data: { replyId: 'r1', code: 'model_unavailable', message: 'idk cannot answer right now.', retryable: false } }))
      .toEqual({ event: 'error', data: { replyId: 'r1', error: 'model_unavailable', message: 'idk cannot answer right now.' } });
  });
  it('says how a reply ended, and drops an event it does not know', () => {
    expect(fromTurnEvent({ event: 'done', data: { replyId: 'r1', status: 'stopped' } })).toEqual({ event: 'done', data: { replyId: 'r1', status: 'stopped' } });
    expect(fromTurnEvent({ event: 'surprise', data: {} } as never)).toBeNull();
  });
});

describe('filing', () => {
  it('counts only a filing the service saw land as filed', () => {
    expect(fromFiling({ filing: 'filed', artifact }, artifact).outcome).toBe('filed');
    expect(fromFiling({ filing: 'uncertain', artifact }, artifact).outcome).toBe('uncertain');
    expect(fromFiling({ filing: 'pending', artifact }, artifact).outcome).toBe('uncertain');
    expect(fromFiling({ filing: 'failed', artifact: null }, artifact)).toEqual({ outcome: 'refused', artifact });
  });
  it('confirms the revision and fingerprint the service bound the confirmation to', () => {
    const c = fromConfirmation({ destination: { provider: 'basecamp', project: 'Synthetic', list: 'Issues' }, actingAs: { displayName: 'Sam Sample' }, files: [], artifact }, { revision: 1, fingerprint: 'x' });
    expect(c).toMatchObject({ revision: 3, fingerprint: 'f'.repeat(64), destination: { verified: true }, actingAs: { displayName: 'Sam Sample' } });
  });
  it('says when connecting Basecamp is not offered here', () => {
    expect(fromConnection({ status: 'unavailable', detail: 'Not set up.' })).toEqual({ connected: false, unavailable: 'Not set up.' });
    expect(fromConnection({ status: 'connected', account: 'Sam Sample' })).toEqual({ connected: true, account: 'Sam Sample' });
  });
});

describe('knowledge', () => {
  it('turns the tree into categories, sections and subtopics, and says only which sections are the reader’s', () => {
    const t = fromTree({
      total: 2,
      categories: [{ id: 'work', kind: 'category', name: 'work with Tech', summary: 'How.', count: 2, children: [
        { id: 'requests', kind: 'section', name: 'requests', summary: 'Asking.', count: 2, owned: true, children: [
          { id: 'email', kind: 'subtopic', name: 'email requests', summary: '', count: 1, children: [] },
        ] },
      ] }],
    });
    expect(t.categories[0]).toMatchObject({ id: 'work', sections: [{ name: 'requests', slug: 'requests', subs: [{ id: 'email', name: 'email requests' }] }] });
    expect(t.owned).toEqual(['requests']);
  });
  it('counts a category or subtopic the reader owns as theirs too, as the service does', () => {
    const t = fromTree({
      total: 1,
      categories: [{ id: 'work', kind: 'category', name: 'work with Tech', summary: '', count: 1, owned: true, children: [
        { id: 'requests', kind: 'section', name: 'requests', summary: '', count: 1, children: [
          { id: 'email', kind: 'subtopic', name: 'email requests', summary: '', count: 1, owned: true, children: [] },
        ] },
      ] }],
    });
    expect(t.owned).toEqual(['work', 'email']);
  });
  it('never claims a check or a stamp a list did not carry', () => {
    const s = fromSummary({ id: 'a1', slug: 'x', title: 'X', summary: 'S', kind: 'guide', visibility: 'signed-in', topic: 'requests', version: 2, updatedAt: '2026-12-01T00:00:00Z', firstPublishedAt: null, aiAuthored: true });
    expect(s).toMatchObject({ check: null, stamp: null, writtenBy: 'b3', topic: 'requests' });
  });
  it('keeps the names the service sends beside the record and escalations, and nothing when it sends none', () => {
    const people = [{ id: 'person:preview:1', name: 'Ana Synthetic' }];
    const changes = fromChanges({ entries: [{ article: { id: 'a1', slug: 'x', title: 'X' }, version: 2, at: '2026-12-01T00:00:00Z',
      by: 'person:preview:1', action: 'stamped', note: '' }], next: null, people });
    expect(changes.people).toEqual(people);
    expect(fromEscalations({ escalations: [], people }).people).toEqual(people);
    expect(fromEscalations({ escalations: [] })).toEqual({ escalations: [] });
  });
});

describe('questions sent to B3, and B3’s activity', () => {
  it('shows exactly the payload the service built', () => {
    const p = fromGapPreview({ digest: 'd', sharedDescription: 'A summary you approved.', expiredFiles: [], payload: { version: 1, from: 'Sam Sample', shared: 'summary', summary: 'Why?', messages: [], files: [{ id: 'f', name: 'a.png', size: 3, kind: 'image' }] } });
    expect(p).toEqual({ digest: 'd', from: 'Sam Sample', shared: 'summary', summary: 'Why?', messages: [], files: [{ id: 'f', name: 'a.png', size: 3 }], sharedDescription: 'A summary you approved.' });
  });
  it('uses each event’s own issue time as its sequence, and the cursor when an older service sends none', () => {
    expect(fromActivity({ items: [{ articleId: 'a', kind: 'reading', issuedAt: 40, expiresAt: 5 }], idle: false, cursor: 42 }))
      .toEqual({ cursor: '42', events: [{ articleId: 'a', sequence: 40, kind: 'reading', expiresAt: 5 }] });
    expect(fromActivity({ items: [{ articleId: 'a', kind: 'reading', expiresAt: 5 }], idle: false, cursor: 42 }))
      .toEqual({ cursor: '42', events: [{ articleId: 'a', sequence: 42, kind: 'reading', expiresAt: 5 }] });
  });
});

describe('your writing', () => {
  const base = { id: 'c1', articleId: 'a1', slug: 'synthetic-article', title: 'Synthetic', outcome: null, from: 2, at: '2026-12-01T00:00:00Z' };
  it('keeps the writer’s own words on a returned correction, so fixing it starts from them', () => {
    const c = fromContribution({ ...base, status: 'returned', summary: 'Mine.', blocks: [{ t: 'p', text: 'My synthetic fix.' }], note: 'Why.' }, 'me');
    expect(c).toMatchObject({ summary: 'Mine.', blocks: [{ t: 'p', text: 'My synthetic fix.' }], note: 'Why.' });
  });
  it('leaves the words empty when the service sends none', () => {
    expect(fromContribution({ ...base, status: 'published' }, 'me')).toMatchObject({ summary: '', blocks: [], note: '' });
  });
});
