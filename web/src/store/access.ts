// The prototype's access rules, moved to where they belong. Every read below is of something the
// service already decided this viewer may see: /v1/knowledge/* returns only readable articles,
// /v1/conversations only the person's own, /v1/me/* only their own records. So nothing here widens
// or narrows access; it shapes what arrived for a page. An article the service did not return is
// absent, and the page answers exactly as it does for one that does not exist.
//
// Two boundaries, kept apart, both on the server:
//   SHARED KNOWLEDGE is visible by audience (Rock Security's grants, ADR 0019 section 6).
//   PERSONAL RECORDS belong to one person. There is no grant that opens somebody else's.
import { defaultQuickLinks, QUICK_LINKS } from '../data/people';
import type {
  Article,
  ArticleKind,
  Contribution,
  Conversation,
  Escalation,
  Gap,
  Person,
  QuickLink,
  Revision,
  Signal,
  Tier,
  Visibility,
} from '../data/types';
import { personalOf, type State } from './store';

const RANK: Record<Tier, number> = { anonymous: 0, member: 1, leader: 2, staff: 3 };
const NEEDS: Record<Visibility, number> = { 'signed-in': 1, leaders: 2, staff: 3 };

export const signedIn = (p: Person) => RANK[p.tier] > 0;

/** What the viewer's audiences cover. Used only to say it back to them on "what idk knows about you". */
export function canSee(p: Person, visibility: Visibility): boolean {
  return RANK[p.tier] >= NEEDS[visibility];
}

/** Everything the service listed for this viewer, newest first. */
export function visibleArticles(s: State, _p?: Person): Article[] {
  return Object.values(s.articles)
    .filter((a) => !s.missing[a.slug])
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Returns nothing for an article the service did not return. The page cannot tell missing from restricted. */
export function readable(s: State, _p: Person, slug: string): Article | null {
  if (!slug || s.missing[slug]) return null;
  return s.articles[slug] ?? null;
}

export const VISIBILITY_LABEL: Record<Visibility, string> = {
  'signed-in': 'Everyone signed in',
  leaders: 'Leaders and staff',
  staff: 'Staff only',
};

/**
 * The words of a query, in any script: Korean or accented words are words too. A lone Latin letter
 * or digit says nothing and is dropped; a lone character of another script (one hanja, one hangul
 * syllable) can be a whole word, so it stays.
 */
function words(query: string) {
  return query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 || (w !== '' && !/^[a-z0-9]$/.test(w)));
}

/** Whether a query has a word to search for. "a", "7" or "?" alone has none, so it filters nothing. */
export function hasWords(query: string): boolean {
  return words(query).length > 0;
}

/**
 * Narrows the listed articles by words, for the finder on Explore. It ranks only what the service
 * already returned; the search dialog asks the service itself (/v1/knowledge/search).
 */
export function search(s: State, p: Person, query: string): Article[] {
  const terms = words(query);
  if (!terms.length) return [];
  return visibleArticles(s, p)
    .map((a) => {
      const hay = `${a.title} ${a.summary} ${a.keywords.join(' ')} ${a.topic}`.toLowerCase();
      const score = terms.reduce((n, w) => n + (hay.includes(w) ? (a.title.toLowerCase().includes(w) ? 3 : 1) : 0), 0);
      return { a, score };
    })
    .filter((r) => r.score > 0)
    .sort((x, y) => y.score - x.score)
    .map((r) => r.a);
}

/** The person's own conversations, newest first. The service lists no one else's. */
export function conversationsOf(s: State, _p?: Person): Conversation[] {
  return [...s.conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

// ----- Provenance: three different things, never merged -----

/**
 * What this person said about the version of the article that is published now. An answer given
 * to an earlier version does not carry over: the article changed, so the question is open again.
 */
export function usefulOf(state: State, who: string, a: Article): 'useful' | 'not' | null {
  const said = personalOf(state, who).useful[a.slug];
  return said && said.version === a.version ? said.value : null;
}

export function stampState(a: Article): 'current' | 'earlier' | 'none' {
  if (!a.stamp) return 'none';
  return a.stamp.version === a.version ? 'current' : 'earlier';
}

/** Stamping and deciding belong to whoever owns the article's section. The service checks again. */
export function canStamp(p: Person, a: Pick<Article, 'topic' | 'visibility'>): boolean {
  return p.owns.includes(a.topic);
}

/** What B3 has sent to this person to decide. The service lists only the owner's. */
export function escalationsFor(s: State, _p?: Person): Escalation[] {
  return s.escalations.filter((e) => e.status === 'open');
}

export function escalationFor(s: State, _p: Person, id: string): Escalation | null {
  return s.escalations.find((x) => x.id === id && x.status === 'open') ?? null;
}

/** A writer's own work. The service lists only the writer's. */
export function contributionsOf(s: State, p: Person): Contribution[] {
  return p.canWrite ? s.contributions : [];
}

/** Readers cannot list each other's flags. The article's own watch says when B3 is checking it. */
export const openFlags = (_s: State, _slug: string): { id: string }[] => [];

/**
 * An article's history, newest first. The service already removed who flagged it and what they
 * wrote for anyone but the section's owner and the reader themself; a flag that still arrives
 * without a name is said the same plain way.
 */
export function historyFor(article: Article, viewer: Person) {
  const owner = canStamp(viewer, article);
  return [...article.history].reverse().map((h) =>
    h.action === 'flagged' && !owner && h.by !== viewer.id
      ? { ...h, by: null as string | null, note: 'A reader said this may be out of date.' }
      : { ...h, by: h.by as string | null },
  );
}

// ----- Suggestions: from the person's own signals, and only ever articles they may read -----

export interface Suggestion {
  article: Article;
  signal: Signal;
}

export function signalsFor(s: State, p: Person): Signal[] {
  const mine = personalOf(s, p.id);
  if (!mine.suggestions) return [];
  return s.signals.filter(
    // What a person does in Rock is used only if they turned that on. It is off for everyone by default.
    (sig) => !mine.signalsOff.includes(sig.kind) && (sig.kind !== 'feature' || mine.rockUsage),
  );
}

/** Finished and dismissed articles drop out. An article the person may not read is never listed. */
export function suggestionsFor(s: State, p: Person): Suggestion[] {
  const mine = personalOf(s, p.id);
  const seen = new Set<string>();
  const out: Suggestion[] = [];
  for (const signal of signalsFor(s, p)) {
    for (const slug of signal.suggests) {
      const article = readable(s, p, slug);
      if (!article || seen.has(slug) || mine.dismissed.includes(slug)) continue;
      const read = mine.reading[slug];
      if (read && read.progress >= 0.95 && read.version === article.version) continue;
      seen.add(slug);
      out.push({ article, signal });
    }
  }
  return out.slice(0, 4);
}

/**
 * The quick links the person keeps, including any not shown now because they may not read the
 * article today. A change is made to this list, so the hidden ones are not dropped with it.
 */
export function storedQuickLinks(s: State, p: Person): string[] {
  return personalOf(s, p.id).quickLinks ?? defaultQuickLinks(p);
}

/** The person's quick links, minus any whose article they may not read. */
export function quickLinksFor(s: State, p: Person): QuickLink[] {
  const ids = storedQuickLinks(s, p);
  return ids
    .map((id) => QUICK_LINKS.find((l) => l.id === id))
    .filter((l): l is QuickLink => Boolean(l))
    .filter((l) => l.external || readable(s, p, l.href.slice(1)) !== null);
}

/** Every quick link this person could add. */
export function availableQuickLinks(s: State, p: Person): QuickLink[] {
  return QUICK_LINKS.filter((l) => l.external || readable(s, p, l.href.slice(1)) !== null);
}

// ----- Exploring the shared knowledge base -----

export interface Browse {
  kind?: ArticleKind | 'all';
  /** 'all', 'central' for articles that are not about one campus, or a campus name. */
  campus?: string;
}

const CAMPUS_CODE: Record<string, string> = { Manila: 'MNL', Brisbane: 'BNE', Seoul: 'SEL' };
const ALL_CAMPUSES = Object.keys(CAMPUS_CODE).length;

/** Central means for every campus, as the service counts it. An article for two campuses is not central. */
function forCampus(a: Article, campus: string): boolean {
  const codes = a.campuses as readonly string[] | undefined;
  if (codes === undefined || codes.length === 0) return campus === 'central' ? !a.campus : !a.campus || a.campus === campus;
  const central = codes.length >= ALL_CAMPUSES;
  if (campus === 'central') return central;
  const code = CAMPUS_CODE[campus];
  return central || (code !== undefined && codes.includes(code));
}

/** Narrows a list the viewer may already see. It never widens one. */
export function narrow(list: Article[], f: Browse): Article[] {
  return list.filter(
    (a) =>
      (!f.kind || f.kind === 'all' || a.kind === f.kind) &&
      (!f.campus || f.campus === 'all' || forCampus(a, f.campus)),
  );
}

/** New to the knowledge base: a first version, published in the last two weeks. */
export function isNew(a: Article & { firstPublishedAt?: string }): boolean {
  const first = a.firstPublishedAt ?? a.history.find((h) => h.action === 'published')?.at;
  return a.version === 1 && Boolean(first) && Date.now() - new Date(first!).getTime() < 14 * 86400000;
}

export interface RecordEntry {
  article: Article;
  entry: Omit<Revision, 'by'> & { by: string | null };
}

/**
 * The record of what changed, newest first, from /v1/knowledge/changes: articles this viewer may
 * read and no others, about articles and never about readers.
 */
export function recordFor(s: State, _p?: Person): RecordEntry[] {
  return s.changes
    .map((c, i) => ({ article: s.missing[c.slug] ? undefined : s.articles[c.slug], entry: c.entry, i }))
    .filter((x): x is { article: Article; entry: RecordEntry['entry']; i: number } => Boolean(x.article))
    .sort((x, y) => y.entry.at.localeCompare(x.entry.at) || y.entry.version - x.entry.version || x.i - y.i)
    .map(({ article, entry }) => ({ article, entry }));
}

// ----- Questions a person sent to B3: theirs alone -----

export function gapsOf(s: State, _p?: Person): Gap[] {
  return [...s.gaps].sort((a, b) => b.sentAt.localeCompare(a.sentAt));
}

export function gapFor(s: State, _p: Person, id: string | undefined): Gap | null {
  return s.gaps.find((g) => g.id === id) ?? null;
}
