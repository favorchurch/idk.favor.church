// A small History API router. Article addresses are top-level
// (`/basecamp-101`), so every other route name is reserved.
import { useEffect, useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { coldLanding, lander } from './fragment';

export type RouteName =
  | 'home'
  | 'conversation'
  | 'knowledge'
  | 'explore'
  | 'category'
  | 'section'
  | 'index'
  | 'collections'
  | 'collection'
  | 'record'
  | 'sent'
  | 'article'
  | 'edit'
  | 'new'
  | 'yours'
  | 'escalations'
  | 'escalation'
  | 'questions'
  | 'question'
  | 'model'
  | 'you';

export interface Route {
  name: RouteName;
  slug?: string;
  id?: string;
  /** A section inside a category, on a section page. */
  section?: string;
  query: URLSearchParams;
  path: string;
}

/** Slugs an article may never take. The real router needs the same list. */
export const RESERVED = ['ask', 'knowledge', 'you', 'design', 'sign-in', 'api', 'b3', 'fonts', 'assets', 'embed'];

/** Parameters that follow the viewer from page to page: the Rock embed. */
const STICKY = ['embed'];

export function parse(url: string): Route {
  const u = new URL(url, location.origin);
  const parts = u.pathname.split('/').filter(Boolean);
  const base = { query: u.searchParams, path: u.pathname };
  const [a, b, c] = parts;
  if (!a) return { name: 'home', ...base };
  if (a === 'ask' && b) return { name: 'conversation', id: b, ...base };
  if (a === 'ask') return { name: 'home', ...base };
  if (a === 'knowledge' && b === 'yours') return { name: 'yours', ...base };
  if (a === 'knowledge' && b === 'new') return { name: 'new', ...base };
  if (a === 'knowledge' && b === 'needs-a-person' && c) return { name: 'escalation', id: c, ...base };
  if (a === 'knowledge' && b === 'needs-a-person') return { name: 'escalations', ...base };
  if (a === 'knowledge' && b === 'b3-questions' && c) return { name: 'question', id: c, ...base };
  if (a === 'knowledge' && b === 'b3-questions') return { name: 'questions', ...base };
  if (a === 'knowledge' && b === 'model') return { name: 'model', ...base };
  if (a === 'knowledge' && b === 'explore' && c && parts[3]) return { name: 'section', id: c, section: parts[3], ...base };
  if (a === 'knowledge' && b === 'explore' && c) return { name: 'category', id: c, ...base };
  if (a === 'knowledge' && b === 'explore') return { name: 'explore', ...base };
  if (a === 'knowledge' && b === 'index') return { name: 'index', ...base };
  if (a === 'knowledge' && b === 'collections' && c) return { name: 'collection', id: c, ...base };
  if (a === 'knowledge' && b === 'collections') return { name: 'collections', ...base };
  if (a === 'knowledge' && b === 'record') return { name: 'record', ...base };
  if (a === 'knowledge' && b === 'sent') return { name: 'sent', ...base };
  if (a === 'knowledge') return { name: 'knowledge', ...base };
  if (a === 'you') return { name: 'you', ...base };
  if (b === 'edit') return { name: 'edit', slug: a, ...base };
  return { name: 'article', slug: a, ...base };
}

const listeners = new Set<() => void>();
let current = location.href;

function emit() {
  current = location.href;
  listeners.forEach((l) => l());
}

/**
 * The link that was pressed is gone with the page it was on, so focus has fallen to the body.
 * It moves to the new page's heading, which a screen reader then reads out. Focus that is still
 * somewhere, such as a search field that rewrote the address, is left alone.
 */
function focusNewPage(at = location.href, frames = 90) {
  const active = document.activeElement;
  if (location.href !== at || (active !== null && active !== document.body && active.isConnected)) return;
  // A page that loads its data draws its heading a little later: it is waited for, briefly.
  const heading = document.querySelector<HTMLElement>('.view h1');
  if (heading === null) {
    if (frames > 0) requestAnimationFrame(() => focusNewPage(at, frames - 1));
    return;
  }
  if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
  heading.focus({ preventScroll: true });
}

/** Ends on the fragment once the destination has rendered, or at the top when there is none. */
const landing = lander({
  find: (id) => {
    const el = document.getElementById(id);
    if (el && !el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    return el;
  },
  toTop: () => {
    window.scrollTo(0, 0);
    focusNewPage();
  },
  nextFrame: (fn) => requestAnimationFrame(fn),
});
const settle = (target: string) => landing.now(target);
window.addEventListener('popstate', () => {
  // Back and forward keep the browser's own scroll position, except onto a fragment, and then
  // only once the page gone back to has rendered.
  if (location.hash) landing.go(location.href, location.href !== current);
  else landing.stay();
  emit();
});
// A link opened cold lands on its fragment too: the browser looked before the page had rendered.
// Fonts and pictures that arrive after that move everything below them, so a shared section link
// would end up past its heading. The page lands once more when each is in, unless the reader has
// already started to move (fragment.ts, `coldLanding`).
if (location.hash) {
  coldLanding(location.href, {
    settle,
    current: () => location.href,
    frame: (fn) => requestAnimationFrame(fn),
    fontsReady: document.fonts?.ready,
    onLoad: (fn) => window.addEventListener('load', fn, { once: true }),
    onFonts: (fn) => document.fonts?.addEventListener('loadingdone', fn),
    onInput: (fn) => {
      for (const kind of ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const) {
        window.addEventListener(kind, fn, { once: true, passive: true });
      }
    },
  });
}

export function href(to: string): string {
  const u = new URL(to, location.origin);
  const here = new URLSearchParams(location.search);
  for (const key of STICKY) {
    const value = here.get(key);
    if (value && !u.searchParams.has(key)) u.searchParams.set(key, value);
  }
  return u.pathname + (u.search || '') + u.hash;
}

/** `keep` leaves the page where it is scrolled: for a filter that only rewrites the address. */
export function navigate(to: string, opts: { replace?: boolean; keep?: boolean } = {}) {
  const target = href(to);
  const go = () => {
    const before = current;
    // The address already shown is not a new place: pressing a link to it twice must not take two
    // presses of back to leave. It still lands, so a link to the page at its top scrolls up.
    const same = new URL(target, location.href).href === location.href;
    if (opts.replace || same) history.replaceState(null, '', target);
    else history.pushState(null, '', target);
    // To the section, or to the top, but only after the destination is on the page (see useRoute).
    // An address that did not change renders nothing, so it lands now.
    if (opts.keep) landing.stay();
    else landing.go(target, location.href !== before);
    emit();
  };
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const samePage = new URL(target, location.origin).pathname === location.pathname;
  if (!reduce && !samePage && 'startViewTransition' in document) {
    document.startViewTransition(() => flushSync(go));
  } else {
    go();
  }
}

export function useRoute(): Route {
  const url = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
  // Runs after the page for this address has rendered, which is when a landing may look for its section.
  useEffect(() => landing.committed(), [url]);
  return parse(url);
}

interface LinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  to: string;
}

export function Link({ to, onClick, ...rest }: LinkProps) {
  function click(e: MouseEvent<HTMLAnchorElement>) {
    onClick?.(e);
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    navigate(to);
  }
  return <a href={href(to)} onClick={click} {...rest} />;
}
