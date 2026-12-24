// The host side of B3's activity contract (b3-pet README, "Activity contract").
//
// The service authenticates the worker, authorizes the reader, and picks one activity per article
// for this viewer. Two streams reach this module, and a page listens to exactly one context:
//   conversation:{id}  the steps of the reply idk is writing for you (from the turn's own stream)
//   article:{slug}     Bananabot's work on an article you may read (polled from /v1/b3/activity)
// What reaches <b3-pet> is Astra's four fields, and nothing else: version, sequence, kind, expiresAt.
import type { ActivityKind } from '../data/types';

export interface Snapshot {
  version: 1;
  sequence: number;
  kind: ActivityKind;
  expiresAt: number;
}

type Listener = (snapshot: Snapshot) => void;

const subscribers = new Map<string, Set<Listener>>();
const watchers = new Set<() => void>();
/** View-local, strictly increasing: the element refuses anything not newer than what it has. */
let sequence = 0;
const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** The activity currently in effect per context, for captions. */
const live = new Map<string, Snapshot>();

/** The longest an event may say it lasts. Astra's element caps at 30 s too; we never trust more. */
export const MAX_TTL = 30_000;

export function subscribe(context: string, listener: Listener): () => void {
  let set = subscribers.get(context);
  if (!set) subscribers.set(context, (set = new Set()));
  set.add(listener);
  return () => set.delete(listener);
}

export function watch(fn: () => void): () => void {
  watchers.add(fn);
  return () => watchers.delete(fn);
}

export function current(context: string): Snapshot | null {
  const snapshot = live.get(context);
  return snapshot && snapshot.expiresAt > Date.now() && snapshot.kind !== 'idle' ? snapshot : null;
}

function send(context: string, kind: ActivityKind, ttl: number) {
  const snapshot: Snapshot = { version: 1, sequence: ++sequence, kind, expiresAt: Date.now() + Math.min(ttl, MAX_TTL) };
  live.set(context, snapshot);
  subscribers.get(context)?.forEach((l) => l(snapshot));
  watchers.forEach((w) => w());
  clearTimeout(timers.get(context));
  if (ttl > 0) timers.set(context, setTimeout(() => watchers.forEach((w) => w()), Math.min(ttl, MAX_TTL) + 50));
}

/** One activity for one context. */
export function publish(context: string, kind: ActivityKind, opts: { ttl?: number } = {}) {
  send(context, kind, opts.ttl ?? 15000);
}

export function stop(context: string) {
  send(context, 'idle', 0);
}

/** Everything goes back to idle and every watermark is dropped. On sign-out and stream loss. */
export function resetActivity() {
  for (const context of [...live.keys()]) stop(context);
  live.clear();
  seen.clear();
}

/** Per article, the server sequence and kind last shown, so a repeated or older event is not replayed. */
const seen = new Map<string, { sequence: number; kind: ActivityKind }>();

export interface FeedEvent {
  articleId: string;
  slug?: string;
  sequence: number;
  kind: ActivityKind;
  expiresAt: number;
}

const KINDS: ReadonlySet<string> = new Set<ActivityKind>([
  'drafting',
  'revising',
  'researching',
  'reading',
  'reasoning',
  'verifying',
  'published',
  'uncertain',
  'idle',
]);

/**
 * Applies what the activity feed returned. The service already deduplicates and drops expired and
 * unreadable work; the client checks again, because a late or repeated response must not move B3:
 * an unknown kind, an old sequence, or an event already past its expiry is dropped. Returns how
 * many were applied. `slugOf` maps an opaque article id to the address the page listens on.
 */
export function applyFeed(events: FeedEvent[], slugOf: (articleId: string) => string | undefined, now = Date.now()): number {
  let applied = 0;
  const latest = new Map<string, FeedEvent>();
  for (const e of events) {
    if (!e || typeof e.articleId !== 'string' || !KINDS.has(e.kind)) continue;
    if (!Number.isSafeInteger(e.sequence) || !Number.isSafeInteger(e.expiresAt)) continue;
    const before = latest.get(e.articleId);
    if (!before || e.sequence > before.sequence) latest.set(e.articleId, e);
  }
  for (const e of latest.values()) {
    // The same event comes back on every poll while it lives: show it once. A later kind at the same
    // instant (verifying, then published) is new; the service always returns an article's newest.
    const last = seen.get(e.articleId);
    if (last !== undefined && (e.sequence < last.sequence || (e.sequence === last.sequence && e.kind === last.kind))) continue;
    // Not marked seen until it can be shown: an article this tab has no address for yet (published
    // or opened to this person after the page loaded) shows it on a later poll, once it has one.
    const slug = e.slug ?? slugOf(e.articleId);
    if (!slug) continue;
    seen.set(e.articleId, { sequence: e.sequence, kind: e.kind });
    const ttl = e.expiresAt - now;
    if (e.kind === 'idle' || ttl <= 0) stop(`article:${slug}`);
    else publish(`article:${slug}`, e.kind, { ttl });
    applied += 1;
  }
  return applied;
}

/** The text equivalent of each activity. It never names a title, a source or a person. */
export const CAPTION: Record<ActivityKind, string> = {
  drafting: 'B3 is drafting an update',
  revising: 'B3 is revising a draft',
  researching: 'B3 is looking something up',
  reading: 'B3 is reading the sources',
  reasoning: 'B3 is thinking it over',
  verifying: 'B3 is checking a source',
  published: 'An update was just published',
  uncertain: 'B3 is not sure about something',
  idle: '',
};

/**
 * What a turn step is, for B3, when the service does not say (b3-integration.md section 5, open
 * decision 1). A small table in the host, as the design allows. The words are the service's own.
 */
export function kindOfStep(label: string): ActivityKind {
  const l = label.toLowerCase();
  if (/search|looking through|look up/.test(l)) return 'researching';
  if (/check|verif/.test(l)) return 'verifying';
  if (/fill|writ|draft/.test(l)) return 'drafting';
  if (/read|looking at/.test(l)) return 'reading';
  return 'reasoning';
}
