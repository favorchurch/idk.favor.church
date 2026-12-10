// Where a page lands after a link is followed. A link with a fragment (`/basecamp-101#when-it-is-done`,
// a bookmark, a "jump back in") must end on that section, whether the section is already on the
// page or belongs to a page that has not rendered yet. A link without one starts at the top.
//
// Kept apart from the router, and free of the browser, so the behaviour can be tested.

export interface Surface {
  /** The element with this id, if it is on the page yet. */
  find: (id: string) => { scrollIntoView: (opts?: { block?: 'start' }) => void; focus?: (opts?: { preventScroll?: boolean }) => void } | null;
  toTop: () => void;
  /** Runs `fn` after the next paint. */
  nextFrame: (fn: () => void) => void;
}

/** The fragment of an address, decoded, or null when it has none. */
export function fragmentOf(target: string): string | null {
  const at = target.indexOf('#');
  if (at < 0 || at === target.length - 1) return null;
  try {
    return decodeURIComponent(target.slice(at + 1));
  } catch {
    return target.slice(at + 1);
  }
}

/**
 * Lands the page. With a fragment, it waits for the destination to render, for up to `tries`
 * frames, then scrolls the section into view. If the section never appears (it was renamed, or
 * the reader may not see it), the page starts at the top instead of staying wherever it was.
 * Returns a function that gives up, for when another navigation starts first.
 */
export function land(target: string, surface: Surface, tries = 30): () => void {
  const id = fragmentOf(target);
  if (!id) {
    surface.toTop();
    return () => {};
  }
  let left = tries;
  let over = false;
  const attempt = () => {
    if (over) return;
    const el = surface.find(id);
    if (el) {
      el.scrollIntoView({ block: 'start' });
      // Keyboard and screen-reader users land on the section too, not just the viewport.
      el.focus?.({ preventScroll: true });
      return;
    }
    if (--left <= 0) return surface.toTop();
    surface.nextFrame(attempt);
  };
  attempt();
  return () => {
    over = true;
  };
}
