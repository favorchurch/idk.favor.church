// The prototype's whole "backend": one in-browser store, kept in localStorage so a star, a
// conversation or a stamp survives a reload. It calls no service.
//
// In the real application every read here is a server decision, and every personal record is
// stored against the signed-in person. `access.ts` holds the rules so the UI never lists what
// the viewer may not see, but hiding in the browser is not the boundary. See the handover.
import { useSyncExternalStore } from 'react';
import { SEED_CONTRIBUTIONS, SEED_ESCALATIONS, SEED_FLAGS } from '../data/articles';
import { ARTICLES } from '../data/catalog';
import { emptyPersonal, SEED_CONVERSATIONS, SEED_GAPS, seedPersonal } from '../data/conversations';
import { person, VISITOR } from '../data/people';
import { release } from '../services/attachments';
import { validateArticle, type Issue } from '../services/content';
import type {
  Article,
  Attachment,
  Block,
  Contribution,
  Conversation,
  Escalation,
  Flag,
  Gap,
  GapTriage,
  Person,
  Personal,
  Revision,
  Signal,
  Source,
} from '../data/types';

const params = () => (typeof location === 'undefined' ? new URLSearchParams() : new URLSearchParams(location.search));

/**
 * `?as=` and `?frame=` give a window its own saved state, so the design stage can show a desktop,
 * a phone and a Rock-embedded window side by side without one overwriting another.
 */
const KEY = ['idk-prototype-v4', params().get('as'), params().get('frame')].filter(Boolean).join(':');

export interface State {
  viewerId: string;
  articles: Record<string, Article>;
  flags: Flag[];
  contributions: Contribution[];
  escalations: Escalation[];
  conversations: Conversation[];
  /** Questions people chose to send to B3. Each belongs to the person who sent it. */
  gaps: Gap[];
  basecampConnected: boolean;
  /** One record per person. A person only ever reads their own. */
  personal: Record<string, Personal>;
  b3: { minimized: boolean; paused: boolean; hatched: boolean };
  sidebar: boolean;
  /** Prototype only: what B3's check does with the next contribution a writer sends. */
  nextCheck: 'publish' | 'return' | 'escalate';
  /** Prototype only: what B3 decides the next question it is sent is. */
  nextGap: GapTriage | 'founder';
}

function seed(): State {
  return {
    viewerId: params().get('as') ?? 'staff',
    articles: Object.fromEntries(ARTICLES.map((a) => [a.slug, structuredClone(a)])),
    flags: structuredClone(SEED_FLAGS),
    contributions: structuredClone(SEED_CONTRIBUTIONS),
    escalations: structuredClone(SEED_ESCALATIONS),
    conversations: structuredClone(SEED_CONVERSATIONS),
    gaps: structuredClone(SEED_GAPS),
    basecampConnected: true,
    personal: seedPersonal(),
    // `?settled=1` starts with B3 already hatched, so a capture of something else is not a capture of the hatch.
    b3: { minimized: false, paused: false, hatched: params().has('settled') },
    sidebar: true,
    nextCheck: 'publish',
    nextGap: 'knowledge',
  };
}

/**
 * What a saved conversation looks like after a reload. A turn in progress is over, its reply is
 * marked stopped so it can be tried again, an upload that had not finished is gone, and a
 * submission that was in flight goes back to "ready for review": its timer is gone, nothing was
 * filed, and the requester has to confirm again.
 */
export function restore(conversations: Conversation[]): Conversation[] {
  return conversations
    .filter((c) => c.owner)
    .map((c) => ({
      ...c,
      busy: false,
      messages: c.messages.map((m) => {
        const attachments = m.attachments?.map(({ preview: _preview, ...a }) => expire(a));
        return m.streaming || m.steps?.some((s) => s.status === 'running')
          ? {
              ...m,
              attachments,
              streaming: false,
              failed: true,
              text: m.text || 'The reply stopped before it finished.',
              steps: m.steps?.map((s) => (s.status === 'running' ? { ...s, status: 'failed' as const } : s)),
            }
          : { ...m, attachments };
      }),
      artifact:
        c.artifact?.state === 'submitting' ? { ...c.artifact, state: 'ready_for_review' as const } : c.artifact,
    }))
    .map(dropExpired);
}

/**
 * Applies the 30 days to conversations that are already open. Restoring a saved conversation is
 * not the only time a file can pass its date: a tab left open overnight passes it too. The same
 * list comes back when nothing has expired, so asking often costs nothing.
 */
export function sweepFiles(conversations: Conversation[]): Conversation[] {
  let any = false;
  const next = conversations.map((c) => {
    if (!c.messages.some((m) => m.attachments?.some((a) => expire(a) !== a))) return c;
    any = true;
    return dropExpired({
      ...c,
      messages: c.messages.map((m) =>
        m.attachments ? { ...m, attachments: m.attachments.map((a) => (expire(a) === a ? a : { ...expire(a), preview: undefined })) } : m,
      ),
    });
  });
  return any ? next : conversations;
}

/** What a draft says after a file came off it, until the requester changes or files it. */
export const FILE_GONE = 'A file on this request passed its 30 days, so idk deleted it and took it off. Read the request again before you file it.';

/** How long a file is kept. A founder decision: 30 days, then it is really deleted. */
export const FILE_DAYS = 30;

/** A file past its date is gone. Its name stays, so the conversation still makes sense. */
function expire<T extends Pick<Attachment, 'status' | 'keptUntil'>>(a: T): T {
  return a.status === 'ready' && a.keptUntil && a.keptUntil < today() ? { ...a, status: 'expired' as const } : a;
}

/**
 * A request that is not filed yet cannot carry a file that no longer exists. The file comes off
 * the draft, which is a change, so a confirmation that was waiting is void. A filed request is
 * left alone: its copy is in Basecamp.
 */
function dropExpired(c: Conversation): Conversation {
  const gone = new Set(c.messages.flatMap((m) => m.attachments ?? []).filter((a) => a.status === 'expired').map((a) => a.id));
  const art = c.artifact;
  if (!art || !gone.size) return c;
  // Filed, or on its way: the request was confirmed with the file while it existed.
  if (art.state === 'submitted' || art.state === 'submitting') {
    return { ...c, artifact: { ...art, attachments: art.attachments.map((a) => (gone.has(a.id) ? { ...a, expired: true } : a)) } };
  }
  if (!art.attachments.some((a) => gone.has(a.id))) return c;
  return {
    ...c,
    artifact: {
      ...art,
      revision: art.revision + 1,
      attachments: art.attachments.filter((a) => !gone.has(a.id)),
      problem: art.problem ?? { message: FILE_GONE, action: 'none' },
    },
  };
}

/**
 * The short answer idk gives from an article, taken from what was published: the first paragraph
 * that states a fact in bold, else the first paragraph, else the summary. A corrected article can
 * never keep answering with its old text.
 */
export function answerFrom(summary: string, blocks: Block[]): string {
  // An article that states its short answer is answered with exactly that.
  const stated = blocks.find((b) => b.t === 'answer');
  if (stated && stated.t === 'answer') return stated.text.replace(/\*\*/g, '');
  const paragraphs = blocks.filter((b) => b.t === 'p' || b.t === 'lead').map((b) => (b as { text: string }).text);
  const pick = paragraphs.find((t) => t.includes('**')) ?? paragraphs[0] ?? summary;
  return pick.replace(/\*\*/g, '');
}

const wordsOf = (text: string) => [...new Set(text.toLowerCase().split(/\W+/).filter((w) => w.length > 2))];

function load(): State {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as State;
      saved.conversations = restore(saved.conversations);
      // A check that was running when the page closed is over. Nothing is left "checking".
      for (const a of Object.values(saved.articles)) if (a.watch?.state === 'checking') a.watch = null;
      saved.contributions = saved.contributions.map((c) => (c.status === 'checking' ? { ...c, status: 'draft' } : c));
      const fresh = seed();
      // A saved record from before a field existed gets that field's default.
      const personal = Object.fromEntries(Object.entries(saved.personal ?? {}).map(([id, p]) => [id, { ...emptyPersonal(), ...p }]));
      return { ...fresh, ...saved, personal };
    }
  } catch {
    // Private mode or a corrupt record: start clean.
  }
  return seed();
}

let state = load();
const listeners = new Set<() => void>();

const previewsOf = (s: State) =>
  s.conversations.flatMap((c) => c.messages.flatMap((m) => (m.attachments ?? []).filter((a) => a.preview?.startsWith('blob:'))));

/**
 * A picture's preview keeps its file alive in the tab. When a change takes a preview out of the
 * conversations (a deleted conversation, an expired file, a reset), it is let go here, in the
 * one place every change passes through.
 */
function letGo(before: State, after: State) {
  if (before.conversations === after.conversations) return;
  const kept = new Set(previewsOf(after).map((a) => a.preview));
  previewsOf(before)
    .filter((a) => !kept.has(a.preview))
    .forEach(release);
}

function commit(next: State) {
  letGo(state, next);
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(state, (k, v) => (k === 'preview' ? undefined : (v as unknown))));
  } catch {
    // Storage is a convenience here, never a requirement.
  }
  listeners.forEach((l) => l());
}

export const getState = () => state;
export const update = (fn: (s: State) => State) => commit(fn(state));

export function useStore<T>(select: (s: State) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => select(state),
  );
}

export const viewerOf = (s: State): Person => person(s.viewerId);
export const useViewer = () => person(useStore((s) => s.viewerId));

/** One person's own corner. Always asked for by id, never listed. */
export const personalOf = (s: State, id: string): Personal => s.personal[id] ?? EMPTY;
const EMPTY = emptyPersonal();
export const usePersonal = () => useStore((s) => personalOf(s, s.viewerId));

/** Today's date where the person is, not in UTC: after midnight in Manila it is already tomorrow. */
export const today = () => localDate(Date.now());
export function localDate(ms: number): string {
  const d = new Date(ms);
  return new Date(ms - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
const uid = (p: string) => `${p}-${Math.random().toString(36).slice(2, 8)}`;

function mine(s: State, who: string, fn: (p: Personal) => Personal): State {
  return { ...s, personal: { ...s.personal, [who]: fn(personalOf(s, who)) } };
}

function patchArticle(s: State, slug: string, fn: (a: Article) => Article): State {
  const article = s.articles[slug];
  return article ? { ...s, articles: { ...s.articles, [slug]: fn(article) } } : s;
}

interface Draft {
  title: string;
  summary: string;
  blocks: Block[];
  sources: Source[];
  note: string;
}

/** What stops this text being published, if anything. Every path to readers asks this first. */
export const publishProblems = (text: Pick<Draft, 'blocks' | 'sources'>): Issue[] => validateArticle(text.blocks, { sources: text.sources });

const sayProblems = (issues: Issue[]) => {
  const first = issues[0]!;
  const where = first.index < 0 ? 'The article' : `Block ${first.index + 1}`;
  const more = issues.length > 1 ? ` ${issues.length - 1} more to fix after that.` : '';
  return `Not published. ${where} ${first.problem}.${more}`;
};

/**
 * Puts new text in front of readers as the next version. The caller says who wrote and who
 * published it. Text that fails the article check is never published: the state comes back
 * untouched, whoever is asking.
 */
function publishVersion(
  s: State,
  slug: string,
  text: Pick<Draft, 'title' | 'summary' | 'blocks' | 'sources'>,
  by: { writtenBy: string; publishedBy: string; action: 'updated' | 'corrected' | 'published' | 'decided'; note: string },
  fresh?: Pick<Article, 'topic' | 'visibility'>,
  action?: Revision['action'],
): State {
  const previous = s.articles[slug];
  if (!previous && !fresh) return s;
  if (publishProblems(text).length) return s;
  const version = (previous?.version ?? 0) + 1;
  const article: Article = {
    ...(previous ?? {
      slug,
      topic: fresh!.topic,
      kind: 'guide' as const,
      visibility: fresh!.visibility,
      related: ['basecamp-101'],
      keywords: [],
      history: [],
      stamp: null,
    }),
    title: text.title,
    summary: text.summary,
    blocks: text.blocks,
    // What idk says, and what search matches, follow the published text.
    answer: answerFrom(text.summary, text.blocks),
    keywords: [...new Set([...(previous?.keywords ?? []), ...wordsOf(`${text.title} ${text.summary}`)])],
    sources: text.sources.map((src) => ({ ...src, checked: today() })),
    writtenBy: by.writtenBy,
    publishedBy: by.publishedBy,
    version,
    updatedAt: today(),
    check: { at: today(), result: 'match' },
    watch: null,
    // A stamp stays where it was given. It now names an earlier version, and the article says so.
    stamp: previous?.stamp ?? null,
    // The text this version replaces, so it can be put back.
    previous: previous
      ? { version: previous.version, title: previous.title, summary: previous.summary, blocks: previous.blocks, sources: previous.sources }
      : undefined,
    history: [
      ...(previous?.history ?? []),
      { version, at: today(), by: by.publishedBy, action: action ?? by.action, note: by.note },
    ],
  };
  return {
    ...s,
    articles: { ...s.articles, [slug]: article },
    flags: s.flags.map((f) => (f.slug === slug ? { ...f, status: 'resolved' } : f)),
  };
}

export const actions = {
  signIn(id: string) {
    update((s) => ({ ...s, viewerId: id }));
  },
  signOut() {
    update((s) => ({ ...s, viewerId: VISITOR.id }));
  },
  reset() {
    commit({ ...seed(), viewerId: state.viewerId });
  },
  /** Applies the 30 days now. True when a file expired. Asked on a timer, on return to the tab, and before filing. */
  sweepFiles(): boolean {
    if (sweepFiles(state.conversations) === state.conversations) return false;
    update((s) => ({ ...s, conversations: sweepFiles(s.conversations) }));
    return true;
  },
  setB3(patch: Partial<State['b3']>) {
    update((s) => ({ ...s, b3: { ...s.b3, ...patch } }));
  },
  setSidebar(open: boolean) {
    update((s) => ({ ...s, sidebar: open }));
  },
  setBasecamp(connected: boolean) {
    update((s) => ({ ...s, basecampConnected: connected }));
  },
  setNextCheck(nextCheck: State['nextCheck']) {
    update((s) => ({ ...s, nextCheck }));
  },
  setNextGap(nextGap: State['nextGap']) {
    update((s) => ({ ...s, nextGap }));
  },

  // ----- A person's own corner -----

  toggleStar(who: string, slug: string) {
    update((s) =>
      mine(s, who, (p) => ({
        ...p,
        stars: p.stars.includes(slug) ? p.stars.filter((x) => x !== slug) : [slug, ...p.stars],
      })),
    );
  },
  /**
   * "This is useful" or "not useful", on the version the person is reading. Their own answer, which
   * they can change or take back. B3 gets the count, not the name.
   */
  rateArticle(who: string, slug: string, value: 'useful' | 'not' | null) {
    update((s) => {
      const article = s.articles[slug];
      if (!article) return s;
      return mine(s, who, (p) => {
        const { [slug]: _old, ...rest } = p.useful;
        return { ...p, useful: value ? { ...rest, [slug]: { value, version: article.version, at: today() } } : rest };
      });
    });
  },
  /** Where the reader is. Not recorded at all while they have history paused. */
  recordReading(who: string, slug: string, progress: number, section: string | null, shown?: number) {
    update((s) => {
      const article = s.articles[slug];
      if (!article || personalOf(s, who).historyPaused) return s;
      return mine(s, who, (p) => ({
        ...p,
        reading: {
          ...p.reading,
          [slug]: {
            at: today(),
            // Finishing an article is remembered. Scrolling back up does not un-finish it.
            progress: Math.max(progress, p.reading[slug]?.version === (shown ?? article.version) ? (p.reading[slug]?.progress ?? 0) : 0),
            section,
            // The version that was on the page, which is not always the newest one.
            version: shown ?? article.version,
          },
        },
      }));
    });
  },
  forgetReading(who: string, slug: string) {
    update((s) =>
      mine(s, who, (p) => {
        const { [slug]: _gone, ...reading } = p.reading;
        return { ...p, reading };
      }),
    );
  },
  clearReading(who: string) {
    update((s) => mine(s, who, (p) => ({ ...p, reading: {} })));
  },
  setHistoryPaused(who: string, historyPaused: boolean) {
    update((s) => mine(s, who, (p) => ({ ...p, historyPaused })));
  },
  dismissSuggestion(who: string, slug: string) {
    update((s) => mine(s, who, (p) => ({ ...p, dismissed: [...new Set([...p.dismissed, slug])] })));
  },
  restoreSuggestions(who: string) {
    update((s) => mine(s, who, (p) => ({ ...p, dismissed: [] })));
  },
  setSignalKind(who: string, kind: Signal['kind'], on: boolean) {
    update((s) =>
      mine(s, who, (p) => ({
        ...p,
        signalsOff: on ? p.signalsOff.filter((k) => k !== kind) : [...new Set([...p.signalsOff, kind])],
      })),
    );
  },
  setSuggestions(who: string, suggestions: boolean) {
    update((s) => mine(s, who, (p) => ({ ...p, suggestions })));
  },
  setQuickLinks(who: string, quickLinks: string[] | null) {
    update((s) => mine(s, who, (p) => ({ ...p, quickLinks })));
  },
  setCampus(who: string, campus: string | null) {
    update((s) => mine(s, who, (p) => ({ ...p, campus })));
  },
  /** Whether idk may use what this person does in Rock. Off until they turn it on. */
  setRockUsage(who: string, rockUsage: boolean) {
    update((s) => mine(s, who, (p) => ({ ...p, rockUsage })));
  },
  /** A tick on a checklist inside an article. Kept for this person only. */
  tick(who: string, list: string, index: number) {
    update((s) =>
      mine(s, who, (p) => {
        const had = p.ticks[list] ?? [];
        return { ...p, ticks: { ...p.ticks, [list]: had.includes(index) ? had.filter((i) => i !== index) : [...had, index] } };
      }),
    );
  },

  // ----- Questions a person chose to send to B3 -----

  /** Only ever called after the person read exactly what would go, and confirmed. */
  sendGap(gap: Gap) {
    update((s) => (s.gaps.some((g) => g.id === gap.id) ? s : { ...s, gaps: [gap, ...s.gaps] }));
  },
  patchGap(id: string, patch: Partial<Gap>) {
    update((s) => ({ ...s, gaps: s.gaps.map((g) => (g.id === id ? { ...g, ...patch, updatedAt: new Date().toISOString() } : g)) }));
  },
  /** Taking a question back. B3 stops, and what was shared is deleted from its side. */
  withdrawGap(who: string, id: string) {
    update((s) => ({
      ...s,
      gaps: s.gaps.map((g) =>
        g.id === id && g.owner === who && g.status !== 'answered' && g.status !== 'closed'
          ? { ...g, status: 'withdrawn', question: '', summary: '', files: [], messages: 0, updatedAt: new Date().toISOString() }
          : g,
      ),
    }));
  },
  /** Prototype only: 31 days pass, so every file this person attached is past its date. */
  expireFiles(who: string) {
    update((s) => ({
      ...s,
      conversations: s.conversations.map((c) =>
        c.owner !== who
          ? c
          : dropExpired({
              ...c,
              messages: c.messages.map((m) => ({
                ...m,
                attachments: m.attachments?.map((a) =>
                  a.status === 'ready' ? { ...a, status: 'expired' as const, preview: undefined, keptUntil: a.keptUntil ?? today() } : a,
                ),
              })),
            }),
      ),
    }));
  },

  // ----- Conversations: each belongs to one person -----

  putConversation(conv: Conversation) {
    update((s) => {
      const exists = s.conversations.some((c) => c.id === conv.id);
      return {
        ...s,
        conversations: exists ? s.conversations.map((c) => (c.id === conv.id ? conv : c)) : [conv, ...s.conversations],
      };
    });
  },
  patchConversation(id: string, fn: (c: Conversation) => Conversation) {
    update((s) => ({ ...s, conversations: s.conversations.map((c) => (c.id === id ? fn(c) : c)) }));
  },
  renameConversation(who: string, id: string, title: string) {
    update((s) => ({
      ...s,
      conversations: s.conversations.map((c) => (c.id === id && c.owner === who && title.trim() ? { ...c, title: title.trim() } : c)),
    }));
  },
  /** Deleting takes the messages, the draft and the attachments with it. A filed request stays in Basecamp. */
  deleteConversation(who: string, id: string) {
    update((s) => ({ ...s, conversations: s.conversations.filter((c) => !(c.id === id && c.owner === who)) }));
  },
  deleteAllConversations(who: string) {
    update((s) => ({ ...s, conversations: s.conversations.filter((c) => c.owner !== who) }));
  },

  // ----- Shared knowledge -----

  /** A reader's note goes to B3. Other readers see only that the article is being checked. */
  flag(slug: string, by: string, note: string) {
    update((s) => {
      const article = s.articles[slug];
      if (!article) return s;
      return {
        ...patchArticle(s, slug, (a) => ({
          ...a,
          history: [...a.history, { version: a.version, at: today(), by, action: 'flagged', note }],
        })),
        flags: [...s.flags, { id: uid('flag'), slug, by, at: today(), note, status: 'open' }],
      };
    });
  },
  setWatch(slug: string, watch: Article['watch']) {
    update((s) => patchArticle(s, slug, (a) => ({ ...a, watch })));
  },
  /** An automatic check that found nothing to change. */
  recordCheck(slug: string, note: string) {
    update((s) => ({
      ...patchArticle(s, slug, (a) => ({
        ...a,
        watch: null,
        check: { at: today(), result: 'match' },
        sources: a.sources.map((src) => ({ ...src, checked: today() })),
        history: [...a.history, { version: a.version, at: today(), by: 'b3', action: 'checked', note }],
      })),
      flags: s.flags.map((f) => (f.slug === slug ? { ...f, status: 'resolved' } : f)),
    }));
  },
  /**
   * B3 publishes an update on its own. Only called for a change its sources settle. `from` is the
   * version B3 read when it started. If the article has moved on since, B3's text was written
   * against something readers no longer see, so nothing is published and the caller starts again.
   */
  autoUpdate(slug: string, blocks: Block[], note: string, from?: number): boolean {
    const a = state.articles[slug];
    if (!a || (from !== undefined && a.version !== from)) return false;
    if (publishProblems({ blocks, sources: a.sources }).length) return false;
    update((s) =>
      publishVersion(s, slug, { title: a.title, summary: a.summary, blocks, sources: a.sources }, {
        writtenBy: 'b3',
        publishedBy: 'b3',
        action: 'updated',
        note,
      }),
    );
    return true;
  },
  /**
   * B3 takes its own update back. The earlier text is published again as a NEW version, so the
   * history keeps the mistake and the fix: nothing is erased. A stamp stays with the version it
   * was given to.
   */
  rollBack(slug: string, note: string): boolean {
    const a = state.articles[slug];
    if (!a?.previous) return false;
    const back = a.previous;
    if (publishProblems(back).length) return false;
    update((s) =>
      publishVersion(
        s,
        slug,
        back,
        { writtenBy: 'b3', publishedBy: 'b3', action: 'updated', note: `${note} Put back the text of version ${back.version}.` },
        undefined,
        'rolled-back',
      ),
    );
    return true;
  },
  escalate(e: Omit<Escalation, 'id' | 'raisedAt' | 'status'>) {
    update((s) => ({
      ...patchArticle(s, e.slug, (a) => ({
        ...a,
        check: { at: today(), result: 'changed' },
        watch: { state: 'escalated', reason: e.why },
        history: [...a.history, { version: a.version, at: today(), by: 'b3', action: 'escalated', note: e.why }],
      })),
      escalations: [{ ...e, id: uid('esc'), raisedAt: today(), status: 'open' }, ...s.escalations],
    }));
  },
  /**
   * A section's owner decides something B3 would not. Publishing here is a person's act, and it
   * is recorded as theirs. A stamp is a separate choice: deciding is not endorsing.
   */
  decide(id: string, by: string, choice: 'publish' | 'keep', note: string, stamp: boolean, seen?: number) {
    update((s) => {
      const e = s.escalations.find((x) => x.id === id);
      if (!e || e.status !== 'open') return s;
      let next: State = s;
      if (choice === 'publish' && e.proposal) {
        // `seen` is the version the owner had in front of them. A proposal never replaces a
        // version its decider has not seen: not one published while the proposal waited, and not
        // one published while the owner was reading. Nothing is decided, and they look again.
        const current = s.articles[e.slug];
        const stale = e.proposal.from !== undefined && current?.version !== e.proposal.from;
        if (current && (seen === undefined ? stale : seen !== current.version)) return s;
        next = publishVersion(
          s,
          e.slug,
          e.proposal,
          { writtenBy: e.proposal.writtenBy, publishedBy: by, action: 'decided', note: note || 'Decided by the section owner.' },
          { topic: e.topic, visibility: e.visibility },
        );
        // Nothing was published, so nothing was decided. It stays open for the owner.
        if (next === s) return s;
      } else {
        next = {
          ...patchArticle(s, e.slug, (a) => ({
            ...a,
            watch: null,
            check: { at: today(), result: 'match' },
            history: [
              ...a.history,
              { version: a.version, at: today(), by, action: 'decided', note: note || 'Kept this version.' },
            ],
          })),
          flags: s.flags.map((f) => (f.slug === e.slug ? { ...f, status: 'resolved' } : f)),
        };
      }
      const article = next.articles[e.slug];
      if (stamp && article) {
        next = patchArticle(next, e.slug, (a) => ({
          ...a,
          stamp: { by, at: today(), version: a.version },
          history: [...a.history, { version: a.version, at: today(), by, action: 'stamped', note: 'Read against its sources.' }],
        }));
      }
      return {
        ...next,
        escalations: next.escalations.map((x) =>
          x.id === id ? { ...x, status: 'decided', decision: { by, at: today(), choice, note } } : x,
        ),
        contributions: next.contributions.map((c) =>
          c.id === e.contributionId
            ? {
                ...c,
                status: choice === 'publish' ? 'published' : 'returned',
                outcome:
                  choice === 'publish'
                    ? `${person(by).name} decided to publish it.`
                    : `${person(by).name} kept the current version.${note ? ` “${note}”` : ''}`,
              }
            : c,
        ),
      };
    });
  },
  /** A person puts their name on the version in front of them. The caller has checked they own the section. */
  stamp(slug: string, by: string) {
    update((s) =>
      patchArticle(s, slug, (a) => ({
        ...a,
        stamp: { by, at: today(), version: a.version },
        history: [...a.history, { version: a.version, at: today(), by, action: 'stamped', note: 'Read against its sources.' }],
      })),
    );
  },
  withdrawStamp(slug: string, by: string) {
    update((s) =>
      patchArticle(s, slug, (a) =>
        a.stamp?.by === by
          ? {
              ...a,
              stamp: null,
              history: [...a.history, { version: a.version, at: today(), by, action: 'stamp-withdrawn', note: 'Stamp withdrawn.' }],
            }
          : a,
      ),
    );
  },

  // ----- A writer's own work -----

  /**
   * `from` is the version the writer had open. A correction is a whole article, so publishing one
   * written against an older version would undo whatever was published in between.
   */
  saveContribution(by: string, slug: string, draft: Draft, id?: string, from?: number): string {
    const article = state.articles[slug];
    const cid = id ?? uid('contrib');
    update((s) => {
      const base: Contribution = {
        id: cid,
        slug,
        by,
        at: today(),
        status: 'draft',
        topic: article?.topic ?? 'requests',
        visibility: article?.visibility ?? 'staff',
        isNew: !article,
        from: from ?? article?.version,
        ...draft,
      };
      const exists = s.contributions.some((c) => c.id === cid && c.by === by);
      return {
        ...s,
        contributions: exists
          ? s.contributions.map((c) => (c.id === cid && c.by === by ? { ...c, ...draft, from: from ?? c.from, at: today(), status: 'draft', outcome: undefined } : c))
          : [base, ...s.contributions],
      };
    });
    return cid;
  },
  patchContribution(id: string, patch: Partial<Contribution>) {
    update((s) => ({ ...s, contributions: s.contributions.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
  },
  deleteContribution(by: string, id: string) {
    update((s) => ({ ...s, contributions: s.contributions.filter((c) => !(c.id === id && c.by === by && c.status === 'draft')) }));
  },
  /**
   * B3's check passed and the section allows it, so the correction is published without a
   * person. True only when a new version reached readers.
   */
  publishContribution(id: string): boolean {
    let published = false;
    update((s) => {
      const c = s.contributions.find((x) => x.id === id);
      if (!c) return s;
      const current = s.articles[c.slug];
      if (current && c.from !== undefined && current.version !== c.from) {
        // Somebody published in between. This goes back to its writer instead of erasing that.
        const outcome = `Not published. The article moved on to version ${current.version} while this was being written, and publishing this would undo that change. Read the new version, bring your correction across, and send it again.`;
        return { ...s, contributions: s.contributions.map((x) => (x.id === id ? { ...x, status: 'returned', outcome } : x)) };
      }
      const next = publishVersion(
        s,
        c.slug,
        c,
        { writtenBy: c.by, publishedBy: 'b3', action: 'corrected', note: c.note || 'A correction, checked against its sources.' },
        { topic: c.topic, visibility: c.visibility },
      );
      if (next === s) {
        // It goes back to its writer with what to fix, and readers see nothing new.
        const issues = publishProblems(c);
        if (!issues.length) return s;
        return { ...s, contributions: s.contributions.map((x) => (x.id === id ? { ...x, status: 'returned', outcome: sayProblems(issues) } : x)) };
      }
      const count = c.sources.length;
      published = true;
      return {
        ...next,
        contributions: next.contributions.map((x) =>
          x.id === id
            ? {
                ...x,
                status: 'published',
                outcome: `B3 checked it against ${count} ${count === 1 ? 'source' : 'sources'} and published it. No person has stamped it.`,
              }
            : x,
        ),
      };
    });
    return published;
  },
};

export { uid };
