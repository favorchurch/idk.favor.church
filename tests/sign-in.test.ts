import { generateKeyPair, SignJWT, type CryptoKey } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { createAuth0SignInProvider, createAuth0StaffIdentityVerifier, ROCK_CLAIMS } from '../src/adapters/auth0/index.js';
import type { SignInProvider, InternalRockAccess } from '../src/ports/sign-in.js';
import { createService, createSessions, SESSION_COOKIE, SIGN_IN_COOKIE } from '../src/service/index.js';
import { InMemoryStateStore } from '../src/testing/in-memory-state-store.js';

// Invented tenant, client, origins, subject and Rock person. Keys are generated per run.
const DOMAIN = 'tenant.example.test';
const AUDIENCE = 'https://api.example.test';
const SERVICE = 'https://ask.example.test';
const PAGE = 'https://rock-page.example.test';
const SUBJECT = 'auth0|synthetic-subject-0002';
const NOW = Date.parse('2026-12-02T08:00:00Z');
const SECRET = 'synthetic-client-secret-7c1d';

let keys: { publicKey: CryptoKey; privateKey: CryptoKey };
beforeAll(async () => {
  keys = await generateKeyPair('RS256');
});

const accessToken = (overrides: Record<string, unknown> = {}) =>
  new SignJWT({
    iss: `https://${DOMAIN}/`,
    aud: AUDIENCE,
    sub: SUBJECT,
    iat: NOW / 1000 - 10,
    exp: NOW / 1000 + 3600,
    [ROCK_CLAIMS.personId]: 9001,
    [ROCK_CLAIMS.personFound]: true,
    [ROCK_CLAIMS.accountStatus]: 'active',
    [ROCK_CLAIMS.source]: 'preview',
    ...overrides,
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .sign(keys.privateKey);

const idToken = (sub = SUBJECT) =>
  new SignJWT({ sub, name: 'Alex Synthetic' }).setProtectedHeader({ alg: 'RS256' }).sign(keys.privateKey);

function provider(tokenBody: () => Promise<unknown>, sent: RequestInit[] = []): SignInProvider {
  return createAuth0SignInProvider({
    domain: DOMAIN,
    clientId: 'synthetic-client',
    clientSecret: SECRET,
    audience: AUDIENCE,
    verifier: createAuth0StaffIdentityVerifier({
      domain: DOMAIN,
      audience: AUDIENCE,
      expectedRockSource: 'preview',
      signingKeys: () => Promise.resolve(keys.publicKey),
      now: () => new Date(NOW),
    }),
    transport: async (_url, init) => {
      sent.push(init);
      return new Response(JSON.stringify(await tokenBody()), { status: 200 });
    },
  });
}

function setup(signIn: SignInProvider, access: InternalRockAccess = { canSeeInternalRock: () => Promise.resolve(true) }) {
  const store = new InMemoryStateStore(() => NOW);
  let n = 0;
  const sessions = createSessions({
    store,
    signIn,
    access,
    serviceOrigin: SERVICE,
    pageOrigin: PAGE,
    now: () => NOW,
    random: (bytes) => Buffer.alloc(bytes, (n += 1)),
  });
  const handler = createService({ environment: 'test', modelMode: 'mock', routes: sessions.routes });
  return { store, sessions, handler };
}

async function signInThrough(setupResult: ReturnType<typeof setup>, returnTo = `${PAGE}/ask-rock`) {
  const login = await setupResult.handler(new Request(`${SERVICE}/v1/auth/login?returnTo=${encodeURIComponent(returnTo)}`));
  const authorize = new URL(login.headers.get('location') ?? '');
  const state = authorize.searchParams.get('state') ?? '';
  // The browser carries the sign-in cookie back, as a real one would.
  const signInCookie = login.headers.getSetCookie()[0]?.split(';')[0] ?? '';
  const callback = await setupResult.handler(
    new Request(`${SERVICE}/v1/auth/callback?code=synthetic-code&state=${state}`, { headers: { cookie: signInCookie } }),
  );
  const sessionCookie = callback.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`)) ?? '';
  return { login, authorize, callback, state, signInCookie, sessionCookie };
}

const withCookie = (cookieHeader: string | null) =>
  new Request(`${SERVICE}/v1/ask-rock/readiness`, { headers: cookieHeader === null ? {} : { cookie: cookieHeader } });

describe('signing in on the service host', () => {
  it('asks Auth0 for the password again only when a fresh sign-in is asked for', () => {
    const p = provider(() => Promise.resolve({}));
    const base = { state: 'synthetic-state', codeChallenge: 'synthetic-challenge', redirectUri: `${SERVICE}/v1/auth/callback` };
    expect(new URL(p.authorizeUrl(base)).searchParams.has('prompt')).toBe(false);
    expect(new URL(p.authorizeUrl({ ...base, fresh: true })).searchParams.get('prompt')).toBe('login');
  });

  it('sends the browser to the tenant with PKCE, the audience and this service’s callback', async () => {
    const { authorize } = await signInThrough(setup(provider(async () => ({ access_token: await accessToken() }))));
    expect(authorize.origin).toBe(`https://${DOMAIN}`);
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorize.searchParams.get('redirect_uri')).toBe(`${SERVICE}/v1/auth/callback`);
    expect(authorize.searchParams.get('audience')).toBe(AUDIENCE);
    expect(authorize.toString()).not.toContain(SECRET);
  });

  it('sets a host-only, script-proof, same-site cookie and returns to the Rock page', async () => {
    const s = setup(provider(async () => ({ access_token: await accessToken(), id_token: await idToken() })));
    const { callback } = await signInThrough(s);
    expect(callback.status).toBe(302);
    expect(callback.headers.get('location')).toBe(`${PAGE}/ask-rock`);
    const cookie = callback.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`)) ?? '';
    expect(callback.headers.getSetCookie()).toContain(`${SIGN_IN_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
    expect(cookie).toMatch(new RegExp(`^${SESSION_COOKIE}=[A-Za-z0-9_-]+; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=3600$`));
    const caller = await s.sessions.identify(withCookie(cookie.split(';')[0] ?? ''));
    expect(caller).toEqual({ kind: 'internal', viewer: { rockPersonId: '9001', displayName: 'Alex Synthetic' } });
  });

  it('never returns to a page off the Rock origin', async () => {
    const s = setup(provider(async () => ({ access_token: await accessToken() })));
    const { callback } = await signInThrough(s, 'https://elsewhere.example.test/steal');
    expect(callback.headers.get('location')).toBe(`${PAGE}/`);
  });

  it('refuses a callback finished in a browser that did not start the sign-in (login CSRF)', async () => {
    const s = setup(provider(async () => ({ access_token: await accessToken() })));
    const login = await s.handler(new Request(`${SERVICE}/v1/auth/login`));
    const state = new URL(login.headers.get('location') ?? '').searchParams.get('state') ?? '';
    // Someone else's browser opens the link: it has no sign-in cookie, or a different one.
    for (const cookie of [null, `${SIGN_IN_COOKIE}=${'b'.repeat(43)}`]) {
      const response = await s.handler(
        new Request(`${SERVICE}/v1/auth/callback?code=synthetic-code&state=${state}`, {
          headers: cookie === null ? {} : { cookie },
        }),
      );
      expect(response.status).toBe(400);
      expect(response.headers.getSetCookie().some((c) => c.startsWith(`${SESSION_COOKIE}=`))).toBe(false);
    }
  });

  it('accepts each sign-in state once', async () => {
    const s = setup(provider(async () => ({ access_token: await accessToken() })));
    const { state, signInCookie } = await signInThrough(s);
    const replay = await s.handler(
      new Request(`${SERVICE}/v1/auth/callback?code=synthetic-code&state=${state}`, { headers: { cookie: signInCookie } }),
    );
    expect(replay.status).toBe(400);
  });

  it('lets only one of two callbacks racing on the same state sign in', async () => {
    const s = setup(provider(async () => ({ access_token: await accessToken() })));
    const login = await s.handler(new Request(`${SERVICE}/v1/auth/login`));
    const state = new URL(login.headers.get('location') ?? '').searchParams.get('state') ?? '';
    const signInCookie = login.headers.getSetCookie()[0]?.split(';')[0] ?? '';
    const finish = () =>
      s.handler(new Request(`${SERVICE}/v1/auth/callback?code=synthetic-code&state=${state}`, { headers: { cookie: signInCookie } }));
    const both = await Promise.all([finish(), finish()]);
    const signedIn = both.filter((r) => r.headers.getSetCookie().some((c) => c.startsWith(`${SESSION_COOKIE}=`) && !c.includes('Max-Age=0')));
    expect(signedIn).toHaveLength(1);
    const refused = both.find((r) => r.status === 400);
    expect(refused?.headers.getSetCookie()).toContain(`${SIGN_IN_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  });

  it('treats a stored session that is not JSON as signed out, not as an error', async () => {
    const s = setup(provider(async () => ({ access_token: await accessToken() })));
    const id = 'c'.repeat(43);
    await s.store.set(`session:${id}`, 'not json', { ttlSeconds: 60 });
    expect(await s.sessions.identify(withCookie(`${SESSION_COOKIE}=${id}`))).toEqual({ kind: 'anonymous' });
  });

  it('refuses a token for another Rock instance, and makes no session', async () => {
    const s = setup(provider(async () => ({ access_token: await accessToken({ [ROCK_CLAIMS.source]: 'production' }) })));
    const { callback } = await signInThrough(s);
    expect(callback.status).toBe(401);
    // No session; only the spent sign-in cookie is cleared.
    expect(callback.headers.getSetCookie()).toEqual([`${SIGN_IN_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`]);
  });

  it('ignores a display name from an ID token for someone else', async () => {
    const s = setup(provider(async () => ({ access_token: await accessToken(), id_token: await idToken('auth0|someone-else') })));
    const cookie = (await signInThrough(s)).sessionCookie.split(';')[0] ?? '';
    expect(await s.sessions.identify(withCookie(cookie))).toMatchObject({ viewer: { displayName: 'Signed in' } });
  });

  it('keeps the client secret out of everything but the token request body', async () => {
    const sent: RequestInit[] = [];
    const s = setup(provider(async () => ({ access_token: await accessToken() }), sent));
    const { login, callback } = await signInThrough(s);
    expect(String(sent[0]?.body)).toContain(SECRET);
    // The secret is never carried on to another address by a redirect.
    expect(sent[0]?.redirect).toBe('error');
    for (const response of [login, callback]) {
      expect(JSON.stringify([...response.headers.entries()])).not.toContain(SECRET);
    }
  });
});

describe('who a request is from', () => {
  it('is anonymous with no cookie, a made-up cookie, or after signing out', async () => {
    const s = setup(provider(async () => ({ access_token: await accessToken() })));
    expect(await s.sessions.identify(withCookie(null))).toEqual({ kind: 'anonymous' });
    expect(await s.sessions.identify(withCookie(`${SESSION_COOKIE}=${'a'.repeat(43)}`))).toEqual({ kind: 'anonymous' });
    const cookie = (await signInThrough(s)).sessionCookie.split(';')[0] ?? '';
    const out = await s.handler(
      new Request(`${SERVICE}/v1/auth/logout`, { method: 'POST', headers: { cookie, origin: PAGE } }),
    );
    expect(out.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(await s.sessions.identify(withCookie(cookie))).toEqual({ kind: 'anonymous' });
  });

  it('loses access the moment Rock says they cannot see internal Rock, whatever the session holds', async () => {
    let allowed = true;
    const s = setup(provider(async () => ({ access_token: await accessToken() })), { canSeeInternalRock: () => Promise.resolve(allowed) });
    const cookie = (await signInThrough(s)).sessionCookie.split(';')[0] ?? '';
    expect((await s.sessions.identify(withCookie(cookie))).kind).toBe('internal');
    allowed = false;
    expect((await s.sessions.identify(withCookie(cookie))).kind).toBe('no_internal_access');
  });
});
