import type { GrantEnvironment } from '../../../ports/idk/identity.js';

/**
 * Where idk may be opened from, and which requests it accepts from a browser.
 *
 * The chosen embed pattern (docs/architecture/idk-authorization.md, "Opening idk inside Rock"):
 * idk may be framed only by the configured Rock origins, which are same-site with idk
 * (`*.favor.church`), so the ordinary `SameSite=Lax`, host-only session cookie is sent inside the
 * frame. There is no `SameSite=None` cookie, no partitioned cookie and no CORS for Rock: the framed
 * page is idk's own origin, so its API calls are same-origin. Sign-in always happens in a
 * top-level window, because the sign-in provider refuses to be framed.
 */

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

/** An exact origin, `https:` (or `http:` for a local host only), with no path, query or fragment. */
export function parseOrigin(raw: string, what: string, allowLocal: boolean): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new TypeError(`${what} must be an absolute origin.`);
  }
  const local = LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== 'https:' && !(allowLocal && local && url.protocol === 'http:')) {
    throw new TypeError(`${what} must use https.`);
  }
  if (url.origin !== raw || url.username !== '' || url.password !== '') {
    throw new TypeError(`${what} must be an origin only, with no path, query, fragment or credentials.`);
  }
  return url.origin;
}

export interface WebPolicyOptions {
  readonly environment: GrantEnvironment;
  /** idk's own origin, for example `https://idk-preview.example.test`. */
  readonly serviceOrigin: string;
  /** Rock origins allowed to frame idk. Empty: idk may not be framed at all. */
  readonly embedOrigins?: readonly string[];
}

export interface WebPolicy {
  readonly serviceOrigin: string;
  /** Headers for every idk response: who may frame it, no sniffing, no referrer leaks. */
  readonly headers: Readonly<Record<string, string>>;
  /** `null` when the request may proceed; otherwise the 403 to answer with. */
  checkOrigin(request: Request): Response | null;
  /** A same-origin path to return to after sign-in, or `/`. Never another origin. */
  returnPath(raw: string | null): string;
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function createWebPolicy(options: WebPolicyOptions): WebPolicy {
  const serviceOrigin = parseOrigin(options.serviceOrigin, 'The idk service origin', options.environment === 'preview');
  const embedOrigins = [...new Set((options.embedOrigins ?? []).map((origin) =>
    parseOrigin(origin, 'A Rock embed origin', false)))];
  if (embedOrigins.includes(serviceOrigin)) throw new TypeError('idk cannot be its own embed origin.');

  const headers = {
    'content-security-policy': `frame-ancestors ${embedOrigins.length === 0 ? "'none'" : embedOrigins.join(' ')}`,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'same-origin',
  };

  return {
    serviceOrigin,
    headers,
    checkOrigin(request) {
      if (request.method === 'OPTIONS') return forbidden();
      if (!UNSAFE.has(request.method)) return null;
      // A browser always sends Origin on an unsafe request. Absent or foreign is refused, Rock included.
      return request.headers.get('origin') === serviceOrigin ? null : forbidden();
    },
    returnPath(raw) {
      return safeReturnPath(raw, serviceOrigin);
    },
  };
}

function forbidden(): Response {
  return new Response(JSON.stringify({ error: 'origin_not_allowed' }), {
    status: 403,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/**
 * Accepts only a path on this origin: begins with one `/`, no scheme, no `//` or `/\` (which a
 * browser reads as another host), no control characters, and still on this origin once resolved.
 */
export function safeReturnPath(raw: string | null, serviceOrigin: string): string {
  if (raw === null || raw.length === 0 || raw.length > 1000) return '/';
  // eslint-disable-next-line no-control-regex
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\') || /[\u0000-\u001f\u007f]/.test(raw)) {
    return '/';
  }
  let resolved: URL;
  try {
    resolved = new URL(raw, serviceOrigin);
  } catch {
    return '/';
  }
  if (resolved.origin !== serviceOrigin) return '/';
  // Never bounce into the sign-in routes themselves.
  if (resolved.pathname.startsWith('/auth/')) return '/';
  return `${resolved.pathname}${resolved.search}${resolved.hash}`;
}

/** Adds the policy's headers to any response, for the integration owner to wrap the whole service. */
export function withHeaders(response: Response, headers: Readonly<Record<string, string>>): Response {
  const merged = new Headers(response.headers);
  for (const [name, value] of Object.entries(headers)) merged.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: merged });
}
