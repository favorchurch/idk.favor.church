import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { personIdFor } from '../../../domain/idk/authorization.js';
import type { GrantEnvironment } from '../../../ports/idk/identity.js';
import type { PeopleNames } from '../../../ports/idk/people.js';
import type { SignInProvider } from '../../../ports/sign-in.js';
import type { StateStore } from '../../../ports/state-store.js';
import type { WebPolicy } from './web-policy.js';

/**
 * Person sessions on idk's own host: Auth0's code flow with PKCE (PR 43's provider, unchanged),
 * then a random session id in a host-only, script-proof, `SameSite=Lax` cookie. The store holds a
 * hash of the id, never the id. A session is bound to the environment that issued it, and lasts no
 * longer than the sign-in proof or eight hours.
 *
 * Separate from Ask Rock's `__Host-ri_session` and its `/v1/auth/*` routes, which are untouched.
 */
export const IDK_SESSION_COOKIE = '__Host-idk_session';
export const IDK_SIGN_IN_COOKIE = '__Host-idk_signin';
const MAX_SESSION_SECONDS = 8 * 60 * 60;
const SIGN_IN_SECONDS = 10 * 60;
const SESSION_ID = /^[A-Za-z0-9_-]{43}$/;

const SessionRecord = z.object({
  v: z.literal(1),
  environment: z.enum(['preview', 'production']),
  rockPersonId: z.string().regex(/^[1-9][0-9]{0,9}$/),
  displayName: z.string().min(1).max(120),
  expiresAt: z.number(),
}).strict();
export type SessionRecord = z.infer<typeof SessionRecord>;

const PendingRecord = z.object({
  environment: z.enum(['preview', 'production']),
  verifier: z.string().min(43),
  returnTo: z.string().startsWith('/'),
}).strict();

export interface SessionOptions {
  readonly environment: GrantEnvironment;
  readonly store: StateStore;
  readonly signIn: SignInProvider;
  readonly policy: WebPolicy;
  readonly now: () => number;
  readonly random?: (bytes: number) => Buffer;
  /** Where the name a person signed in with is recorded, for bylines. Absent: not recorded. */
  readonly names?: PeopleNames;
}

export interface PersonSessions {
  /** The live session on this request, for this environment, or null. Never throws. */
  read(request: Request): Promise<SessionRecord | null>;
  signIn(request: Request): Promise<Response>;
  callback(request: Request): Promise<Response>;
  signOut(request: Request): Promise<Response>;
}

const hash = (value: string) => createHash('sha256').update(value).digest('base64url');

export function cookieValue(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (header === null) return null;
  let found: string | null = null;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) {
      // Two cookies of the same name mean something planted one. Trust neither.
      if (found !== null) return null;
      found = rest.join('=');
    }
  }
  return found;
}

function json(status: number, body: unknown, cookies: readonly string[] = []): Response {
  const headers = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(JSON.stringify(body), { status, headers });
}

function redirect(location: string, cookies: readonly string[]): Response {
  const headers = new Headers({ location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(null, { status: 302, headers });
}

const cookie = (name: string, value: string, seconds: number) =>
  `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${String(seconds)}`;
const clear = (name: string) => cookie(name, '', 0);

export function createPersonSessions(options: SessionOptions): PersonSessions {
  const random = options.random ?? randomBytes;
  const token = (bytes: number) => random(bytes).toString('base64url');
  const redirectUri = `${options.policy.serviceOrigin}/auth/callback`;
  const sessionKey = (id: string) => `idk:session:${options.environment}:${hash(id)}`;
  const pendingKey = (state: string) => `idk:sign-in:${options.environment}:${hash(state)}`;
  const failed = (status: number) => json(status, { error: 'sign_in_failed' }, [clear(IDK_SIGN_IN_COOKIE)]);

  return {
    async read(request) {
      const id = cookieValue(request, IDK_SESSION_COOKIE);
      if (id === null || !SESSION_ID.test(id)) return null;
      try {
        const raw = await options.store.get(sessionKey(id));
        if (raw === null) return null;
        const parsed = SessionRecord.safeParse(JSON.parse(raw));
        if (!parsed.success) return null;
        // A session from another environment never works here, whatever store it was found in.
        if (parsed.data.environment !== options.environment || parsed.data.expiresAt <= options.now()) return null;
        return parsed.data;
      } catch {
        return null;
      }
    },

    async signIn(request) {
      const state = token(32);
      const verifier = token(32);
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      const returnTo = options.policy.returnPath(new URL(request.url).searchParams.get('return'));
      try {
        await options.store.set(pendingKey(state), JSON.stringify({ environment: options.environment, verifier, returnTo }),
          { ttlSeconds: SIGN_IN_SECONDS });
      } catch {
        return json(503, { error: 'unavailable' });
      }
      return redirect(options.signIn.authorizeUrl({ state, codeChallenge: challenge, redirectUri }), [
        cookie(IDK_SIGN_IN_COOKIE, hash(state), SIGN_IN_SECONDS),
      ]);
    },

    async callback(request) {
      const params = new URL(request.url).searchParams;
      const state = params.get('state');
      const code = params.get('code');
      if (state === null || code === null || state.length > 200 || code.length > 2000) return failed(400);
      // Only the browser that started this sign-in may finish it (login CSRF).
      if (cookieValue(request, IDK_SIGN_IN_COOKIE) !== hash(state)) return failed(400);
      let pending: z.infer<typeof PendingRecord>;
      try {
        const key = pendingKey(state);
        const raw = await options.store.get(key);
        if (raw === null) return failed(400);
        // One use only: of any number of callbacks carrying this state, exactly one consumes it, and
        // a replayed callback finds nothing.
        if (!await options.store.applyIfUnchanged({ expect: [{ key, value: raw }], write: [{ key, value: null }] })) return failed(400);
        const parsed = PendingRecord.safeParse(JSON.parse(raw));
        if (!parsed.success || parsed.data.environment !== options.environment) return failed(400);
        pending = parsed.data;
      } catch {
        return failed(400);
      }
      const result = await options.signIn.exchange({ code, codeVerifier: pending.verifier, redirectUri })
        .catch(() => ({ ok: false as const }));
      if (!result.ok) return failed(401);

      const now = options.now();
      const expiresAt = Math.min(result.identity.expiresAt.getTime(), now + MAX_SESSION_SECONDS * 1000);
      const seconds = Math.floor((expiresAt - now) / 1000);
      if (seconds <= 0) return failed(401);
      const id = token(32);
      const signedInAs = result.displayName.trim().slice(0, 120);
      const record: SessionRecord = {
        v: 1,
        environment: options.environment,
        rockPersonId: result.identity.rockPersonId,
        displayName: signedInAs || 'Signed in',
        expiresAt,
      };
      try {
        await options.store.set(sessionKey(id), JSON.stringify(SessionRecord.parse(record)), { ttlSeconds: seconds });
      } catch {
        return json(503, { error: 'unavailable' }, [clear(IDK_SIGN_IN_COOKIE)]);
      }
      // The name goes to the directory as this person, for bylines. Never a reason to refuse sign-in.
      const names = options.names;
      if (names !== undefined && signedInAs !== '') {
        await Promise.resolve()
          .then(() => names.record(personIdFor(options.environment, record.rockPersonId), signedInAs))
          .catch(() => undefined);
      }
      // Same origin, by construction: the path was checked when sign-in started.
      return redirect(`${options.policy.serviceOrigin}${pending.returnTo}`, [
        cookie(IDK_SESSION_COOKIE, id, seconds),
        clear(IDK_SIGN_IN_COOKIE),
      ]);
    },

    async signOut(request) {
      const id = cookieValue(request, IDK_SESSION_COOKIE);
      if (id !== null && SESSION_ID.test(id)) {
        try {
          await options.store.delete(sessionKey(id));
        } catch {
          // The cookie is still cleared below; the stored session expires on its own.
          return json(503, { error: 'unavailable' }, [clear(IDK_SESSION_COOKIE)]);
        }
      }
      return json(200, { signedOut: true }, [clear(IDK_SESSION_COOKIE)]);
    },
  };
}
