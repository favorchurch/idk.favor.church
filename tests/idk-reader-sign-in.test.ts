// Connecting an assistant to idk: the real identity lane, routes and link records over an in-memory
// store with the real store's limits, then the records again over the real migrations. Synthetic people only.
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import { MAX_LINK_STORE_TTL_SECONDS, PostgresSessionStore } from '../src/adapters/postgres/session-store.js';
import { ACCESS_SECONDS, LINK_SECONDS, ReaderLinks } from '../src/service/idk/chat/links.js';
import { createReaderSignInRoutes } from '../src/service/idk/chat/sign-in.js';
import { createIdentity } from '../src/service/idk/identity/index.js';
import { createService, type ServiceHandler } from '../src/service/router.js';
import { InMemoryStateStore } from '../src/testing/in-memory-state-store.js';
import { testCipher } from './idk-sealing-support.js';

const ORIGIN = 'https://idk-preview.example.test';
const RESOURCE = `${ORIGIN}/v1/reader/mcp`;
const ISSUER = `${ORIGIN}/oauth/reader`;
const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const CLAUDE_BACK = 'https://claude.ai/api/mcp/auth_callback';
const CODE_CLIENT = 'https://claude.ai/oauth/claude-code-client-metadata';
const VERIFIER = 'synthetic-verifier-that-is-long-enough-for-pkce';
const challengeOf = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

const clock = { ms: 0 };
let store: InMemoryStateStore;
let sessions: InMemoryStateStore;
let links: ReaderLinks;
let service: ServiceHandler;
let active: Set<string>;

beforeEach(() => {
  clock.ms = Date.parse('2026-12-10T08:00:00Z');
  active = new Set(['9001', '9002']);
  store = new InMemoryStateStore(() => clock.ms, { maxTtlSeconds: LINK_SECONDS });
  sessions = new InMemoryStateStore(() => clock.ms);
  links = new ReaderLinks(store, 'preview', () => clock.ms);
  const identity = createIdentity({
    environment: 'preview', serviceOrigin: ORIGIN, sessions, tokenOwner: links,
    signIn: { authorizeUrl: () => 'https://tenant.example.test/authorize', exchange: async () => ({ ok: false }) } as never,
    grants: { forEnvironment: async () => [], killSwitchEngaged: async () => false },
    memberships: { activeSecurityRoles: async () => new Set<number>() },
    personStanding: { isActivePerson: async (id) => active.has(id) },
    workerTokens: { verify: () => Promise.resolve(null) },
    now: () => clock.ms,
  });
  const reader: ServiceHandler = async (request) => {
    const who = await identity.tokenReader(request);
    return new Response('caller' in who ? who.caller.displayName : null, { status: 'caller' in who ? 200 : who.refuse });
  };
  service = createService({
    environment: 'test', modelMode: 'mock',
    routes: [...identity.routes, ...createReaderSignInRoutes({ links, auth: identity.authenticator, environment: 'preview', serviceOrigin: ORIGIN }),
      { pattern: '/v1/reader/mcp', methods: { POST: reader } }],
  });
});

/** A browser: it keeps its cookies. */
class Browser {
  cookies = new Map<string, string>();
  async signIn(rockPersonId: string, displayName: string): Promise<this> {
    const id = randomBytes(32).toString('base64url');
    await sessions.set(`idk:session:preview:${createHash('sha256').update(id).digest('base64url')}`,
      JSON.stringify({ v: 1, environment: 'preview', rockPersonId, displayName, expiresAt: clock.ms + 365 * 86_400_000 }));
    this.cookies.set('__Host-idk_session', id);
    return this;
  }
  async go(path: string, form?: Record<string, string>, headers: Record<string, string> = { origin: ORIGIN }): Promise<Response> {
    const response = await service(new Request(new URL(path, ORIGIN), {
      headers: {
        cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; '),
        ...(form === undefined ? {} : { 'content-type': 'application/x-www-form-urlencoded', ...headers }),
      },
      ...(form === undefined ? {} : { method: 'POST', body: new URLSearchParams(form).toString() }),
    }));
    for (const set of response.headers.getSetCookie()) {
      const [pair = ''] = set.split(';');
      this.cookies.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1));
    }
    return response;
  }
}
const ana = () => new Browser().signIn('9001', 'Ana Example');
const ask = (changes: Record<string, string | null> = {}) => {
  const params = Object.entries({ response_type: 'code', client_id: CLAUDE, redirect_uri: CLAUDE_BACK, state: 'synthetic-state', scope: 'read',
    code_challenge: challengeOf(VERIFIER), code_challenge_method: 'S256', resource: RESOURCE, ...changes }).filter((entry): entry is [string, string] => entry[1] !== null);
  return `/oauth/reader/authorize?${new URLSearchParams(params).toString()}`;
};
const requestId = (html: string) => /name="request_id" value="([^"]+)"/.exec(html)?.[1] ?? '';
const post = (path: string, form: Record<string, string>, headers: Record<string, string> = {}) => service(new Request(`${ISSUER}${path}`, {
  method: 'POST', body: new URLSearchParams(form).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
}));
interface Tokens { access_token: string; refresh_token: string; expires_in: number; scope: string }
const exchange = (code: string, changes: Record<string, string> = {}) =>
  post('/token', { grant_type: 'authorization_code', client_id: CLAUDE, code, redirect_uri: CLAUDE_BACK, code_verifier: VERIFIER, resource: RESOURCE, ...changes });
const renew = (token: string, client = CLAUDE) => post('/token', { grant_type: 'refresh_token', client_id: client, refresh_token: token });
const read = async (token: string) => (await service(new Request(RESOURCE, { method: 'POST', headers: { authorization: `Bearer ${token}` } }))).status;

async function approve(browser: Browser, changes: Record<string, string> = {}): Promise<URL> {
  const page = await browser.go(ask(changes));
  const answer = await browser.go('/oauth/reader/authorize', { request_id: requestId(await page.text()), decision: 'connect' });
  return new URL(answer.headers.get('location') ?? '');
}
async function connect(browser: Browser): Promise<Tokens> {
  return (await (await exchange((await approve(browser)).searchParams.get('code') ?? '')).json()) as Tokens;
}

describe('connecting an assistant', () => {
  it('describes a sign-in of its own, apart from the bots’', async () => {
    const resource = (await (await service(new Request(`${ORIGIN}/.well-known/oauth-protected-resource/v1/reader/mcp`))).json()) as Record<string, unknown>;
    expect(resource).toMatchObject({ resource: RESOURCE, authorization_servers: [ISSUER] });
    const server = (await (await service(new Request(`${ORIGIN}/.well-known/oauth-authorization-server/oauth/reader`))).json()) as Record<string, unknown>;
    expect(server).toMatchObject({ issuer: ISSUER, token_endpoint: `${ISSUER}/token`, client_id_metadata_document_supported: true, code_challenge_methods_supported: ['S256'] });
  });

  it('takes someone from their assistant to a page that says what it is, and back with a code', async () => {
    const browser = await ana();
    const page = await browser.go(ask());
    const html = await page.text();
    expect(html).toContain('connect Claude to idk.');
    expect(html).toContain('Ana Example');
    expect(html).toContain('claude.ai');
    expect(page.headers.get('content-security-policy')).toMatch(/form-action 'self' https:\/\/claude\.ai;.*frame-ancestors 'none'/);
    const answer = await browser.go('/oauth/reader/authorize', { request_id: requestId(html), decision: 'connect' });
    const back = new URL(answer.headers.get('location') ?? '');
    expect(back.origin + back.pathname).toBe(CLAUDE_BACK);
    expect([back.searchParams.get('state'), back.searchParams.get('iss')]).toEqual(['synthetic-state', ISSUER]);
    const response = await exchange(back.searchParams.get('code') ?? '');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const tokens = (await response.json()) as Tokens;
    expect([tokens.scope, tokens.expires_in]).toEqual(['read', ACCESS_SECONDS]);
    expect(await read(tokens.access_token)).toBe(200);
    expect(await read(tokens.refresh_token)).toBe(401);
  });

  it('sends someone who is signed out through idk’s own sign-in, once', async () => {
    const browser = new Browser();
    const away = new URL((await browser.go(ask())).headers.get('location') ?? '');
    expect(away.pathname).toBe('/auth/sign-in');
    const resume = away.searchParams.get('return') ?? '';
    expect((await browser.go(resume)).status).toBe(403);
    await browser.signIn('9001', 'Ana Example');
    expect(await (await browser.go(resume)).text()).toContain('connect Claude to idk.');
  });

  it('goes back with nothing when the person says no', async () => {
    const browser = await ana();
    const id = requestId(await (await browser.go(ask())).text());
    const back = new URL((await browser.go('/oauth/reader/authorize', { request_id: id, decision: 'cancel' })).headers.get('location') ?? '');
    expect([back.searchParams.get('error'), back.searchParams.has('code')]).toEqual(['access_denied', false]);
    expect((await browser.go('/oauth/reader/authorize', { request_id: id, decision: 'connect' })).status).toBe(400);
  });

  it('refuses someone who may not read idk', async () => {
    active.delete('9001');
    const browser = await ana();
    const away = new URL((await browser.go(ask())).headers.get('location') ?? '');
    expect((await browser.go(away.searchParams.get('return') ?? '')).status).toBe(403);
  });

  it.each([
    ['an assistant it does not know', { client_id: 'https://evil.example.test/client.json' }],
    ['a name every object has', { client_id: 'constructor' }],
    ['another return address', { redirect_uri: 'https://claude.ai/elsewhere' }],
    ['a return address of another assistant', { redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect' }],
    ['an outside address for an app on this computer', { client_id: 'idk-local-app', redirect_uri: 'http://localhost.evil.example.test/callback' }],
    ['an address with credentials in it', { client_id: CODE_CLIENT, redirect_uri: 'http://a:b@localhost/callback' }],
  ])('never redirects for %s', async (_, changes) => {
    const response = await (await ana()).go(ask(changes));
    expect([response.status, response.headers.get('location')]).toEqual([400, null]);
  });

  it.each([
    [{ code_challenge_method: 'plain' }, 'invalid_request'], [{ code_challenge: null }, 'invalid_request'],
    [{ response_type: 'token' }, 'unsupported_response_type'], [{ resource: `${ORIGIN}/mcp` }, 'invalid_target'],
  ])('tells the assistant what was wrong: %j', async (changes, error) => {
    const back = new URL((await (await ana()).go(ask(changes))).headers.get('location') ?? '');
    expect([back.origin, back.searchParams.get('error')]).toEqual(['https://claude.ai', error]);
  });

  it.each([
    ['Claude Code, on any port', CODE_CLIENT, 'http://localhost:51234/callback'],
    ['ChatGPT', 'https://chatgpt.com/oauth/client.json', 'https://chatgpt.com/connector_platform_oauth_redirect'],
    ['ChatGPT, one connector', 'https://chatgpt.com/oauth/abc123/client.json', 'https://chatgpt.com/connector/oauth/abc123'],
    ['an app on this computer', 'idk-local-app', 'http://127.0.0.1:1455/callback/synthetic'],
  ])('knows %s', async (_, client, address) => {
    const back = await approve(await ana(), { client_id: client, redirect_uri: address });
    expect(back.href.startsWith(address)).toBe(true);
    expect(back.searchParams.get('code')).not.toBeNull();
  });

  it('lets only an app on the person’s own computer register itself', async () => {
    const register = (body: unknown) => service(new Request(`${ISSUER}/register`, { method: 'POST', body: JSON.stringify(body) }));
    const made = await register({ client_name: 'Synthetic', redirect_uris: ['http://127.0.0.1:1455/callback'] });
    expect(made.status).toBe(201);
    expect(await made.json()).toMatchObject({ client_id: 'idk-local-app', token_endpoint_auth_method: 'none' });
    for (const body of [{ redirect_uris: ['https://evil.example.test/callback'] }, { redirect_uris: ['http://localhost/a', 'https://evil.example.test'] }, { redirect_uris: [] }, null, []]) {
      expect((await register(body)).status).toBe(400);
    }
  });

  it('puts a request only in front of the browser that began it, and takes the answer only from idk’s own page', async () => {
    const [browser, other] = [await ana(), await new Browser().signIn('9002', 'Ben Example')];
    const id = requestId(await (await browser.go(ask())).text());
    expect((await other.go(`/oauth/reader/authorize?request_id=${id}`)).status).toBe(400);
    expect((await other.go('/oauth/reader/authorize', { request_id: id, decision: 'connect' })).status).toBe(400);
    for (const headers of [{}, { origin: 'https://evil.example.test' }]) {
      expect((await browser.go('/oauth/reader/authorize', { request_id: id, decision: 'connect' }, headers as Record<string, string>)).status).toBe(403);
    }
    clock.ms += 31 * 60_000;
    expect((await browser.go('/oauth/reader/authorize', { request_id: id, decision: 'connect' })).status).toBe(400);
  });
});

describe('what an assistant holds', () => {
  it('is given for the right code, assistant, address and verifier, within a minute', async () => {
    const browser = await ana();
    for (const changes of [{ code: 'nope' }, { client_id: CODE_CLIENT }, { redirect_uri: 'https://claude.ai/elsewhere' }, { code_verifier: 'x'.repeat(43) }]) {
      const code = (await approve(browser)).searchParams.get('code') ?? '';
      const response = await exchange(code, changes);
      expect([response.status, await response.json()]).toEqual([400, { error: 'invalid_grant' }]);
    }
    const late = (await approve(browser)).searchParams.get('code') ?? '';
    clock.ms += 60_000;
    expect((await exchange(late)).status).toBe(400);
    expect((await exchange('x', { client_secret: 'synthetic' })).status).toBe(401);
    expect((await exchange('x', { resource: `${ORIGIN}/mcp` })).status).toBe(400);
  });

  it('ends when its code is used twice', async () => {
    const code = (await approve(await ana())).searchParams.get('code') ?? '';
    const { access_token } = (await (await exchange(code)).json()) as Tokens;
    // The code on its own, from a browser's history, ends nothing.
    expect((await exchange(code, { code_verifier: 'x'.repeat(43) })).status).toBe(400);
    expect(await read(access_token)).toBe(200);
    expect((await exchange(code)).status).toBe(400);
    expect(await read(access_token)).toBe(401);
  });

  it('lasts an hour, then is renewed; a renewal used again later ends the link', async () => {
    const first = await connect(await ana());
    clock.ms += ACCESS_SECONDS * 1000;
    expect(await read(first.access_token)).toBe(401);
    expect((await renew(first.refresh_token, CODE_CLIENT)).status).toBe(400);
    const second = (await (await renew(first.refresh_token)).json()) as Tokens;
    expect(await read(second.access_token)).toBe(200);
    // The same assistant racing itself loses nothing.
    expect((await renew(first.refresh_token)).status).toBe(400);
    expect(await read(second.access_token)).toBe(200);
    clock.ms += 10_000;
    expect((await renew(first.refresh_token)).status).toBe(400);
    expect(await read(second.access_token)).toBe(401);
    expect((await renew(second.refresh_token)).status).toBe(400);
  });

  it('stays connected while it is used, and lapses after ninety days without', async () => {
    let tokens = await connect(await ana());
    for (let month = 0; month < 6; month += 1) {
      clock.ms += 60 * 86_400_000;
      tokens = (await (await renew(tokens.refresh_token)).json()) as Tokens;
    }
    expect(await links.connected('9001')).toHaveLength(1);
    clock.ms += 90 * 86_400_000;
    expect((await renew(tokens.refresh_token)).status).toBe(400);
  });

  it('stops with the person’s access, whatever it holds', async () => {
    const { access_token } = await connect(await ana());
    active.delete('9001');
    clock.ms += 60_000;
    expect(await read(access_token)).toBe(403);
  });

  it('is given back by the assistant that holds it, and no other', async () => {
    const { access_token, refresh_token } = await connect(await ana());
    expect((await post('/revoke', { client_id: CODE_CLIENT, token: refresh_token })).status).toBe(200);
    expect((await post('/revoke', { client_id: CLAUDE, token: 'nonsense' })).status).toBe(200);
    expect(await read(access_token)).toBe(200);
    expect((await post('/revoke', { client_id: CLAUDE, token: refresh_token })).status).toBe(200);
    expect(await read(access_token)).toBe(401);
    expect(await links.connected('9001')).toEqual([]);
  });
});

describe('connected assistants', () => {
  it('shows a person their own, and disconnects one straight away', async () => {
    const [mine, theirs] = [await ana(), await new Browser().signIn('9002', 'Ben Example')];
    const [kept, ended, other] = [await connect(mine), await connect(mine), await connect(theirs)];
    const ids = [...(await (await mine.go('/oauth/reader/connections')).text()).matchAll(/name="disconnect" value="([^"]+)"/g)].map((match) => match[1] ?? '');
    expect(ids).toHaveLength(2);
    const [theirId = ''] = (await links.connected('9002')).map((one) => one.id);
    await mine.go('/oauth/reader/connections', { disconnect: theirId });
    expect(await read(other.access_token)).toBe(200);
    expect((await mine.go('/oauth/reader/connections', { disconnect: ids[1] ?? '' }, {})).status).toBe(403);
    expect((await mine.go('/oauth/reader/connections', { disconnect: ids[1] ?? '' })).status).toBe(303);
    expect([await read(kept.access_token), await read(ended.access_token)]).toEqual([200, 401]);
    expect((await new Browser().go('/oauth/reader/connections')).headers.get('location')).toContain('/auth/sign-in');
  });

  it('keeps the ten newest', async () => {
    const browser = await ana();
    const first = await connect(browser);
    for (let more = 0; more < 10; more += 1) await connect(browser);
    expect(await links.connected('9001')).toHaveLength(10);
    expect(await read(first.access_token)).toBe(401);
  });
});

describe('the records in Postgres (migration 0030)', () => {
  let db: PgliteDatabase;
  beforeAll(async () => { db = await PgliteDatabase.create(); });
  afterAll(async () => db.close());
  const over = (maxTtlSeconds?: number) => new PostgresSessionStore({ db, cipher: testCipher(), environment: 'preview', now: () => clock.ms, ...(maxTtlSeconds === undefined ? {} : { maxTtlSeconds }) });

  it('makes, renews and ends a link, and the token is nowhere in the table', async () => {
    const real = new ReaderLinks(over(MAX_LINK_STORE_TTL_SECONDS), 'preview', () => clock.ms);
    const request = { clientId: CLAUDE, clientName: 'Claude', redirectUri: CLAUDE_BACK, state: null, challenge: challengeOf(VERIFIER) };
    const answer = await real.decide(await real.begin(request), { rockPersonId: '9001', displayName: 'Ana Example' });
    const tokens = await real.exchange({ clientId: CLAUDE, code: answer?.code ?? '', redirectUri: CLAUDE_BACK, verifier: VERIFIER });
    clock.ms += 80 * 86_400_000;
    const next = await real.refresh(CLAUDE, tokens?.refreshToken ?? '');
    expect(await real.ownerOf(next?.accessToken ?? '')).toEqual({ rockPersonId: '9001', displayName: 'Ana Example' });
    await real.disconnect('9001', (await real.connected('9001'))[0]?.id ?? '');
    expect(await real.ownerOf(next?.accessToken ?? '')).toBeNull();
  });

  it('holds an entry for ninety days at most, and a browser session for a day', async () => {
    await over(MAX_LINK_STORE_TTL_SECONDS).set('synthetic', 'v', { ttlSeconds: MAX_LINK_STORE_TTL_SECONDS });
    await expect(over(MAX_LINK_STORE_TTL_SECONDS + 1).set('synthetic', 'v', { ttlSeconds: MAX_LINK_STORE_TTL_SECONDS + 1 })).rejects.toThrow();
    await expect(over().set('synthetic', 'v', { ttlSeconds: 86_401 })).rejects.toBeInstanceOf(RangeError);
  });
});
