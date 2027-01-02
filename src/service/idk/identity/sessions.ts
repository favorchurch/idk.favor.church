import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { personIdFor } from '../../../domain/idk/authorization.js';
import type { GrantEnvironment } from '../../../ports/idk/identity.js';
import type { PeopleNames } from '../../../ports/idk/people.js';
import type { SignInProvider } from '../../../ports/sign-in.js';
import { StateStoreUnavailableError, type StateStore } from '../../../ports/state-store.js';
import { cleanName } from '../people.js';
import type { WebPolicy } from './web-policy.js';

/**
 * Person sessions on idk's own host: Auth0's code flow with PKCE (PR 43's provider, unchanged),
 * then a random session id in a host-only, script-proof, `SameSite=Lax` cookie. The store holds a
 * hash of the id, never the id. A session is bound to the environment that issued it. By default it
 * lasts no longer than the sign-in proof or eight hours. With `staySignedIn` (the Auth0 sign-in
 * people use every day) it lasts at most 400 days, with a rolling 90-day inactivity limit. What a
 * person may see is decided through Rock on subsequent requests, so removing someone's access
 * takes effect without waiting for the session to end.
 *
 * Separate from Ask Rock's `__Host-ri_session` and its `/v1/auth/*` routes, which are untouched.
 */
export const IDK_SESSION_COOKIE = '__Host-idk_session';
export const IDK_SIGN_IN_COOKIE = '__Host-idk_signin';
/**
 * Set when someone signs out. Signing out of idk does not sign the browser out of Auth0, so the next
 * sign-in on that browser asks Auth0 for the password again instead of reusing its sign-in. Cleared
 * once someone has signed in again.
 */
export const IDK_SIGNED_OUT_COOKIE = '__Host-idk_signed_out';
const SIGNED_OUT_SECONDS = 30 * 24 * 60 * 60;
const MAX_SESSION_SECONDS = 8 * 60 * 60;
/** The sign-in proof is a token that lives hours. It says who someone is when they sign in, not how long they stay. */
const STAY_SIGNED_IN_SECONDS = 400 * 24 * 60 * 60;
/** Migration 0030 allows the browser session to be held this long since its last renewal. */
export const BROWSER_SESSION_IDLE_SECONDS = 90 * 24 * 60 * 60;
const RENEW_WHEN_REMAINING_MS = (BROWSER_SESSION_IDLE_SECONDS - 24 * 60 * 60) * 1000;
/**
 * How long a started sign-in waits for its callback. A first sign-in can include verifying an email
 * and registering with Rock, which can take longer than ten minutes. The state is still single-use
 * and bound to the browser that started it.
 */
export const SIGN_IN_SECONDS = 30 * 60;
/** Why a sign-in did not finish, as the sign-in page is told. Nothing about the person or the request. */
export type SignInProblem = 'expired' | 'refused' | 'not-in-rock';
const SESSION_ID = /^[A-Za-z0-9_-]{43}$/;

const SessionRecord = z.object({
  v: z.literal(1),
  environment: z.enum(['preview', 'production']),
  rockPersonId: z.string().regex(/^[1-9][0-9]{0,9}$/),
  displayName: z.string().min(1).max(120),
  expiresAt: z.number(),
  /** Until when the store holds the entry, when that is sooner than `expiresAt`. */
  heldUntil: z.number().optional(),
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
  /** Keep a person signed in for about a year instead of for the sign-in proof or eight hours. */
  readonly staySignedIn?: boolean;
}

export interface PersonSessions {
  /** The live session on this request, for this environment, or null. Throws only StateStoreUnavailableError. */
  read(request: Request, options?: { renew?: boolean }): Promise<SessionRecord | null>;
  signIn(request: Request): Promise<Response>;
  callback(request: Request): Promise<Response>;
  signOut(request: Request, options?: { clearOnFailure?: boolean }): Promise<Response>;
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
  // A failed callback is a page a person lands on, not an API answer: send them back to the sign-in
  // page with one word saying what happened, never a raw error. No session is set. Mark the browser
  // for a fresh sign-in on account refusals so retrying asks Auth0 for an account instead of silently
  // looping on the same refused session.
  const failed = (problem: SignInProblem) =>
    redirect(`${options.policy.serviceOrigin}/?signin=${problem}`, [
      clear(IDK_SIGN_IN_COOKIE),
      ...(problem === 'expired' ? [] : [cookie(IDK_SIGNED_OUT_COOKIE, '1', SIGNED_OUT_SECONDS)]),
    ]);

  return {
    async read(request, { renew = true } = {}) {
      const id = cookieValue(request, IDK_SESSION_COOKIE);
      if (id === null || !SESSION_ID.test(id)) return null;
      try {
        const raw = await options.store.get(sessionKey(id));
        if (raw === null) return null;
        const parsed = SessionRecord.safeParse(JSON.parse(raw));
        if (!parsed.success) return null;
        // A session from another environment never works here, whatever store it was found in.
        const now = options.now();
        const { expiresAt, heldUntil: held = expiresAt } = parsed.data;
        if (parsed.data.environment !== options.environment || expiresAt <= now || held <= now) return null;
        // A day of the rolling window has elapsed. This also picks up live legacy rows that were
        // last held for one day. A short session has no hold separate from its absolute expiry.
        if (renew && options.staySignedIn === true && expiresAt > held && held - now <= RENEW_WHEN_REMAINING_MS) {
          const heldUntil = Math.min(expiresAt, now + BROWSER_SESSION_IDLE_SECONDS * 1000);
          const ttlSeconds = Math.floor((heldUntil - now) / 1000);
          // Only if the entry is still this one: a sign-out meanwhile is never undone.
          if (ttlSeconds > 0) {
            await options.store.applyIfUnchanged({
              expect: [{ key: sessionKey(id), value: raw }],
              write: [{ key: sessionKey(id), value: JSON.stringify({ ...parsed.data, heldUntil }), ttlSeconds }],
            }).catch(() => false);
          }
        }
        return parsed.data;
      } catch (error) {
        // An outage is not "signed out": the caller answers it as unavailable, so a blip in the
        // store never sends everyone round a sign-in that would fail too.
        if (error instanceof StateStoreUnavailableError) throw error;
        return null;
      }
    },

    async signIn(request) {
      const state = token(32);
      const verifier = token(32);
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      const params = new URL(request.url).searchParams;
      const returnTo = options.policy.returnPath(params.get('return'));
      try {
        await options.store.set(pendingKey(state), JSON.stringify({ environment: options.environment, verifier, returnTo }),
          { ttlSeconds: SIGN_IN_SECONDS });
      } catch {
        return json(503, { error: 'unavailable' });
      }
      const fresh = cookieValue(request, IDK_SIGNED_OUT_COOKIE) === '1' || params.get('fresh') === '1';
      return redirect(options.signIn.authorizeUrl({ state, codeChallenge: challenge, redirectUri, fresh }), [
        cookie(IDK_SIGN_IN_COOKIE, hash(state), SIGN_IN_SECONDS),
      ]);
    },

    async callback(request) {
      const params = new URL(request.url).searchParams;
      const state = params.get('state');
      const code = params.get('code');
      // Auth0 itself declined (for example, the person cancelled or a rule refused them).
      if (params.has('error')) return failed('refused');
      if (state === null || code === null || state.length > 200 || code.length > 2000) return failed('expired');
      // Only the browser that started this sign-in may finish it (login CSRF). An expired sign-in
      // cookie lands here too, which is what a slow first registration looks like.
      if (cookieValue(request, IDK_SIGN_IN_COOKIE) !== hash(state)) return failed('expired');
      let pending: z.infer<typeof PendingRecord>;
      try {
        const key = pendingKey(state);
        const raw = await options.store.get(key);
        if (raw === null) return failed('expired');
        // One use only: of any number of callbacks carrying this state, exactly one consumes it, and
        // a replayed callback finds nothing.
        if (!await options.store.applyIfUnchanged({ expect: [{ key, value: raw }], write: [{ key, value: null }] })) return failed('expired');
        const parsed = PendingRecord.safeParse(JSON.parse(raw));
        if (!parsed.success || parsed.data.environment !== options.environment) return failed('expired');
        pending = parsed.data;
      } catch {
        return failed('expired');
      }
      const result = await options.signIn.exchange({ code, codeVerifier: pending.verifier, redirectUri })
        .catch(() => ({ ok: false as const }));
      // Only a token with no Rock person on it (as for someone Rock cannot match yet) is told to fix
      // their Rock record. Every other failure gets the general message.
      if (!result.ok) return failed('reason' in result && result.reason === 'missing-rock-person' ? 'not-in-rock' : 'refused');

      const now = options.now();
      const expiresAt = options.staySignedIn === true
        ? now + STAY_SIGNED_IN_SECONDS * 1000
        : Math.min(result.identity.expiresAt.getTime(), now + MAX_SESSION_SECONDS * 1000);
      const seconds = Math.floor((expiresAt - now) / 1000);
      if (seconds <= 0) return failed('refused');
      const heldSeconds = options.staySignedIn === true ? Math.min(seconds, BROWSER_SESSION_IDLE_SECONDS) : seconds;
      const id = token(32);
      // Shown as the byline everywhere, so the same rules as the names directory.
      const signedInAs = cleanName(result.displayName);
      const record: SessionRecord = {
        v: 1,
        environment: options.environment,
        rockPersonId: result.identity.rockPersonId,
        displayName: signedInAs || 'Signed in',
        expiresAt,
        ...(heldSeconds < seconds ? { heldUntil: now + heldSeconds * 1000 } : {}),
      };
      try {
        await options.store.set(sessionKey(id), JSON.stringify(SessionRecord.parse(record)), { ttlSeconds: heldSeconds });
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
        ...(cookieValue(request, IDK_SIGNED_OUT_COOKIE) === null ? [] : [clear(IDK_SIGNED_OUT_COOKIE)]),
      ]);
    },

    async signOut(request, { clearOnFailure = false } = {}) {
      const cookies = [clear(IDK_SESSION_COOKIE), cookie(IDK_SIGNED_OUT_COOKIE, '1', SIGNED_OUT_SECONDS)];
      const id = cookieValue(request, IDK_SESSION_COOKIE);
      if (id !== null && SESSION_ID.test(id)) {
        try {
          await options.store.delete(sessionKey(id));
        } catch {
          // An explicit sign-out needs the cookie to retry deletion. A switch to the scoped
          // publisher browser clears it locally even when the stored session cannot be removed.
          return json(503, { error: 'unavailable' }, clearOnFailure ? cookies : []);
        }
      }
      return json(200, { signedOut: true }, cookies);
    },
  };
}
