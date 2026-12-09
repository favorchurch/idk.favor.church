// The one visibility rule in the prototype. Every list, search, answer and
// related link goes through it, so nothing the viewer may not see is rendered,
// counted or hinted at.
//
// PROPOSED: three tiers. The real mapping from Rock groups to tiers belongs to
// Rock Security, and the real check runs on the server for every route, index,
// search, quick link, preview and retrieval call. Unknown means no.
import type { Article, Change, Person, Tier, Visibility } from '../data/types';
import type { State } from './store';

const RANK: Record<Tier, number> = { anonymous: 0, member: 1, leader: 2, staff: 3 };
const NEEDS: Record<Visibility, number> = { 'signed-in': 1, leaders: 2, staff: 3 };

export const signedIn = (p: Person) => RANK[p.tier] > 0;

export function canSee(p: Person, visibility: Visibility): boolean {
  return RANK[p.tier] >= NEEDS[visibility];
}

export function visibleArticles(s: State, p: Person): Article[] {
  return Object.values(s.articles)
    .filter((a) => canSee(p, a.visibility))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Returns nothing for a missing article and for one the viewer may not see. The page cannot tell them apart. */
export function readable(s: State, p: Person, slug: string): Article | null {
  const article = s.articles[slug];
  return article && canSee(p, article.visibility) ? article : null;
}

export function waitingChange(s: State, slug: string): Change | undefined {
  return s.changes.find((c) => c.slug === slug && c.status === 'waiting');
}

export const openFlags = (s: State, slug: string) => s.flags.filter((f) => f.slug === slug && f.status === 'open');

export const VISIBILITY_LABEL: Record<Visibility, string> = {
  'signed-in': 'Everyone signed in',
  leaders: 'Leaders and staff',
  staff: 'Staff only',
};

export function search(s: State, p: Person, query: string): Article[] {
  const words = query.toLowerCase().split(/\W+/).filter((w) => w.length > 1);
  if (!words.length) return [];
  return visibleArticles(s, p)
    .map((a) => {
      const hay = `${a.title} ${a.summary} ${a.keywords.join(' ')} ${a.topic}`.toLowerCase();
      const score = words.reduce((n, w) => n + (hay.includes(w) ? (a.title.toLowerCase().includes(w) ? 3 : 1) : 0), 0);
      return { a, score };
    })
    .filter((r) => r.score > 0)
    .sort((x, y) => y.score - x.score)
    .map((r) => r.a);
}

/**
 * An article's history, newest first, as this viewer may see it. What a reader wrote when
 * flagging an article, and who they are, was sent to the editors and stays with them: everyone
 * else sees only that it was flagged.
 */
export function historyFor(article: Article, isEditor: boolean) {
  return [...article.history].reverse().map((h) =>
    h.action === 'flagged' && !isEditor
      ? { at: h.at, by: null, action: h.action, note: 'Sent to the editors.' }
      : { ...h, by: h.by as string | null },
  );
}
