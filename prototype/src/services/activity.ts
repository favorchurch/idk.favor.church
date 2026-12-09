// The host side of B3's activity contract (b3-pet README, "Activity contract").
//
// In production a backend authenticates the worker, authorizes the reader, picks
// one activity for this viewer and context, and sends only four fields:
// version, sequence, kind, expiresAt. This module stands in for that stream.
// Everything it emits in the prototype is SIMULATED, and the UI says so.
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
let sequence = 0;
let heartbeat: ReturnType<typeof setInterval> | undefined;

/** What the simulated upstream did last, for the prototype controls to show. */
export let lastDecision: { kind: ActivityKind; forwarded: boolean; reason: string } | null = null;

/** The activity currently in effect per context, for captions. */
const live = new Map<string, Snapshot>();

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
  const snapshot: Snapshot = { version: 1, sequence: ++sequence, kind, expiresAt: Date.now() + ttl };
  live.set(context, snapshot);
  subscribers.get(context)?.forEach((l) => l(snapshot));
  watchers.forEach((w) => w());
  if (ttl > 0) setTimeout(() => watchers.forEach((w) => w()), Math.min(ttl, 30000) + 50);
}

/** One activity for one context. Work that lasts is kept alive by heartbeats with fresh sequence numbers. */
export function publish(context: string, kind: ActivityKind, opts: { ttl?: number; sustain?: boolean } = {}) {
  clearInterval(heartbeat);
  const ttl = opts.ttl ?? 15000;
  send(context, kind, ttl);
  if (opts.sustain && kind !== 'idle') {
    heartbeat = setInterval(() => send(context, kind, ttl), 10000);
  }
}

export function stop(context: string) {
  clearInterval(heartbeat);
  send(context, 'idle', 0);
}

/**
 * The authorization step the real backend performs before anything reaches the
 * browser. Work on something this viewer may not see is dropped here: the
 * companion gets no event at all and stays in its ordinary idle.
 */
export function simulate(context: string, kind: ActivityKind, viewerMaySee: boolean) {
  if (!viewerMaySee) {
    lastDecision = { kind, forwarded: false, reason: 'The viewer may not see that work, so nothing was sent.' };
    watchers.forEach((w) => w());
    return;
  }
  lastDecision = { kind, forwarded: true, reason: 'Sent as version, sequence, kind, and expiry only.' };
  if (kind === 'idle') stop(context);
  else publish(context, kind, { ttl: kind === 'published' ? 5000 : 15000, sustain: kind !== 'published' });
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
