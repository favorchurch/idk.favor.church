// What the page tells the shell about the lower-right corner, so B3 never sits on a composer,
// a request or a line of text. Not saved: it is only true for the page on screen.
import { useSyncExternalStore } from 'react';

export interface Corner {
  /** A place in the page's own flow for B3's tab, when a composer owns the bottom edge. */
  slot: HTMLElement | null;
  /** Pixels taken at the right by an open request panel. */
  inset: number;
  /** A pose a state page asks B3 to hold: unsure on "not found", for example. Never a work pose. */
  pose: string | null;
  /** Which activity stream B3 listens to on this page. */
  context: string;
}

const START: Corner = { slot: null, inset: 0, pose: null, context: 'home' };
let corner = START;
const listeners = new Set<() => void>();

export function setCorner(patch: Partial<Corner>) {
  const next = { ...corner, ...patch };
  if (next.slot === corner.slot && next.inset === corner.inset && next.pose === corner.pose && next.context === corner.context) return;
  corner = next;
  listeners.forEach((l) => l());
}

export function resetCorner() {
  setCorner(START);
}

export function useCorner(): Corner {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => corner,
  );
}

// The one search. Any page can open it; the shell owns the dialog.
let searching = false;
const searchListeners = new Set<() => void>();

export function setSearching(open: boolean) {
  if (searching === open) return;
  searching = open;
  searchListeners.forEach((l) => l());
}

export function useSearching(): boolean {
  return useSyncExternalStore(
    (l) => {
      searchListeners.add(l);
      return () => searchListeners.delete(l);
    },
    () => searching,
  );
}
