import { generateKeyPair, SignJWT, type CryptoKey } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { createAuth0SignInProvider, createAuth0StaffIdentityVerifier, ROCK_CLAIMS } from '../src/adapters/auth0/index.js';
import type { SignInProvider, InternalRockAccess } from '../src/ports/sign-in.js';
import { createService, createSessions, SESSION_COOKIE } from '../src/service/index.js';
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
  const callback = await setupResult.handler(new Request(`${SERVICE}/v1/auth/callback?code=synthetic-code&state=${state}`));
  return { login, authorize, callback, state };
}

const withCookie = (cookieHeader: string | null) =>
  new Request(`${SERVICE}/v1/ask-rock/readiness`, { headers: cookieHeader === null ? {} : { cookie: cookieHeader } });

describe('signing in on the service host', () => {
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
    const cookie = callback.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(new RegExp(`^${SESSION_COOKIE}=[A-Za-z0-9_-]+; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=3600$`));
    const caller = await s.sessions.identify(withCookie(cookie.split(';')[0] ?? ''));
    expect(caller).toEqual({ kind: 'internal', viewer: { rockPersonId: '9001', displayName: 'Alex Synthetic' } });
  });

  it('never returns to a page off the Rock origin', async () => {
    const s = setup(provider(async () => ({ access_token: await accessToken() })));
    const { callback } = await signInThrough(s, 'https://elsewhere.example.test/steal');
    expect(callback.headers.get('location')).toBe(`${PAGE}/`);
  });

  it('accepts each sign-in state once', async () => {
    const s = setup(provider(async () => ({ access_token: await accessToken() })));
    const { state } = await signInThrough(s);
    const replay = await s.handler(new Request(`${SERVICE}/v1/auth/callback?code=synthetic-code&state=${state}`));
    expect(replay.status).toBe(400);
  });

  it('refuses a token for another Rock instance, and makes no session', async () => {
    const s = setup(provider(async () => ({ access_token: await accessToken({ [ROCK_CLAIMS.source]: 'production' }) })));
    const { callback } = await signInThrough(s);
    expect(callback.status).toBe(401);
    expect(callback.headers.get('set-cookie')).toBeNull();
  });

  it('ignores a display name from an ID token for someone else', async () => {
    const s = setup(provider(async () => ({ access_token: await accessToken(), id_token: await idToken('auth0|someone-else') })));
    const cookie = (await signInThrough(s)).callback.headers.get('set-cookie')?.split(';')[0] ?? '';
    expect(await s.sessions.identify(withCookie(cookie))).toMatchObject({ viewer: { displayName: 'Signed in' } });
  });

  it('keeps the client secret out of everything but the token request body', async () => {
    const sent: RequestInit[] = [];
    const s = setup(provider(async () => ({ access_token: await accessToken() }), sent));
    const { login, callback } = await signInThrough(s);
    expect(String(sent[0]?.body)).toContain(SECRET);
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
    const cookie = (await signInThrough(s)).callback.headers.get('set-cookie')?.split(';')[0] ?? '';
    const out = await s.handler(
      new Request(`${SERVICE}/v1/auth/logout`, { method: 'POST', headers: { cookie, origin: PAGE } }),
    );
    expect(out.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(await s.sessions.identify(withCookie(cookie))).toEqual({ kind: 'anonymous' });
  });

  it('loses access the moment Rock says they cannot see internal Rock, whatever the session holds', async () => {
    let allowed = true;
    const s = setup(provider(async () => ({ access_token: await accessToken() })), { canSeeInternalRock: () => Promise.resolve(allowed) });
    const cookie = (await signInThrough(s)).callback.headers.get('set-cookie')?.split(';')[0] ?? '';
    expect((await s.sessions.identify(withCookie(cookie))).kind).toBe('internal');
    allowed = false;
    expect((await s.sessions.identify(withCookie(cookie))).kind).toBe('no_internal_access');
  });
});
