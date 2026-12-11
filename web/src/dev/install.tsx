// DEVELOPMENT ONLY. Puts the in-memory fake API in front of the client's fetch, so `pnpm run dev`
// works with no service. Loaded by main.tsx behind `import.meta.env.DEV`; never in a production build.
//
//   ?as=member|captain|staff|writer|owner   who the fake signs in (default staff)
//   ?as=none                                 start signed out
//   window.__b3dev                             the fake, for the console: __b3dev.b3('basecamp-101', 'verifying')
import { renderToStaticMarkup } from 'react-dom/server';
import { setFetch } from '../api/http';
import { createFakeApi } from './fake-api';
import { Drawing, hasDrawing } from './seed/Assets';

export function installFakeApi() {
  const params = new URLSearchParams(location.search);
  const asked = params.get('as') ?? sessionStorage.getItem('b3-dev-as') ?? 'staff';
  sessionStorage.setItem('b3-dev-as', asked);
  const fake = createFakeApi({
    as: asked === 'none' ? null : asked,
    drawAsset: (id) => (hasDrawing(id) ? renderToStaticMarkup(<Drawing asset={id} />).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ') : null),
  });
  // Rock Auth0 is a full-page round trip. Here it is a step in place: sign in, then go back.
  if (location.pathname === '/auth/sign-in') {
    fake.signIn(asked === 'none' ? 'staff' : asked);
    sessionStorage.setItem('b3-dev-as', asked === 'none' ? 'staff' : asked);
    history.replaceState(null, '', params.get('return') ?? '/');
  }
  setFetch(async (input, init) => {
    const path = new URL(input, location.origin).pathname;
    if (path.startsWith('/v1/') || path.startsWith('/auth/')) {
      const res = await fake.fetch(input, init);
      if (path === '/auth/sign-out') sessionStorage.setItem('b3-dev-as', 'none');
      return res;
    }
    return globalThis.fetch(input, init);
  });
  // Pictures and downloads are <img> and <a> elements, which do not go through fetch. In
  // development they are answered from the fake as object URLs, by swapping the address in place.
  const swap = async (el: HTMLImageElement | HTMLAnchorElement) => {
    const attr = el instanceof HTMLImageElement ? 'src' : 'href';
    const value = el.getAttribute(attr) ?? '';
    if (!value.startsWith('/v1/')) return;
    const res = await fake.fetch(value);
    if (!res.ok) return;
    el.setAttribute(attr, URL.createObjectURL(await res.blob()));
  };
  const scan = (root: ParentNode) =>
    root.querySelectorAll<HTMLImageElement | HTMLAnchorElement>('img[src^="/v1/"], a[href^="/v1/"]').forEach((el) => void swap(el));
  new MutationObserver((records) => records.forEach((r) => r.target instanceof Element && scan(r.target))).observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['src', 'href'],
  });
  (window as unknown as { __b3dev: typeof fake }).__b3dev = fake;
}
