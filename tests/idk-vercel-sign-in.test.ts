// Sign in with Vercel for idk's preview operators. Every client, subject, person and key here is
// synthetic; keys are generated per run and nothing reaches a network.
import { createHash } from 'node:crypto';
import { generateKeyPair, SignJWT, type CryptoKey } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createVercelSignIn,
  createVercelSignInFromEnv,
  parseVercelOperators,
  VERCEL_ISSUER,
  VERCEL_TOKEN_URL,
} from '../src/adapters/vercel/sign-in.js';
import type { SignInProvider } from '../src/ports/sign-in.js';
import { IDK_SESSION_COOKIE, IDK_SIGN_IN_COOKIE, createPersonSessions } from '../src/service/idk/identity/sessions.js';
import { createWebPolicy } from '../src/service/idk/identity/web-policy.js';
import { InMemoryStateStore } from '../src/testing/in-memory-state-store.js';

const CLIENT = 'cl_synthetic_client_01';
const SECRET = 'synthetic-client-secret-4b2e';
const OPERATOR = 'syntheticoperator0001';
const STRANGER = 'syntheticstranger0002';
const ORIGIN = 'https://idk-preview.example.test';
const NOW = Date.parse('2026-12-11T08:00:00Z');

let keys: { publicKey: CryptoKey; privateKey: CryptoKey };
let otherKeys: { publicKey: CryptoKey; privateKey: CryptoKey };
beforeAll(async () => {
  keys = await generateKeyPair('RS256');
  otherKeys = await generateKeyPair('RS256');
});

const idToken = (overrides: Record<string, unknown> = {}, signer = () => keys.privateKey) =>
  new SignJWT({
    iss: VERCEL_ISSUER,
    aud: CLIENT,
    sub: OPERATOR,
    iat: NOW / 1000 - 5,
    exp: NOW / 1000 + 3600,
    name: 'Sam Synthetic',
    preferred_username: 'samsynthetic',
    ...overrides,
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'v1' })
    .sign(signer());

interface Sent { url: string; init: RequestInit }

function provider(body: () => Promise<unknown>, sent: Sent[] = [], unlisted: string[] = [], status = 200): SignInProvider {
  return createVercelSignIn({
    clientId: CLIENT,
    clientSecret: SECRET,
    operators: new Map([[OPERATOR, '9001']]),
    signingKeys: () => Promise.resolve(keys.publicKey),
    now: () => new Date(NOW),
    onUnlisted: (subject) => unlisted.push(subject),
    transport: async (url, init) => {
      sent.push({ url, init });
      return new Response(JSON.stringify(await body()), { status });
    },
  });
}

const exchange = (p: SignInProvider) =>
  p.exchange({ code: 'synthetic-code', codeVerifier: 'v'.repeat(43), redirectUri: `${ORIGIN}/auth/callback` });

describe('Sign in with Vercel', () => {
  it('sends the browser to Vercel with PKCE S256, the state and only the openid profile scopes', () => {
    const url = new URL(provider(() => Promise.resolve({})).authorizeUrl({
      state: 'synthetic-state', codeChallenge: 'synthetic-challenge', redirectUri: `${ORIGIN}/auth/callback`,
    }));
    expect(`${url.origin}${url.pathname}`).toBe('https://vercel.com/oauth/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: CLIENT,
      redirect_uri: `${ORIGIN}/auth/callback`,
      scope: 'openid profile',
      state: 'synthetic-state',
      code_challenge: 'synthetic-challenge',
      code_challenge_method: 'S256',
    });
    expect(url.toString()).not.toContain(SECRET);
  });

  it('signs a listed operator in as their Rock person, with the token expiry and their name', async () => {
    const sent: Sent[] = [];
    const result = await exchange(provider(async () => ({ id_token: await idToken(), access_token: 'vca_synthetic' }), sent));
    expect(result).toEqual({
      ok: true,
      identity: { rockPersonId: '9001', subject: `vercel|${OPERATOR}`, expiresAt: new Date(NOW + 3600_000) },
      displayName: 'Sam Synthetic',
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe(VERCEL_TOKEN_URL);
    expect(sent[0]?.init.redirect).toBe('error');
    const form = new URLSearchParams(String(sent[0]?.init.body));
    expect(Object.fromEntries(form)).toEqual({
      grant_type: 'authorization_code',
      client_id: CLIENT,
      client_secret: SECRET,
      code: 'synthetic-code',
      code_verifier: 'v'.repeat(43),
      redirect_uri: `${ORIGIN}/auth/callback`,
    });
  });

  it('falls back to the username, then to a neutral name', async () => {
    const byUsername = await exchange(provider(async () => ({ id_token: await idToken({ name: undefined }) })));
    expect(byUsername.ok && byUsername.displayName).toBe('samsynthetic');
    const neutral = await exchange(provider(async () => ({ id_token: await idToken({ name: ' ', preferred_username: undefined }) })));
    expect(neutral.ok && neutral.displayName).toBe('Signed in');
  });

  it('refuses a proven Vercel account that is not listed, and reports only its subject', async () => {
    const unlisted: string[] = [];
    const result = await exchange(provider(async () => ({ id_token: await idToken({ sub: STRANGER }) }), [], unlisted));
    expect(result).toEqual({ ok: false, reason: 'missing-rock-person' });
    expect(unlisted).toEqual([STRANGER]);
  });

  it.each([
    ['another audience', { aud: 'cl_someone_else' }],
    ['another issuer', { iss: 'https://example.test' }],
    ['an expired token', { exp: NOW / 1000 - 1 }],
    ['a token from the future', { nbf: NOW / 1000 + 600 }],
  ])('refuses %s', async (_label, overrides) => {
    const unlisted: string[] = [];
    const result = await exchange(provider(async () => ({ id_token: await idToken(overrides) }), [], unlisted));
    expect(result.ok).toBe(false);
    expect(unlisted).toEqual([]);
  });

  it('refuses a token signed by any other key, and an unsigned one', async () => {
    const forged = await exchange(provider(async () => ({ id_token: await idToken({}, () => otherKeys.privateKey) })));
    expect(forged).toEqual({ ok: false, reason: 'verification-failed' });
    const header = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ iss: VERCEL_ISSUER, aud: CLIENT, sub: OPERATOR, exp: NOW / 1000 + 60 })).toString('base64url');
    const unsigned = await exchange(provider(() => Promise.resolve({ id_token: `${header}.${payload}.` })));
    expect(unsigned).toEqual({ ok: false, reason: 'verification-failed' });
  });

  it('fails closed when Vercel refuses the code or answers without an ID token, and never leaks the secret', async () => {
    const refused = await exchange(provider(() => Promise.resolve({ error: 'invalid_grant' }), [], [], 400));
    expect(refused).toEqual({ ok: false, reason: 'exchange-failed' });
    const noIdToken = await exchange(provider(() => Promise.resolve({ access_token: 'vca_synthetic' })));
    expect(noIdToken).toEqual({ ok: false, reason: 'exchange-failed' });
    const thrown = await exchange(provider(() => Promise.reject(new Error(`boom ${SECRET}`))));
    expect(JSON.stringify(thrown)).not.toContain(SECRET);
  });
});

describe('Sign in with Vercel configuration', () => {
  const full = { IDK_VERCEL_CLIENT_ID: CLIENT, IDK_VERCEL_CLIENT_SECRET: SECRET, IDK_VERCEL_OPERATORS: `${OPERATOR}=9001` };

  it('is off when nothing is set, and on for the preview when everything is', () => {
    expect(createVercelSignInFromEnv({}, 'preview', fetch)).toBeUndefined();
    expect(createVercelSignInFromEnv(full, 'preview', fetch)).toBeDefined();
  });

  it('is never available in production', () => {
    expect(() => createVercelSignInFromEnv(full, 'production', fetch)).toThrow(/preview only/);
  });

  it('names what is missing and never a value', () => {
    let message = '';
    try {
      createVercelSignInFromEnv({ IDK_VERCEL_CLIENT_SECRET: SECRET }, 'preview', fetch);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/IDK_VERCEL_CLIENT_ID, IDK_VERCEL_OPERATORS/);
    expect(message).not.toContain(SECRET);
  });

  it('reads subject=rockPersonId pairs and refuses anything else', () => {
    expect([...parseVercelOperators(` ${OPERATOR}=9001 , ${STRANGER}=405 `)]).toEqual([[OPERATOR, '9001'], [STRANGER, '405']]);
    for (const bad of [OPERATOR, `${OPERATOR}=0`, `${OPERATOR}=abc`, `a b=1`, `${OPERATOR}=1=2`, `${OPERATOR}=1,${OPERATOR}=2`]) {
      expect(() => parseVercelOperators(bad)).toThrow(TypeError);
    }
    expect(() => createVercelSignIn({ clientId: CLIENT, clientSecret: SECRET, operators: new Map(), transport: fetch }))
      .toThrow(/at least one operator/);
  });
});

describe('a idk preview session from Sign in with Vercel', () => {
  it('runs the whole code flow: sign-in, callback, a session bound to the listed Rock person', async () => {
    const sent: Sent[] = [];
    const store = new InMemoryStateStore();
    const sessions = createPersonSessions({
      environment: 'preview',
      store,
      signIn: provider(async () => ({ id_token: await idToken() }), sent),
      policy: createWebPolicy({ environment: 'preview', serviceOrigin: ORIGIN }),
      now: () => NOW,
    });

    const start = await sessions.signIn(new Request(`${ORIGIN}/auth/sign-in?return=/knowledge`));
    expect(start.status).toBe(302);
    const authorize = new URL(start.headers.get('location') ?? '');
    expect(authorize.host).toBe('vercel.com');
    const state = authorize.searchParams.get('state') ?? '';
    const signInCookie = `${IDK_SIGN_IN_COOKIE}=${createHash('sha256').update(state).digest('base64url')}`;

    const done = await sessions.callback(new Request(`${ORIGIN}/auth/callback?state=${state}&code=synthetic-code`, {
      headers: { cookie: signInCookie },
    }));
    expect(done.status).toBe(302);
    expect(done.headers.get('location')).toBe(`${ORIGIN}/knowledge`);
    // The PKCE verifier sent to Vercel is the one whose challenge went to the browser.
    const verifier = new URLSearchParams(String(sent[0]?.init.body)).get('code_verifier') ?? '';
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(authorize.searchParams.get('code_challenge'));

    const setCookie = done.headers.getSetCookie().find((c) => c.startsWith(`${IDK_SESSION_COOKIE}=`)) ?? '';
    // The session lasts as long as Vercel's proof (one hour), never the eight-hour ceiling.
    expect(setCookie).toContain('Max-Age=3600');
    const sessionCookie = setCookie.split(';')[0] ?? '';
    const session = await sessions.read(new Request(`${ORIGIN}/v1/me`, { headers: { cookie: sessionCookie } }));
    expect(session).toMatchObject({ environment: 'preview', rockPersonId: '9001', displayName: 'Sam Synthetic', expiresAt: NOW + 3600_000 });
  });
});
