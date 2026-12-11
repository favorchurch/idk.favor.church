// The prototype's access rules. Every list, search, answer, suggestion and related link goes
// through here, so nothing the viewer may not see is rendered, counted or hinted at.
//
// Two different boundaries live in this file, and the real application keeps them apart:
//   SHARED KNOWLEDGE is visible by tier. PROPOSED: three tiers. The real mapping from Rock groups
//   to tiers belongs to Rock Security.
//   PERSONAL RECORDS (conversations, stars, reading history, suggestions) belong to
//   one person. There is no tier that opens somebody else's.
// Both checks run on the server in the real application. Unknown means no.
import { QUICK_LINKS, defaultQuickLinks, SIGNALS } from '../data/people';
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

export const VISIBILITY_LABEL: Record<Visibility, string> = {
  'signed-in': 'Everyone signed in',
  leaders: 'Leaders and staff',
  staff: 'Staff only',
};

function words(query: string) {
  return query.toLowerCase().split(/\W+/).filter((w) => w.length > 1);
}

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

/** A person's own conversations, newest first. There is no way to ask for anyone else's. */
export function conversationsOf(s: State, p: Person): Conversation[] {
  return s.conversations.filter((c) => c.owner === p.id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Search over the asker's own conversations only: titles and what was said. */
export function searchConversations(s: State, p: Person, query: string): { conv: Conversation; snippet: string }[] {
  const terms = words(query);
  if (!terms.length) return [];
  return conversationsOf(s, p)
    .map((conv) => {
      const title = conv.title.toLowerCase();
      const hit = conv.messages.find((m) => terms.some((w) => m.text.toLowerCase().includes(w)));
      const score = terms.reduce((n, w) => n + (title.includes(w) ? 3 : 0), 0) + (hit ? 1 : 0);
      return { conv, snippet: hit?.text.replace(/\*\*/g, '').replace(/\s+/g, ' ').slice(0, 110) ?? '', score };
    })
    .filter((r) => r.score > 0)
    .sort((x, y) => y.score - x.score);
}

// ----- Provenance: three different things, never merged -----

/** Whether a person's stamp is on the version in front of the reader, on an earlier one, or absent. */
/**
 * What this person said about the version of the article that is published now. An answer given
 * to an earlier version does not carry over: the article changed, so the question is open again.
 */
export function usefulOf(state: State, who: string, a: Article): 'useful' | 'not' | null {
  const said = personalOf(state, who).useful[a.slug];
  return said && said.version === a.version ? said.value : null;
}

/**
 * The signal B3 is given for an article: how many readers said each thing about the current
 * version. Counts only. It never carries who said it.
 */
export function usefulCounts(state: State, a: Article): { useful: number; not: number } {
  const out = { useful: 0, not: 0 };
  for (const who of Object.keys(state.personal)) {
    const said = usefulOf(state, who, a);
    if (said) out[said] += 1;
  }
  return out;
}

export function stampState(a: Article): 'current' | 'earlier' | 'none' {
  if (!a.stamp) return 'none';
  return a.stamp.version === a.version ? 'current' : 'earlier';
}

/** Stamping and deciding belong to whoever owns the article's section. Reading it comes first. */
export function canStamp(p: Person, a: Pick<Article, 'topic' | 'visibility'>): boolean {
  return canSee(p, a.visibility) && p.owns.includes(a.topic);
}

/** What B3 has sent to this person to decide. Only owners of the section, and only if they may read it. */
export function escalationsFor(s: State, p: Person): Escalation[] {
  return s.escalations.filter((e) => e.status === 'open' && canStamp(p, e));
}

export function escalationFor(s: State, p: Person, id: string): Escalation | null {
  const e = s.escalations.find((x) => x.id === id);
  return e && canStamp(p, e) ? e : null;
}

/** A writer's own work. Nobody else's is listed, whatever their role. */
export function contributionsOf(s: State, p: Person): Contribution[] {
  return p.canWrite ? s.contributions.filter((c) => c.by === p.id) : [];
}

export const openFlags = (s: State, slug: string) => s.flags.filter((f) => f.slug === slug && f.status === 'open');

/**
 * An article's history, newest first, as this viewer may see it. What a reader wrote when
 * flagging an article, and who they are, goes to B3 and to the section's owner. Everyone else
 * sees only that it was flagged. The reader who wrote it sees their own note.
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
  return (SIGNALS[p.id] ?? []).filter(
    // What a person does in Rock is used only if they turned that on. It is off for everyone by default.
    (sig) => !mine.signalsOff.includes(sig.kind) && (sig.kind !== 'feature' || mine.rockUsage),
  );
}

/**
 * What idk suggests to this person. The visibility check runs first, so an article the person
 * may not read is never suggested, counted or explained. Finished and dismissed articles drop out.
 */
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

/** The person's quick links, minus any whose article they may not read. */
export function quickLinksFor(s: State, p: Person): QuickLink[] {
  const ids = personalOf(s, p.id).quickLinks ?? defaultQuickLinks(p);
  return ids
    .map((id) => QUICK_LINKS.find((l) => l.id === id))
    .filter((l): l is QuickLink => Boolean(l))
    .filter((l) => l.external || readable(s, p, l.href.slice(1)) !== null);
}

/** Every quick link this person could add. */
export function availableQuickLinks(s: State, p: Person): QuickLink[] {
  return QUICK_LINKS.filter((l) => l.external || readable(s, p, l.href.slice(1)) !== null);
}

// ----- Exploring the shared knowledge base: always through what this viewer may read -----

export interface Browse {
  kind?: ArticleKind | 'all';
  /** 'all', 'central' for articles that are not about one campus, or a campus name. */
  campus?: string;
}

/** Narrows a list the viewer may already see. It never widens one. */
export function narrow(list: Article[], f: Browse): Article[] {
  return list.filter(
    (a) =>
      (!f.kind || f.kind === 'all' || a.kind === f.kind) &&
      (!f.campus || f.campus === 'all' || (f.campus === 'central' ? !a.campus : !a.campus || a.campus === f.campus)),
  );
}

/** New to the knowledge base: a first version, published in the last two weeks. */
export function isNew(a: Article): boolean {
  const first = a.history.find((h) => h.action === 'published');
  return a.version === 1 && Boolean(first) && Date.now() - new Date(first!.at).getTime() < 14 * 86400000;
}

export interface RecordEntry {
  article: Article;
  entry: Omit<Revision, 'by'> & { by: string | null };
}

/** What counts as maintenance: text reached readers, or a person put their name on it. */
const MAINTAINED: Revision['action'][] = ['published', 'updated', 'corrected', 'rolled-back', 'decided', 'stamped'];

/**
 * The record of what changed in the knowledge base, newest first, for articles this viewer may
 * read and no others. It is the same history each article shows, gathered in one place: a
 * ledger of the work, not a feed of who did what.
 */
export function recordFor(s: State, p: Person): RecordEntry[] {
  return visibleArticles(s, p)
    .flatMap((article) =>
      historyFor(article, p)
        .filter((h) => MAINTAINED.includes(h.action))
        .map((entry, i) => ({ article, entry, i })),
    )
    .sort((x, y) => y.entry.at.localeCompare(x.entry.at) || y.entry.version - x.entry.version || x.i - y.i)
    .map(({ article, entry }) => ({ article, entry }));
}

// ----- Questions a person sent to B3: theirs alone -----

/** The questions this person chose to send to B3, newest first. Nobody else can list them. */
export function gapsOf(s: State, p: Person): Gap[] {
  return s.gaps.filter((g) => g.owner === p.id).sort((a, b) => b.sentAt.localeCompare(a.sentAt));
}

/** One of this person's own questions, or nothing. Somebody else's id answers like a missing one. */
export function gapFor(s: State, p: Person, id: string | undefined): Gap | null {
  return s.gaps.find((g) => g.id === id && g.owner === p.id) ?? null;
}
