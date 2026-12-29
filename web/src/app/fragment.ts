// Where a page lands after a link is followed. A link with a fragment (`/basecamp-101#when-it-is-done`,
// a copied section link, a "jump back in") must end on that section, whether the section is already on the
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

/**
 * The address to share for one section of an article. It carries nothing about the person who
 * copied it (no preview settings, no filters), so it opens the same section for anyone who may
 * read the article, and the usual "you cannot open this" page for anyone who may not.
 */
export function sectionLink(origin: string, slug: string, sectionId: string): string {
  return `${origin.replace(/\/$/, '')}/${slug}#${encodeURIComponent(sectionId)}`;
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
 * Decides when to land. A navigation to another page must not look for its section until that
 * page has rendered: the page being left may have a section with the same id, and landing there
 * would stop the search before the destination exists.
 */
export function lander(surface: Surface) {
  let waiting: string | null = null;
  let giveUp = () => {};
  const now = (target: string) => {
    giveUp();
    giveUp = land(target, surface);
  };
  return {
    /** Lands straight away. For a page that is already the destination. */
    now,
    /** A navigation happened. `rendersAgain` is whether the page will render for it. */
    go(target: string, rendersAgain: boolean) {
      if (!rendersAgain) {
        waiting = null;
        return now(target);
      }
      // Whatever the last landing was still looking for belongs to the page being left.
      giveUp();
      waiting = target;
    },
    /** A navigation that should leave the page where it is scrolled. */
    stay() {
      // A landing still looking for its section belongs to the page being left: it must not
      // scroll the page gone back to.
      giveUp();
      waiting = null;
    },
    /** The destination is on the page. Lands whatever was waiting for it, once. */
    committed() {
      if (waiting === null) return;
      const target = waiting;
      waiting = null;
      now(target);
    },
  };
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

export interface Cold {
  /** Lands on the target now. */
  settle: (target: string) => void;
  /** The address now. */
  current: () => string;
  frame: (fn: () => void) => void;
  /** Resolves when the page's fonts are in. */
  fontsReady: Promise<unknown> | undefined;
  /** Runs once the page's pictures are in. */
  onLoad: (fn: () => void) => void;
  /** Runs the first time the reader scrolls, touches, presses a key or a pointer. */
  onInput: (fn: () => void) => void;
  /**
   * Runs whenever a font finishes loading. With a real service the article arrives after the page
   * has painted, and its fonts load only then, after `fontsReady` has already settled.
   */
  onFonts?: (fn: () => void) => void;
}

/**
 * A link opened cold. It lands after the first paint, then again once fonts and once pictures
 * arrive, because each moves the heading down the page. It stops landing the moment the reader
 * moves, or the address changes: their own scrolling always wins.
 */
export function coldLanding(opened: string, c: Cold) {
  let moved = false;
  c.onInput(() => {
    moved = true;
  });
  const again = () => {
    if (!moved && c.current() === opened) c.settle(opened);
  };
  c.frame(() => c.settle(opened));
  void c.fontsReady?.then(() => c.frame(again));
  c.onLoad(() => c.frame(again));
  c.onFonts?.(() => c.frame(again));
}
