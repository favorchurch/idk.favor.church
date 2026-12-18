import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { SignInProvider, InternalRockAccess } from '../ports/sign-in.js';
import type { StateStore } from '../ports/state-store.js';
import type { AskRockCaller } from './ask-rock/dependencies.js';
import { jsonResponse, type RouteDefinition } from './router.js';

/**
 * Sign-in on this service's own host, and the session cookie that follows
 * (decision 5A). The cookie is `__Host-` prefixed, `HttpOnly`, `Secure` and
 * `SameSite=Lax`: sent by a Rock page on the same site, never readable by
 * script, never sent to another host. It holds only a random session ID; who
 * the person is stays in the store.
 */
export const SESSION_COOKIE = '__Host-ri_session';
/**
 * Binds a sign-in to the browser that started it. Without it, anyone could
 * start a sign-in as themselves and send someone else the callback link,
 * signing that person in as the sender (login CSRF). Holds only a hash of the
 * state; lasts as long as the sign-in may take.
 */
export const SIGN_IN_COOKIE = '__Host-ri_signin';

/** A session never outlives the sign-in proof, and never lasts longer than this. */
const MAX_SESSION_SECONDS = 8 * 60 * 60;
/** Time allowed between leaving for sign-in and coming back. */
const SIGN_IN_SECONDS = 10 * 60;

const SessionSchema = z
  .object({ rockPersonId: z.string().min(1), displayName: z.string().min(1).max(120), expiresAt: z.number() })
  .strict();
const PendingSchema = z.object({ verifier: z.string().min(43), returnTo: z.string() }).strict();

export interface SessionOptions {
  readonly store: StateStore;
  readonly signIn: SignInProvider;
  readonly access: InternalRockAccess;
  /** This service's own origin, for example `https://ask-preview.example.test`. */
  readonly serviceOrigin: string;
  /** The Rock page's origin. Sign-in returns only to a page there. */
  readonly pageOrigin: string;
  readonly now?: () => number;
  readonly random?: (bytes: number) => Buffer;
}

export interface Sessions {
  readonly routes: RouteDefinition[];
  /** Who is calling, from the cookie. Internal-Rock access is asked fresh every time. */
  identify(request: Request): Promise<AskRockCaller>;
}

function cookieValue(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (header === null) return null;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return null;
}

function redirect(location: string, cookies: readonly string[] = []): Response {
  const headers = new Headers({ location, 'cache-control': 'no-store' });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(null, { status: 302, headers });
}

const stateHash = (state: string) => createHash('sha256').update(state).digest('base64url');
const clearSignInCookie = `${SIGN_IN_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export function createSessions(options: SessionOptions): Sessions {
  const now = options.now ?? Date.now;
  const random = options.random ?? randomBytes;
  const redirectUri = `${options.serviceOrigin}/v1/auth/callback`;
  const sessionKey = (id: string) => `session:${id}`;
  const pendingKey = (state: string) => `sign-in:${state}`;
  const token = (bytes: number) => random(bytes).toString('base64url');

  /** A return address must be a page on the Rock origin, so sign-in cannot be used to bounce anywhere else. */
  function safeReturn(raw: string | null): string {
    const fallback = `${options.pageOrigin}/`;
    if (raw === null) return fallback;
    try {
      const url = new URL(raw);
      return url.origin === options.pageOrigin ? url.toString() : fallback;
    } catch {
      return fallback;
    }
  }

  const parseJson = (raw: string): unknown => {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  };

  async function login(request: Request): Promise<Response> {
    const state = token(24);
    const verifier = token(32);
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const returnTo = safeReturn(new URL(request.url).searchParams.get('returnTo'));
    await options.store.set(pendingKey(state), JSON.stringify({ verifier, returnTo }), { ttlSeconds: SIGN_IN_SECONDS });
    return redirect(options.signIn.authorizeUrl({ state, codeChallenge: challenge, redirectUri }), [
      `${SIGN_IN_COOKIE}=${stateHash(state)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${String(SIGN_IN_SECONDS)}`,
    ]);
  }

  async function callback(request: Request): Promise<Response> {
    const params = new URL(request.url).searchParams;
    const state = params.get('state');
    const code = params.get('code');
    if (state === null || code === null || state.length > 200 || code.length > 2000) {
      return jsonResponse(400, { error: 'sign_in_failed' });
    }
    // Only the browser that started this sign-in may finish it.
    if (cookieValue(request, SIGN_IN_COOKIE) !== stateHash(state)) {
      return jsonResponse(400, { error: 'sign_in_failed' }, { 'set-cookie': clearSignInCookie });
    }
    const raw = await options.store.get(pendingKey(state));
    // One use only, taken atomically: of two callbacks racing on the same state, only one gets it.
    const taken =
      raw !== null &&
      (await options.store.applyIfUnchanged({ expect: [{ key: pendingKey(state), value: raw }], write: [{ key: pendingKey(state), value: null }] }));
    const pending = taken ? PendingSchema.safeParse(parseJson(raw)) : null;
    if (pending === null || !pending.success) {
      return jsonResponse(400, { error: 'sign_in_failed' }, { 'set-cookie': clearSignInCookie });
    }
    const result = await options.signIn.exchange({ code, codeVerifier: pending.data.verifier, redirectUri });
    if (!result.ok) {
      return jsonResponse(401, { error: 'sign_in_failed' }, { 'set-cookie': clearSignInCookie });
    }
    const id = token(32);
    const expiresAt = Math.min(result.identity.expiresAt.getTime(), now() + MAX_SESSION_SECONDS * 1000);
    const seconds = Math.floor((expiresAt - now()) / 1000);
    if (seconds <= 0) {
      return jsonResponse(401, { error: 'sign_in_failed' }, { 'set-cookie': clearSignInCookie });
    }
    await options.store.set(
      sessionKey(id),
      JSON.stringify({ rockPersonId: result.identity.rockPersonId, displayName: result.displayName.slice(0, 120), expiresAt }),
      { ttlSeconds: seconds },
    );
    return redirect(pending.data.returnTo, [
      `${SESSION_COOKIE}=${id}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${String(seconds)}`,
      clearSignInCookie,
    ]);
  }

  async function logout(request: Request): Promise<Response> {
    const id = cookieValue(request, SESSION_COOKIE);
    if (id !== null && /^[A-Za-z0-9_-]{20,100}$/.test(id)) {
      await options.store.delete(sessionKey(id));
    }
    return jsonResponse(200, { signedOut: true }, {
      'set-cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
    });
  }

  async function identify(request: Request): Promise<AskRockCaller> {
    const id = cookieValue(request, SESSION_COOKIE);
    if (id === null || !/^[A-Za-z0-9_-]{20,100}$/.test(id)) return { kind: 'anonymous' };
    const raw = await options.store.get(sessionKey(id));
    if (raw === null) return { kind: 'anonymous' };
    // A record that is not JSON is treated like no record, never as a crash.
    const session = SessionSchema.safeParse(parseJson(raw));
    if (!session.success || session.data.expiresAt <= now()) return { kind: 'anonymous' };
    if (!(await options.access.canSeeInternalRock(session.data.rockPersonId))) return { kind: 'no_internal_access' };
    return { kind: 'internal', viewer: { rockPersonId: session.data.rockPersonId, displayName: session.data.displayName } };
  }

  return {
    identify,
    routes: [
      { pattern: '/v1/auth/login', methods: { GET: login } },
      { pattern: '/v1/auth/callback', methods: { GET: callback } },
      { pattern: '/v1/auth/logout', cors: { allowedOrigin: options.pageOrigin }, methods: { POST: logout } },
    ],
  };
}
