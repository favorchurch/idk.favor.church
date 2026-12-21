// What keeps an open page current without anyone pressing reload:
//   B3's activity, from /v1/b3/activity, every few seconds while the tab is visible. It pauses when
//     the tab is hidden and stops for good on a 401 (the page is signed out by then).
//   Questions sent to B3, while any is still with B3 or lately changed, so a receipt moves when B3
//     does and B3's follow-up appears in the conversation it came from.
//   The 30 days on files: each minute, and on coming back to the tab.
import * as api from '../api/client';
import type { Gap } from '../data/types';
import { ApiError } from '../api/http';
import { actions, getState, refreshGaps } from '../store/store';
import { applyFeed, resetActivity } from './activity';
import { refresh } from './ask';

export const ACTIVITY_EVERY = 5_000;
export const GAPS_EVERY = 30_000;
/** How long after B3 last changed a question a follow-up may still arrive: its job runs every few minutes. */
export const FOLLOW_UP_WINDOW = 15 * 60_000;

/** Whether B3 may still write about this question: it is open, or B3 changed it lately. */
export const stillHearing = (g: Pick<Gap, 'status' | 'updatedAt'>, now: number) =>
  g.status === 'received' || g.status === 'researching' || now - Date.parse(g.updatedAt) < FOLLOW_UP_WINDOW;
export const SWEEP_EVERY = 60_000;

export interface Poller {
  stop(): void;
}

/**
 * Polls the activity feed. `visible` and the timers are injectable for tests. Returns a handle that
 * stops it. Exported separately from `startLive` so the rule can be tested alone.
 */
export function pollActivity(opts: {
  fetch?: typeof api.activity;
  slugOf?: (articleId: string) => string | undefined;
  visible?: () => boolean;
  every?: number;
  onSignedOut?: () => void;
} = {}): Poller {
  const fetchActivity = opts.fetch ?? api.activity;
  const slugOf = opts.slugOf ?? ((id: string) => getState().slugOf[id]);
  const visible = opts.visible ?? (() => document.visibilityState === 'visible');
  const every = opts.every ?? ACTIVITY_EVERY;
  let cursor: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let controller: AbortController | undefined;
  // One read at a time. Without it, a tab shown again while a read was out started a second loop,
  // and each one after that another, every loop reading the feed and applying it again.
  let inFlight = false;

  const tick = async () => {
    if (stopped) return;
    if (!visible()) return schedule();
    controller = new AbortController();
    inFlight = true;
    try {
      const r = await fetchActivity(cursor, controller.signal);
      if (stopped) return;
      cursor = r.cursor;
      applyFeed(r.events, slugOf);
    } catch (error) {
      if (error instanceof ApiError && error.signedOut) {
        stopped = true;
        resetActivity();
        opts.onSignedOut?.();
        return;
      }
      // A lost response is not a reason to show anything. B3 goes idle as events expire.
    } finally {
      inFlight = false;
    }
    schedule();
  };
  const schedule = () => {
    if (!stopped) timer = setTimeout(() => void tick(), every);
  };
  const back = () => {
    // A read already out schedules the next one itself when it ends.
    if (!stopped && visible() && !inFlight) {
      clearTimeout(timer);
      void tick();
    }
  };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', back);
  void tick();
  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
      controller?.abort();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', back);
    },
  };
}

/** Starts everything that keeps a signed-in page current. Returns a function that stops it all. */
export function startLive(): () => void {
  const activity = pollActivity();
  const sweep = () => void actions.sweepFiles();
  const sweepTimer = setInterval(sweep, SWEEP_EVERY);

  const gapsTimer = setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (!getState().gaps.some((g) => stillHearing(g, Date.now()))) return;
    void refreshGaps()
      .then(() => {
        // A follow-up from B3 is a message in the conversation the question came from. It is
        // written a few minutes after B3 answers, so the conversation is read again until then.
        const here = location.pathname.match(/^\/ask\/([^/]+)/)?.[1];
        const id = here === undefined ? null : decodeURIComponent(here);
        if (id && getState().gaps.some((g) => g.conversationId === id && stillHearing(g, Date.now()))) void refresh(id);
      })
      .catch(() => {});
  }, GAPS_EVERY);

  const back = () => {
    if (document.visibilityState !== 'visible') return;
    sweep();
  };
  document.addEventListener('visibilitychange', back);
  return () => {
    activity.stop();
    clearInterval(sweepTimer);
    clearInterval(gapsTimer);
    document.removeEventListener('visibilitychange', back);
  };
}
