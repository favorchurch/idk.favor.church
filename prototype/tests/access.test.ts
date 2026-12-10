// The design's no-leak rules, as tests. In the real application these run on the server; here
// they pin what the prototype's access functions promise, so the promise can be carried over.
import { beforeEach, describe, expect, it } from 'vitest';
import { person } from '../src/data/people';
import { canSee, readable, search, visibleArticles } from '../src/store/access';
import { actions, getState } from '../src/store/store';

const slugs = (who: string) => visibleArticles(getState(), person(who)).map((a) => a.slug).sort();

beforeEach(() => {
  actions.signIn('staff');
  actions.reset();
});

describe('who can see which articles', () => {
  it('shows a signed-out visitor nothing at all', () => {
    expect(slugs('visitor')).toEqual([]);
  });

  it('shows a signed-in member only what everyone signed in may read', () => {
    const seen = visibleArticles(getState(), person('member'));
    expect(seen.map((a) => a.slug)).toEqual(expect.arrayContaining(['basecamp-101', 'how-idk-works']));
    expect(seen.every((a) => a.visibility === 'signed-in')).toBe(true);
  });

  it('adds leader articles for a captain, and nothing that is staff only', () => {
    const seen = visibleArticles(getState(), person('captain'));
    expect(seen.map((a) => a.slug)).toEqual(
      expect.arrayContaining(['basecamp-101', 'captains-start-here', 'how-idk-works', 'label-wont-print', 'running-check-in']),
    );
    expect(seen.some((a) => a.visibility === 'leaders')).toBe(true);
    expect(seen.some((a) => a.visibility === 'staff')).toBe(false);
    // Every article that is staff only is one the captain cannot list.
    expect(slugs('staff').filter((slug) => getState().articles[slug]!.visibility === 'staff').some((slug) => slugs('captain').includes(slug))).toBe(false);
  });

  it('treats an unknown tier as no access', () => {
    expect(canSee({ ...person('member'), tier: 'anonymous' }, 'signed-in')).toBe(false);
  });
});

describe('nothing restricted leaks', () => {
  it('answers a restricted article exactly like one that does not exist', () => {
    const state = getState();
    expect(readable(state, person('member'), 'which-request-template')).toBeNull();
    expect(readable(state, person('member'), 'no-such-article')).toBeNull();
  });

  it('never returns a search result the viewer may not read', () => {
    const state = getState();
    expect(search(state, person('member'), 'template email cut-off')).toEqual([]);
    expect(search(state, person('staff'), 'template').map((a) => a.slug)).toContain('which-request-template');
  });

  it('keeps every search result inside what the viewer can list', () => {
    const state = getState();
    for (const who of ['member', 'captain', 'staff']) {
      const allowed = new Set(visibleArticles(state, person(who)).map((a) => a.slug));
      for (const hit of search(state, person(who), 'request basecamp email team idk check-in')) {
        expect(allowed.has(hit.slug)).toBe(true);
      }
    }
  });
});
