// A small History API router. Article addresses are top-level
// (`/basecamp-101`), so every other route name is reserved.
import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { land } from './fragment';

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
  | 'you'
  | 'stage';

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

/** Parameters that follow the viewer from page to page: the window's own saved state and the Rock embed. */
const STICKY = ['as', 'frame', 'embed', 'bare', 'slow', 'settled', 'typing'];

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
  if (a === 'design') return { name: 'stage', ...base };
  if (b === 'edit') return { name: 'edit', slug: a, ...base };
  return { name: 'article', slug: a, ...base };
}

const listeners = new Set<() => void>();
let current = location.href;

function emit() {
  current = location.href;
  listeners.forEach((l) => l());
}

let giveUp = () => {};
/** Ends on the fragment once the destination has rendered, or at the top when there is none. */
function settle(target: string) {
  giveUp();
  giveUp = land(target, {
    find: (id) => {
      const el = document.getElementById(id);
      if (el && !el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
      return el;
    },
    toTop: () => window.scrollTo(0, 0),
    nextFrame: (fn) => requestAnimationFrame(fn),
  });
}
window.addEventListener('popstate', () => {
  emit();
  // Back and forward keep the browser's own scroll position, except onto a fragment.
  if (location.hash) settle(location.href);
});
// A link opened cold lands on its fragment too: the browser looked before the page had rendered.
if (location.hash) requestAnimationFrame(() => settle(location.href));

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
    if (opts.replace) history.replaceState(null, '', target);
    else history.pushState(null, '', target);
    emit();
  };
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const samePage = new URL(target, location.origin).pathname === location.pathname;
  if (!reduce && !samePage && 'startViewTransition' in document) {
    document.startViewTransition(() => flushSync(go));
  } else {
    go();
  }
  // After the destination is on the page, same page or not: to the section, or to the top.
  if (!opts.keep) settle(target);
}

export function useRoute(): Route {
  const url = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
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
