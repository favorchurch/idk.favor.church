// What this page holds, and the one way it changes. In the prototype this was the whole "backend".
// Here it is a cache of what the service returned to this person, in the same shape, so every
// page and component reads it as it did. Every change a person makes goes to the service; the
// cache follows the service's answer, and goes back when the service says no.
//
// Nothing personal is written to local storage. Only two presentation choices are kept per browser
// (B3's motion and minimizing, and the sidebar), as b3-integration.md section 10 item 2 describes.
import { useSyncExternalStore } from 'react';
import * as api from '../api/client';
import { ApiError } from '../api/http';
import type { ArticleResponse, ArticleSummary, Capability, ChangeEntry, ConversationItem, MyKnowledgeResponse, Preferences, StewardEscalation } from '../api/types';
import { forgetPeople, person, remember, VISITOR } from '../data/people';
import { topicName } from '../data/taxonomy';
import type { Article, Artifact, Attachment, Block, Contribution, Conversation, DeviceKey, Escalation, Flag, Gap, Person, Personal, PrivacySettings, Signal, Source } from '../data/types';
import { release } from '../services/attachments';
import * as device from '../services/device';

/** `no-access`: signed in, but Rock does not hold the person as active, so idk has nothing for them. */
export type Phase = 'booting' | 'signed-out' | 'ready' | 'unavailable' | 'no-access';

/** An article as cached: the contract's shape, with the first-published date the service adds. */
export type Cached = Article & { firstPublishedAt?: string; replacedBy?: string };

export interface State {
  phase: Phase;
  viewerId: string;
  viewer: Person;
  /** What the service says this person may do, as it said it. `operate` opens the operator's view. */
  capabilities: Capability[];
  viewRoles?: Partial<Record<'signed-in' | 'leaders' | 'staff' | 'admins', readonly string[]>> | undefined;
  basecampAvailable?: boolean | undefined;
  basecampFiling?: boolean | undefined;
  favorSkillsUrl?: string | undefined;
  connectAi?: boolean | undefined;
  /** By slug. A summary until the article is opened, then the full article. */
  articles: Record<string, Cached>;
  /** Slugs whose full text is loaded. */
  full: Record<string, boolean>;
  /** Slugs the service answered "not found" for. Missing and restricted look the same. */
  missing: Record<string, boolean>;
  /** Opaque article id to slug. */
  slugOf: Record<string, string>;
  /** An old slug the service answered with an article's current one: old slug to current slug. */
  aliasOf: Record<string, string>;
  changes: ChangeEntry[];
  /** Where the record of changes goes on: older entries come before this. Null once it has all of them. */
  changesBefore: string | null;
  flags: Flag[];
  contributions: Contribution[];
  escalations: StewardEscalation[];
  conversations: Conversation[];
  /** Conversations whose messages are loaded. */
  loaded: Record<string, boolean>;
  /** File counts per conversation, from the list, for "what idk knows about you". */
  files: Record<string, { kept: number; expired: number }>;
  /** The state of each conversation's request, from the list, until the conversation is read. */
  requestStates: Record<string, Artifact['state']>;
  /** The person's passkeys for device protection, and who at Favor opened what. Null until read. */
  privacy: PrivacySettings | null;
  /**
   * The privacy read failed for a reason other than "not offered here". Whether new conversations
   * must be device-protected is then unknown, and none is started until a read succeeds.
   */
  privacyUnknown: boolean;
  /** Device-protected conversations this tab cannot open: no unlocked passkey for them here. */
  locked: Record<string, boolean>;
  /** Device-protected conversations whose latest words this tab could not hand back sealed yet. */
  unsealed: Record<string, boolean>;
  gaps: Gap[];
  basecampConnected: boolean;
  basecampReconnect: boolean;
  /** Set when connecting Basecamp is not offered here, in the service's words. */
  basecampUnavailable: string | null;
  /** One record, the viewer's own. Keyed by id so the prototype's readers keep working. */
  personal: Record<string, Personal>;
  signals: Signal[];
  b3: { minimized: boolean; paused: boolean; hatched: boolean };
  sidebar: boolean;
  /** Bumped when the tree or paths change, so pages that read them render again. */
  treeAt: number;
}

const UI_KEY = 'idk-web-ui-v1';

function loadUi(): Pick<State, 'b3' | 'sidebar'> {
  const fallback = { b3: { minimized: false, paused: false, hatched: false }, sidebar: true };
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(UI_KEY);
    if (!raw) return fallback;
    const saved = JSON.parse(raw) as Partial<Pick<State, 'b3' | 'sidebar'>>;
    return {
      b3: {
        minimized: saved.b3?.minimized === true,
        paused: saved.b3?.paused === true,
        hatched: saved.b3?.hatched === true,
      },
      sidebar: saved.sidebar !== false,
    };
  } catch {
    return fallback;
  }
}

export const emptyPersonal = (): Personal => ({
  stars: [],
  useful: {},
  reading: {},
  historyPaused: false,
  dismissed: [],
  signalsOff: [],
  campus: null,
  rockUsage: false,
  ticks: {},
  suggestions: true,
  quickLinks: null,
});

function blank(phase: Phase): State {
  return {
    phase,
    viewerId: VISITOR.id,
    viewer: VISITOR,
    capabilities: [],
    articles: {},
    full: {},
    missing: {},
    slugOf: {},
    aliasOf: {},
    changes: [],
    changesBefore: null,
    flags: [],
    contributions: [],
    escalations: [],
    conversations: [],
    loaded: {},
    files: {},
    requestStates: {},
    privacy: null,
    privacyUnknown: false,
    locked: {},
    unsealed: {},
    gaps: [],
    basecampConnected: false,
    basecampReconnect: false,
    basecampUnavailable: null,
    personal: {},
    signals: [],
    ...loadUi(),
    treeAt: 0,
  };
}

let state: State = blank('booting');
const listeners = new Set<() => void>();

const previewsOf = (s: State) =>
  s.conversations.flatMap((c) => c.messages.flatMap((m) => (m.attachments ?? []).filter((a) => a.preview?.startsWith('blob:'))));

/**
 * A picture's preview keeps its file alive in the tab. When a change takes a preview out of the
 * conversations (a deleted conversation, an expired file, signing out), it is let go here, in the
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
  const ui = state.b3 !== next.b3 || state.sidebar !== next.sidebar;
  state = next;
  if (ui) {
    try {
      localStorage.setItem(UI_KEY, JSON.stringify({ b3: state.b3, sidebar: state.sidebar }));
    } catch {
      // A convenience, never a requirement.
    }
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

export const viewerOf = (s: State): Person => s.viewer;
export const useViewer = () => useStore((s) => s.viewer);

/** One person's own corner. Only the viewer's is ever here. */
export const personalOf = (s: State, id: string): Personal => s.personal[id] ?? EMPTY;
const EMPTY = emptyPersonal();
export const usePersonal = () => useStore((s) => personalOf(s, s.viewerId));

/** Today's date where the person is, not in UTC: after midnight in Manila it is already tomorrow. */
export const today = () => localDate(Date.now());
export function localDate(ms: number): string {
  const d = new Date(ms);
  return new Date(ms - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
/**
 * An id this tab makes. Long enough everywhere: the service takes a filing key of 16 characters or
 * more, and a browser without randomUUID (older Safari) still gets 32 random characters.
 */
function randomPart(): string {
  const c = typeof crypto === 'undefined' ? undefined : crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  if (typeof c?.getRandomValues === 'function') {
    return [...c.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  return Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 10).padEnd(8, '0')).join('');
}
const uid = (p: string) => `${p}-${randomPart()}`;

/**
 * Counts sign-outs in this tab. A read that started before one must not write what it opened into
 * the signed-out page: it checks the count it started with before it does.
 */
let session = 0;
const whenSignedOut = new Set<() => void>();
/** Runs `fn` at every sign-out, to stop work still under way (a reply being streamed). */
export function onSignedOut(fn: () => void): void {
  whenSignedOut.add(fn);
}

/** Drops everything about the person. On sign-out, and on any 401. */
export function signedOut() {
  session += 1;
  for (const fn of whenSignedOut) fn();
  forgetPeople();
  forgetDeleted();
  device.forget();
  commit({ ...blank('signed-out'), b3: state.b3, sidebar: state.sidebar });
}

// ----- Files: 30 days, then gone, in an open tab as well as on the server -----

/** What a draft says after a file came off it, until the requester changes or files it. */
export const FILE_GONE = 'A file on this request passed its 30 days, so idk deleted it and took it off. Read the request again before you file it.';

/** How long a file is kept. A founder decision: 30 days, then it is really deleted. */
export const FILE_DAYS = 30;

/**
 * Whether a file's keep-until has passed. The service gives either a date (kept through that day,
 * where the person is) or an instant.
 */
export function pastKeep(keptUntil: string | undefined, now = Date.now()): boolean {
  if (!keptUntil) return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(keptUntil)) return keptUntil < localDate(now);
  const at = Date.parse(keptUntil);
  return Number.isFinite(at) && at <= now;
}

/** A file past its date is gone. Its name stays, so the conversation still makes sense. */
function expire<T extends Pick<Attachment, 'status' | 'keptUntil'>>(a: T, now: number): T {
  return a.status === 'ready' && pastKeep(a.keptUntil, now) ? { ...a, status: 'expired' as const } : a;
}

/**
 * A request that is not filed yet cannot carry a file that no longer exists. The file comes off
 * the draft as the page shows it, which voids a confirmation that was waiting. The service does the
 * same on its side, and checks again at the moment of filing whatever this page believes.
 */
function dropExpired(c: Conversation): Conversation {
  const gone = new Set(c.messages.flatMap((m) => m.attachments ?? []).filter((a) => a.status === 'expired').map((a) => a.id));
  const art = c.artifact;
  if (!art || !gone.size) return c;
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

/** Applies the 30 days to open conversations. The same list comes back when nothing expired. */
export function sweepFiles(conversations: Conversation[], now = Date.now()): Conversation[] {
  let any = false;
  const next = conversations.map((c) => {
    if (!c.messages.some((m) => m.attachments?.some((a) => expire(a, now) !== a))) return c;
    any = true;
    return dropExpired({
      ...c,
      messages: c.messages.map((m) =>
        m.attachments
          ? { ...m, attachments: m.attachments.map((a) => (expire(a, now) === a ? a : { ...expire(a, now), preview: undefined })) }
          : m,
      ),
    });
  });
  return any ? next : conversations;
}

// ----- Bringing in what the service returned -----

function toArticle(raw: ArticleSummary, had?: Cached): Cached {
  const sum = { ...raw, topic: topicName(raw.topic) };
  const base: Cached = had ?? {
    id: sum.id,
    aiAuthored: sum.aiAuthored,
    slug: sum.slug,
    title: sum.title,
    summary: sum.summary,
    topic: sum.topic,
    kind: sum.kind,
    visibility: sum.visibility,
    blocks: [],
    sources: [],
    writtenBy: sum.writtenBy,
    version: sum.version,
    publishedBy: sum.publishedBy,
    updatedAt: sum.updatedAt,
    check: sum.check,
    stamp: sum.stamp,
    watch: sum.watch,
    related: [],
    history: [],
    keywords: [],
    answer: '',
  };
  // A summary newer than the full text we hold makes the full text stale: it is read again on open.
  // What only the full article knows (who wrote it, its check, its stamp) is kept from it.
  return had ? { ...base, ...sum, writtenBy: had.writtenBy, publishedBy: had.publishedBy, check: had.check, stamp: had.stamp, watch: had.watch } : { ...base, ...sum };
}

function knownArticle(s: State, a: ArticleResponse): State {
  const { canonicalSlug, anchors: _anchors, people, ...rest } = a;
  remember(people);
  const slug = canonicalSlug || a.slug;
  const cached: Cached = { ...rest, slug, topic: topicName(rest.topic), firstPublishedAt: s.articles[slug]?.firstPublishedAt };
  return {
    ...s,
    articles: { ...s.articles, [slug]: cached },
    full: { ...s.full, [slug]: true },
    missing: { ...s.missing, [slug]: false },
    slugOf: { ...s.slugOf, [cached.id]: slug },
  };
}

export function setIndex(list: ArticleSummary[]) {
  update((s) => {
    const articles: Record<string, Cached> = {};
    const slugOf: Record<string, string> = {};
    const full: Record<string, boolean> = {};
    for (const sum of list) {
      const had = s.articles[sum.slug];
      // Keep full text only if it is still the version the index lists.
      const keep = had && s.full[sum.slug] && had.version === sum.version ? had : undefined;
      articles[sum.slug] = toArticle(sum, keep);
      if (keep) full[sum.slug] = true;
      slugOf[sum.id] = sum.slug;
    }
    // An address the service said was not there stays "not there" unless the index now lists it.
    const missing = Object.fromEntries(Object.entries(s.missing).filter(([slug, gone]) => gone && !articles[slug]));
    return { ...s, articles, slugOf, full, missing };
  });
}

const articleIdOf = (s: State, slug: string) => s.articles[slug]?.id ?? slug;

function personalFrom(s: State, mk: MyKnowledgeResponse, prefs: Preferences): Personal {
  const slug = (id: string) => s.slugOf[id] ?? id;
  const remap = <T,>(r: Record<string, T>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [slug(k), v]));
  return {
    stars: mk.stars.map(slug),
    useful: remap(mk.useful),
    reading: remap(mk.reading),
    ticks: remap(mk.ticks),
    historyPaused: prefs.historyPaused,
    dismissed: prefs.dismissed ?? [],
    signalsOff: prefs.signalsOff ?? [],
    campus: prefs.campus,
    rockUsage: prefs.rockUsage,
    suggestions: prefs.suggestions,
    quickLinks: prefs.quickLinks,
  };
}

export function setPersonal(mk: MyKnowledgeResponse, prefs: Preferences) {
  update((s) => ({
    ...s,
    personal: { [s.viewerId]: personalFrom(s, mk, prefs) },
    // Drafts live in this tab until sent, so they stay; the service's list follows them.
    contributions: [...s.contributions.filter((c) => c.status === 'draft'), ...mk.contributions],
    signals: mk.signals ?? [],
  }));
}

/** A conversation item from the list. Its messages stay as loaded, if they were. */
export function fromItem(item: ConversationItem, had?: Conversation): Conversation {
  const { files: _files, requestState: _state, ...rest } = item;
  // The list does not carry the request; what was read with the conversation stays until it is read again.
  return { ...rest, artifact: had?.artifact ?? rest.artifact ?? null, messages: had?.messages ?? [], busy: had?.busy ?? false };
}

/**
 * Conversations this tab deleted. A list or a conversation read that was already on its way when
 * the delete finished still carries one, and must not put it back on the page.
 */
const deleted = new Set<string>();

/** A fresh page or a new person: nothing read from here on is from before a delete in this tab. */
export function forgetDeleted() {
  deleted.clear();
}

export function setConversations(items: ConversationItem[]) {
  items = items.filter((i) => !deleted.has(i.id));
  update((s) => {
    const byId = new Map(s.conversations.map((c) => [c.id, c]));
    return {
      ...s,
      conversations: items.map((i) => {
        const had = byId.get(i.id);
        // A conversation with a turn in flight keeps what the turn wrote.
        return had?.busy ? had : fromItem(i, had);
      }),
      files: Object.fromEntries(items.filter((i) => i.files).map((i) => [i.id, i.files!])),
      requestStates: Object.fromEntries(items.flatMap((i) => (i.requestState ? [[i.id, i.requestState]] : []))),
    };
  });
}

// ----- Writes: to the service, then the cache follows -----

/**
 * Runs an optimistic change, and puts the cache back if the service refuses it. Resolves true when
 * the service took it, false when it was put back, so a caller that says "sent" can wait for it.
 */
/**
 * Which change last touched each field of the person's own state, and how many changes are still
 * on their way. A refused change can put a field back only if no later change touched it; a later
 * change was built on top of the refused one, so the safe answer then is to read the person's
 * records again once nothing is on its way.
 */
const lastTouch = new Map<keyof Personal, number>();
let touches = 0;
let pending = 0;
let reread = false;

/** Reads the person's own records again (writing sent, stars, history), unless a change is on its way. */
export function refreshPersonal(): Promise<void> {
  return rereadPersonal(state.viewerId);
}

async function rereadPersonal(viewer: string) {
  try {
    const [mk, prefs] = await Promise.all([api.myKnowledge(viewer), api.preferences()]);
    if (state.viewerId === viewer && pending === 0) setPersonal(mk, prefs);
  } catch {
    // The page keeps what it shows. The next visit reads the records fresh.
  }
}

/** How many times "delete all" asks the service for more: 200 a time, far past anyone's count. */
const DELETE_ALL_ROUNDS = 50;

/** The helpfulness answer still on its way for each article, so the next one waits for it. */
const rating = new Map<string, Promise<unknown>>();

/**
 * Changes of one kind sent one after the other: two quick taps reach the service in the order they
 * were made, so it keeps the last, as the screen does, not whichever arrived last.
 */
const queues = new Map<string, Promise<unknown>>();
async function inOrder<T>(key: string, send: () => Promise<T>): Promise<T> {
  const turn = (queues.get(key) ?? Promise.resolve()).catch(() => {}).then(send);
  queues.set(key, turn);
  try {
    return await turn;
  } finally {
    if (queues.get(key) === turn) queues.delete(key);
  }
}

async function optimistic(apply: (s: State) => State, call: () => Promise<unknown>): Promise<boolean> {
  const viewer = state.viewerId;
  const before = personalOf(state, viewer);
  update(apply);
  const after = personalOf(state, viewer);
  // The fields of the person's state this change touched, and nothing else.
  const touched = (Object.keys(after) as (keyof Personal)[]).filter((key) => after[key] !== before[key]);
  const mark = ++touches;
  for (const key of touched) lastTouch.set(key, mark);
  pending += 1;
  try {
    await call();
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.signedOut) return false;
    // Only the parts this change touched go back, and only where nothing changed them since.
    const mine = touched.filter((key) => lastTouch.get(key) === mark);
    if (mine.length < touched.length) reread = true;
    update((s) => {
      if (s.viewerId !== viewer) return s;
      const now = personalOf(s, viewer);
      const restored = { ...now };
      for (const key of mine) (restored as Record<string, unknown>)[key] = before[key];
      return { ...s, personal: { ...s.personal, [viewer]: restored } };
    });
    console.warn('idk: the service did not take that change', error);
    return false;
  } finally {
    pending -= 1;
    if (pending === 0 && reread) {
      reread = false;
      void rereadPersonal(viewer);
    }
  }
}

function mine(s: State, fn: (p: Personal) => Personal): State {
  return { ...s, personal: { ...s.personal, [s.viewerId]: fn(personalOf(s, s.viewerId)) } };
}

async function prefs(patch: Partial<Preferences>, apply: (p: Personal) => Personal) {
  await optimistic((s) => mine(s, apply), () => inOrder('preferences', () => api.patchPreferences(patch)));
}

interface Draft {
  title: string;
  summary: string;
  blocks: Block[];
  sources: Source[];
  note: string;
}

/** The published revision each draft was written against, for this tab. The service refuses a stale one. */
const draftBase = new Map<string, string>();

/** Throttle for reading positions: one write per article per few seconds, plus any change of section. */
const lastRead = new Map<string, { at: number; section: string | null; progress: number }>();

export const actions = {
  /** Sign-in is Rock Auth0, a full-page navigation that comes back to this address. */
  signIn() {
    location.assign(api.signInUrl(location.pathname + location.search + location.hash));
  },
  async signOut() {
    try {
      await api.signOut();
    } finally {
      signedOut();
    }
  },
  /** Applies the 30 days now. True when a file expired. Asked each minute, on return to the tab, before a turn and before filing. */
  sweepFiles(now = Date.now()): boolean {
    if (sweepFiles(state.conversations, now) === state.conversations) return false;
    update((s) => ({ ...s, conversations: sweepFiles(s.conversations, now) }));
    return true;
  },
  setB3(patch: Partial<State['b3']>) {
    update((s) => ({ ...s, b3: { ...s.b3, ...patch } }));
  },
  setSidebar(open: boolean) {
    update((s) => ({ ...s, sidebar: open }));
  },
  /** Connecting goes to Basecamp's own consent screen and comes back. Disconnecting is immediate. */
  async setBasecamp(connected: boolean) {
    if (connected) {
      const { redirect } = await api.connectBasecamp(location.pathname + location.search + location.hash);
      location.assign(redirect);
      return;
    }
    await api.disconnectBasecamp();
    update((s) => ({ ...s, basecampConnected: false, basecampReconnect: false, capabilities: s.capabilities.filter((cap) => cap !== 'request') }));
    if (state.basecampAvailable) location.reload();
  },

  // ----- A person's own corner -----

  toggleStar(_who: string, slug: string) {
    const on = !personalOf(state, state.viewerId).stars.includes(slug);
    void optimistic(
      (s) => mine(s, (p) => ({ ...p, stars: on ? [slug, ...p.stars] : p.stars.filter((x) => x !== slug) })),
      () => inOrder(`star:${slug}`, () => api.star(articleIdOf(state, slug), on)),
    );
  },
  /**
   * "Useful" or "not useful", on the version the person is reading. Their own answer, which they
   * can change or take back. B3 is given counts, never who. "Not useful" may carry a note.
   */
  rateArticle(_who: string, slug: string, value: 'useful' | 'not' | null, note?: string, shown?: number): Promise<boolean> {
    const article = state.articles[slug];
    if (!article) return Promise.resolve(false);
    // The answer is about the version on the reader's screen. If B3 has published a newer one
    // since, the service says so and the answer is not counted against a version they never saw.
    const version = shown ?? article.version;
    return optimistic(
      (s) =>
        mine(s, (p) => {
          const { [slug]: _old, ...rest } = p.useful;
          return { ...p, useful: value ? { ...rest, [slug]: { value, version, at: today() } } : rest };
        }),
      async () => {
        const send = async () => {
          try {
            await api.helpfulness(articleIdOf(state, slug), { version, value, ...(note ? { note } : {}) });
          } catch (error) {
            // B3 published a newer version that this tab has not heard of yet. Read the article again,
            // so the page says so and offers the new version, instead of refusing every try in silence.
            if (error instanceof ApiError && error.code === 'stale') void loadArticle(slug, true).catch(() => {});
            throw error;
          }
        };
        // Two quick taps send two answers. Each waits for the one before it, so the service keeps the
        // last one, as the screen does, rather than whichever happened to arrive last.
        const turn = (rating.get(slug) ?? Promise.resolve()).catch(() => {}).then(send);
        rating.set(slug, turn);
        try {
          await turn;
        } finally {
          if (rating.get(slug) === turn) rating.delete(slug);
        }
      },
    );
  },
  /** Where the reader is. Not sent at all while they have history paused. */
  recordReading(_who: string, slug: string, progress: number, section: string | null, shown?: number) {
    const article = state.articles[slug];
    if (!article || personalOf(state, state.viewerId).historyPaused) return;
    const version = shown ?? article.version;
    // Finishing an article is remembered. Scrolling back up, or opening it again at the top, does
    // not un-finish it: here or on the service, which keeps whatever it is sent.
    const had = personalOf(state, state.viewerId).reading[slug];
    const kept = Math.max(progress, had?.version === version ? (had.progress ?? 0) : 0);
    const now = Date.now();
    update((s) =>
      mine(s, (p) => ({
        ...p,
        reading: {
          ...p.reading,
          // A full time, like the service's own records, so two reads on one day sort by when.
          [slug]: { at: new Date(now).toISOString(), progress: kept, section, version },
        },
      })),
    );
    const last = lastRead.get(slug);
    if (last && last.section === section && Math.abs(last.progress - kept) < 0.1 && now - last.at < 5000) return;
    lastRead.set(slug, { at: now, section, progress: kept });
    void api.reading({ articleId: articleIdOf(state, slug), version, section, progress: kept }).catch(() => {});
  },
  clearReading(_who: string) {
    void optimistic((s) => mine(s, (p) => ({ ...p, reading: {} })), () => api.clearReading());
  },
  setHistoryPaused(_who: string, historyPaused: boolean) {
    void prefs({ historyPaused }, (p) => ({ ...p, historyPaused }));
  },
  dismissSuggestion(_who: string, slug: string) {
    // Sent as one more, not the whole list, so a dismissal made in another tab is not overwritten.
    void optimistic(
      (s) => mine(s, (p) => ({ ...p, dismissed: [...p.dismissed.filter((d) => d !== slug), slug].slice(-500) })),
      () => api.patchPreferences({ dismiss: slug }),
    );
  },
  restoreSuggestions(_who: string) {
    void prefs({ dismissed: [] }, (p) => ({ ...p, dismissed: [] }));
  },
  setSignalKind(_who: string, kind: Signal['kind'], on: boolean) {
    const had = personalOf(state, state.viewerId).signalsOff;
    const signalsOff = on ? had.filter((k) => k !== kind) : [...new Set([...had, kind])];
    void prefs({ signalsOff }, (p) => ({ ...p, signalsOff }));
  },
  setSuggestions(_who: string, suggestions: boolean) {
    void prefs({ suggestions }, (p) => ({ ...p, suggestions }));
  },
  setQuickLinks(_who: string, quickLinks: string[] | null) {
    void prefs({ quickLinks }, (p) => ({ ...p, quickLinks }));
  },
  setCampus(_who: string, campus: string | null) {
    void prefs({ campus }, (p) => ({ ...p, campus }));
  },
  /** Whether idk may use what this person does in Rock. Off unless they turn it on. */
  setRockUsage(_who: string, rockUsage: boolean) {
    void prefs({ rockUsage }, (p) => ({ ...p, rockUsage }));
  },
  /** A tick on a checklist inside an article. Kept for this person only, under that article. */
  tick(_who: string, slug: string, list: string, index: number) {
    const had = personalOf(state, state.viewerId).ticks[slug]?.[list] ?? [];
    const items = (had.includes(index) ? had.filter((i) => i !== index) : [...had, index]).sort((a, b) => a - b);
    if (!state.articles[slug]) return;
    void optimistic(
      (s) => mine(s, (p) => ({ ...p, ticks: { ...p.ticks, [slug]: { ...p.ticks[slug], [list]: items } } })),
      () => api.ticks(articleIdOf(state, slug), list, items),
    );
  },

  // ----- Questions a person chose to send to B3 -----

  putGap(gap: Gap) {
    gapPuts.set(gap.id, ++gapWrites);
    update((s) => ({ ...s, gaps: s.gaps.some((g) => g.id === gap.id) ? s.gaps.map((g) => (g.id === gap.id ? gap : g)) : [gap, ...s.gaps] }));
  },
  setGaps(gaps: Gap[]) {
    update((s) => ({ ...s, gaps }));
  },

  // ----- Conversations: each belongs to one person -----

  putConversation(conv: Conversation) {
    update((s) => {
      const exists = s.conversations.some((c) => c.id === conv.id);
      return {
        ...s,
        conversations: exists ? s.conversations.map((c) => (c.id === conv.id ? conv : c)) : [conv, ...s.conversations],
        loaded: { ...s.loaded, [conv.id]: true },
      };
    });
  },
  /**
   * A passkey the service just registered. Protection is on from this moment, whether or not the
   * privacy read that follows succeeds, so new conversations are device-protected straight away.
   */
  keyAdded(key: DeviceKey) {
    update((s) => ({
      ...s,
      privacy: { deviceKeys: [...(s.privacy?.deviceKeys ?? []).filter((k) => k.id !== key.id), key], accessLog: s.privacy?.accessLog ?? [] },
    }));
  },
  /**
   * A passkey this tab no longer holds (protection turned off): its conversations lock here at once,
   * and what was opened with it is dropped from memory, not only from the list.
   */
  lockKey(deviceKeyId: string) {
    update((s) => {
      const mine = s.conversations.filter((c) => c.protection === 'device' && c.deviceKeyId === deviceKeyId).map((c) => c.id);
      if (mine.length === 0) return s;
      const ids = new Set(mine);
      return {
        ...s,
        conversations: s.conversations.map((c) => (ids.has(c.id) ? { ...c, title: '', messages: [] } : c)),
        locked: { ...s.locked, ...Object.fromEntries(mine.map((id) => [id, true])) },
        loaded: { ...s.loaded, ...Object.fromEntries(mine.map((id) => [id, false])) },
      };
    });
  },
  setUnsealed(id: string, on: boolean) {
    update((s) => ({ ...s, unsealed: { ...s.unsealed, [id]: on } }));
  },
  patchConversation(id: string, fn: (c: Conversation) => Conversation) {
    update((s) => ({ ...s, conversations: s.conversations.map((c) => (c.id === id ? fn(c) : c)) }));
  },
  renameConversation(_who: string, id: string, title: string) {
    const name = title.trim();
    const had = state.conversations.find((c) => c.id === id);
    if (!had || !name || name === had.title) return;
    // A device-protected title is sealed here; the service never sees it in clear. Locked: not renamed.
    if (had.protection === 'device' && (state.locked[id] || !device.keyFor(had.deviceKeyId))) return;
    update((s) => ({ ...s, conversations: s.conversations.map((c) => (c.id === id ? { ...c, title: name } : c)) }));
    const save = had.protection === 'device' ? device.sealAndStore(had, [], name) : api.renameConversation(id, name);
    // A refused rename goes back only if nothing renamed the conversation since: a later rename
    // that the service took stays.
    void save.catch(() =>
      update((s) => ({ ...s, conversations: s.conversations.map((c) => (c.id === id && c.title === name ? { ...c, title: had.title } : c)) })),
    );
  },
  /**
   * Deleting takes the messages, the draft and the attachments with it. A filed request stays in
   * Basecamp, and a question already sent to B3 is not taken back: the answer says so, in words.
   */
  async deleteConversation(_who: string, id: string) {
    // Already gone (deleted in another tab): that is what was asked, so it leaves the list here too.
    const r = await api.deleteConversation(id).catch((error: unknown) => {
      if (error instanceof ApiError && error.notFound) return { sentQuestions: 0, note: '' };
      throw error;
    });
    deleted.add(id);
    update((s) => ({ ...s, conversations: s.conversations.filter((c) => c.id !== id) }));
    return r;
  },
  /**
   * One that the service no longer has (deleted in another tab) counts as deleted. One that fails
   * does not stop the rest: they are all tried, and the failure is said once at the end.
   */
  async deleteAllConversations(_who: string) {
    let failure: unknown = null;
    const tried = new Set<string>();
    // The service lists a person's newest conversations only (200 at a time): after those go, it is
    // asked again for what is left, until nothing new comes back.
    let ids = state.conversations.map((c) => c.id);
    for (let round = 0; round < DELETE_ALL_ROUNDS; round += 1) {
      const fresh = ids.filter((id) => !tried.has(id));
      if (fresh.length === 0) break;
      for (const id of fresh) {
        tried.add(id);
        try {
          await api.deleteConversation(id);
        } catch (error) {
          if (!(error instanceof ApiError && error.notFound)) {
            failure ??= error;
            continue;
          }
        }
        deleted.add(id);
        update((s) => ({ ...s, conversations: s.conversations.filter((x) => x.id !== id) }));
      }
      try {
        ids = (await api.conversations(state.viewerId)).conversations.map((c) => c.id);
      } catch (error) {
        failure ??= error;
        break;
      }
    }
    if (failure) throw new Error('Some conversations were not deleted.', { cause: failure });
  },

  // ----- Shared knowledge -----

  /** A reader's note that something is wrong. It is the "not useful" answer with a note (idk-api.md). */
  flag(slug: string, by: string, note: string, shown?: number): Promise<boolean> {
    return actions.rateArticle(by, slug, 'not', note, shown);
  },
  /**
   * A section owner decides something B3 would not. The decision names the revision they had on
   * screen; if the article moved on since, the service decides nothing and says so.
   */
  async decide(id: string, by: string, choice: 'publish' | 'keep', note: string, saw?: string) {
    const e = state.escalations.find((x) => x.id === id);
    const sawRevisionId = saw ?? e?.currentRevisionId;
    if (!e || !sawRevisionId) throw new ApiError(409, 'stale', ['The article moved on while you were reading. Look again.']);
    try {
      await api.decide(id, { choice, ...(note ? { note } : {}), sawRevisionId });
    } catch (error) {
      // The article moved on: read it and the list again, so what is on screen is what a decision
      // is now about, and the next try names the revision that is current, not the same old one.
      // Decided already (by another owner, or by this one when the answer was lost): read the list
      // again too, so the open form goes and the decision that stands is shown.
      if (error instanceof ApiError && (error.code === 'stale' || error.code === 'already_decided')) {
        await Promise.all([loadArticle(e.slug, true).catch(() => {}), loadEscalations().catch(() => {})]);
      }
      throw error;
    }
    const decided: StewardEscalation = { ...e, status: 'decided', decision: { by, at: new Date().toISOString(), choice, note } };
    update((s) => ({ ...s, escalations: s.escalations.map((x) => (x.id === id ? decided : x)) }));
    await loadArticle(e.slug, true).catch(() => {});
    return decided;
  },

  // ----- A writer's own work -----

  /** A draft stays in this tab until it is sent. `from` is the version the writer had open. */
  saveContribution(by: string, slug: string, draft: Draft, id?: string, from?: number): string {
    const article = state.articles[slug];
    const cid = id ?? uid('draft');
    if (article?.revisionId && (!id || from === undefined || from === article.version)) {
      if (!draftBase.has(cid) || from === article.version) draftBase.set(cid, article.revisionId);
    }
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
      const exists = s.contributions.some((c) => c.id === cid);
      return {
        ...s,
        contributions: exists
          ? s.contributions.map((c) => (c.id === cid ? { ...c, ...draft, from: from ?? c.from, at: today(), status: 'draft', outcome: undefined } : c))
          : [base, ...s.contributions],
      };
    });
    return cid;
  },
  patchContribution(id: string, patch: Partial<Contribution>) {
    update((s) => ({ ...s, contributions: s.contributions.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
  },
  deleteContribution(_by: string, id: string) {
    update((s) => ({ ...s, contributions: s.contributions.filter((c) => !(c.id === id && c.status === 'draft')) }));
  },
  /** Sends a draft to the publisher. The service runs B3's check and says what happened. */
  async sendContribution(id: string) {
    const c = state.contributions.find((x) => x.id === id);
    if (!c) return;
    const article = state.articles[c.slug];
    const base = draftBase.get(id) ?? article?.revisionId;
    // The service takes corrections to articles that exist. A new article is B3's to write, for now.
    if (c.isNew || !article || !base) {
      update((s) => ({
        ...s,
        contributions: s.contributions.map((x) =>
          x.id === id ? { ...x, status: 'draft', outcome: 'Not sent. idk takes corrections to articles that exist; a new article is B3’s to write for now. Ask B3 for it instead.' } : x,
        ),
      }));
      return;
    }
    update((s) => ({ ...s, contributions: s.contributions.map((x) => (x.id === id ? { ...x, status: 'checking', outcome: undefined } : x)) }));
    try {
      const sent = await api.contribute(
        { articleId: article.id, baseRevisionId: base, title: c.title, summary: c.summary, blocks: c.blocks, note: c.note },
        c.by,
      );
      draftBase.delete(id);
      update((s) => ({ ...s, contributions: s.contributions.map((x) => (x.id === id ? { ...c, ...sent, summary: c.summary, blocks: c.blocks, sources: c.sources, note: c.note } : x)) }));
      if (sent.status === 'published') void loadArticle(sent.slug, true);
    } catch (error) {
      const detail = error instanceof ApiError && error.detail.length ? ` ${error.detail.join(' ')}` : '';
      update((s) => ({
        ...s,
        contributions: s.contributions.map((x) => (x.id === id ? { ...x, status: 'draft', outcome: `Not sent. Try again.${detail}` } : x)),
      }));
    }
  },
};

// ----- Reads that fill the cache on demand -----

const inflight = new Map<string, Promise<void>>();
function once(key: string, run: () => Promise<void>): Promise<void> {
  const had = inflight.get(key);
  if (had) return had;
  const p = run().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/** Reads an article in full. A 404 marks it missing, which the page shows as "idk that page". */
export function loadArticle(slug: string, force = false): Promise<void> {
  if (!force && state.full[slug]) return Promise.resolve();
  const started = session;
  return once(`article:${slug}`, async () => {
    try {
      const a = await api.article(slug);
      if (started !== session) return;
      update((s) => {
        const next = knownArticle(s, a);
        // The address was an old slug: remember it points at the current one, so the page can move
        // to that address. The article itself is held under the current slug only.
        return a.canonicalSlug && a.canonicalSlug !== slug
          ? { ...next, missing: { ...next.missing, [slug]: false }, aliasOf: { ...next.aliasOf, [slug]: a.canonicalSlug } }
          : next;
      });
    } catch (error) {
      if (started !== session) return;
      if (error instanceof ApiError && error.notFound) update((s) => ({ ...s, missing: { ...s.missing, [slug]: true } }));
      else throw error;
    }
  });
}

/** Reads one conversation, with its messages. Someone else's answers like one that does not exist. */
/**
 * Read while locked, and its passkey has since been unlocked in this tab (on this conversation or
 * another on the same key): worth reading again, rather than asking for the passkey a second time.
 */
export function openableNow(s: Pick<State, 'locked' | 'conversations'>, id: string): boolean {
  const had = s.conversations.find((c) => c.id === id);
  return s.locked[id] === true && had !== undefined && device.keyFor(had.deviceKeyId) !== undefined;
}

/**
 * A picture's preview lives only in this tab, so the service's copy of a conversation never has
 * one. Read again, a conversation keeps the previews this tab already holds for the same files,
 * or the pictures turn into icons and their previews are let go.
 */
function keepPreviews(c: Conversation, had: Conversation | undefined): Conversation {
  const held = new Map((had?.messages ?? []).flatMap((m) => m.attachments ?? []).filter((a) => a.preview).map((a) => [a.id, a.preview]));
  if (!held.size) return c;
  return {
    ...c,
    messages: c.messages.map((m) =>
      m.attachments?.some((a) => !a.preview && held.has(a.id))
        ? { ...m, attachments: m.attachments.map((a) => (!a.preview && held.has(a.id) ? { ...a, preview: held.get(a.id) } : a)) }
        : m,
    ),
  };
}

export function loadConversation(id: string, force = false): Promise<void> {
  if (!force && state.loaded[id] && !openableNow(state, id)) return Promise.resolve();
  return once(`conversation:${id}`, async () => {
    const started = session;
    try {
      const sent = await api.conversation(id);
      // Device protection: opened here with this tab's key, or kept locked.
      const { conversation: opened, locked } = await device.openConversation(sent);
      // Signed out while this read was on its way: nothing it opened stays in the page.
      if (started !== session) return;
      // Deleted here while this read was on its way: it stays deleted.
      if (deleted.has(id)) return;
      const had = state.conversations.find((x) => x.id === id);
      // A turn running in this tab owns the messages until it ends.
      if (had?.busy) return;
      // Device protection: a message the service has no sealed copy of yet keeps the words this tab holds.
      const c = opened.protection === 'device' && had
        ? {
            ...opened,
            messages: opened.messages.map((m) => {
              const mine = !m.sealed && !m.text ? had.messages.find((x) => x.id === m.id && x.text) : undefined;
              return mine ? { ...m, ...device.sealable(mine), failed: m.failed, stopped: m.stopped, streaming: m.streaming } : m;
            }),
          }
        : opened;
      actions.putConversation(sweepFiles([{ ...keepPreviews(c, had), busy: false }])[0]!);
      update((s) => ({ ...s, locked: { ...s.locked, [id]: locked } }));
    } catch (error) {
      if (error instanceof ApiError && error.notFound) {
        update((s) => ({ ...s, conversations: s.conversations.filter((c) => c.id !== id), loaded: { ...s.loaded, [id]: false } }));
        throw error;
      }
      throw error;
    }
  });
}

export function loadChanges(): Promise<void> {
  const started = session;
  return once('changes', async () => {
    const r = await api.changes();
    // Signed out meanwhile: what came back was the last person's, and is dropped.
    if (started !== session) return;
    remember(r.people);
    update((s) => ({ ...s, changes: r.changes, changesBefore: r.before ?? null }));
  });
}

/** Reads the next page of the record, older than what is held, and adds it on. */
export function loadOlderChanges(): Promise<void> {
  const before = state.changesBefore;
  if (!before) return Promise.resolve();
  const started = session;
  return once(`changes:${before}`, async () => {
    const r = await api.changes(before);
    // Signed out meanwhile, or the record was read afresh from the top: this page no longer follows on.
    if (started !== session || state.changesBefore !== before) return;
    remember(r.people);
    update((s) => ({ ...s, changes: [...s.changes, ...r.changes], changesBefore: r.before ?? null }));
  });
}

export function loadEscalations(): Promise<void> {
  const started = session;
  return once('escalations', async () => {
    const r = await api.escalations();
    if (started !== session) return;
    remember(r.people);
    // Decisions made in this tab stay listed; the service lists only what is still open.
    update((s) => ({
      ...s,
      escalations: [...r.escalations.map((e) => ({ ...e, topic: topicName(e.topic) })), ...s.escalations.filter((e) => e.status === 'decided')],
    }));
  });
}

export async function refreshConversations() {
  const started = session;
  const r = await api.conversations(state.viewerId);
  const titled = await openTitles(r.conversations);
  if (started !== session) return;
  setConversations(titled);
}

/** Device-protected titles, opened with the keys this tab holds. The rest are as the service sent them. */
export async function openTitles(items: ConversationItem[]): Promise<ConversationItem[]> {
  return Promise.all(items.map(async (i) => (i.protection === 'device' ? { ...i, title: await device.openTitle(i) } : i)));
}

/**
 * Reads the person's passkeys and access log. A 404 means the service does not offer them: privacy
 * is null and known. Any other failure leaves privacy unknown, never quietly "off", so a person
 * with device protection never gets a standard conversation because one read failed.
 */
export async function readPrivacy(): Promise<{ privacy: PrivacySettings | null; known: boolean }> {
  try {
    return { privacy: await api.privacy(), known: true };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { privacy: null, known: true };
    if (error instanceof ApiError && error.signedOut) throw error;
    return { privacy: null, known: false };
  }
}

/** The person's passkeys and access log. A failed read keeps what this tab already knew. */
export async function loadPrivacy() {
  const read = await readPrivacy();
  update((s) => (read.known
    ? { ...s, privacy: read.privacy, privacyUnknown: false }
    : { ...s, privacyUnknown: s.privacy === null }));
}

/** Whether new conversations are device-protected: the person has a passkey turned on for it. */
export const devicePreferred = (s: Pick<State, 'privacy'>) => Boolean(s.privacy?.deviceKeys.some((k) => !k.disabled));

/** Whether this tab cannot open a conversation: device-protected, and its passkey is not unlocked here. */
export const isLocked = (s: Pick<State, 'locked'>, c: Pick<Conversation, 'id' | 'protection' | 'deviceKeyId'>) =>
  c.protection === 'device' && (!device.keyFor(c.deviceKeyId) || s.locked[c.id] === true);

/** What a conversation is called in lists and headings, including one this tab cannot open. */
export function shownTitle(c: Pick<Conversation, 'title' | 'protection'>, locked = false): string {
  if (c.title) return c.title;
  if (c.protection === 'device') return locked ? 'Locked conversation' : 'Protected conversation';
  return 'New conversation';
}

/** Each question this tab changed itself, and when (by count), so a list read before it lands cannot undo it. */
let gapWrites = 0;
const gapPuts = new Map<string, number>();

export async function refreshGaps() {
  const started = session;
  const from = gapWrites;
  const r = await api.myGaps();
  if (started !== session) return;
  const newer = (a: Gap, b: Gap) => Date.parse(a.updatedAt) > Date.parse(b.updatedAt);
  update((s) => {
    const mine = new Map(s.gaps.map((g) => [g.id, g]));
    // What this tab changed while the list was being read stays, unless the list is newer still.
    const gaps = r.gaps.map((g) => {
      const local = mine.get(g.id);
      return local && (gapPuts.get(g.id) ?? 0) > from && !newer(g, local) ? local : g;
    });
    const sentMeanwhile = s.gaps.filter((g) => (gapPuts.get(g.id) ?? 0) > from && !r.gaps.some((x) => x.id === g.id));
    return { ...s, gaps: [...sentMeanwhile, ...gaps] };
  });
}

export { uid, person };
