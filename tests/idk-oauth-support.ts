import { testSealer } from './idk-sealing-support.js';
// Test support for the Dots bridge. Synthetic people, clients and hosts only; keys are generated
// per run; nothing reaches a network. The composition is real: identity's worker path (verifier and
// kill switch), the steward control plane, the bridge, all over the real migrations and roles.
import { createHash, randomBytes } from 'node:crypto';
import { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import { PostgresCapabilityGrants } from '../src/adapters/postgres/identity-grants.js';
import type { GrantEnvironment } from '../src/ports/idk/identity.js';
import { createIdentity } from '../src/service/idk/identity/index.js';
import { createDotsBridge, createDotsBridgeRoutes, eitherWorkerVerifier, type DotsBridge } from '../src/service/idk/oauth/index.js';
import type { DotsBridgeConfig } from '../src/service/idk/oauth/config.js';
import { BRIDGE_SCOPES } from '../src/service/idk/oauth/config.js';
import { createSteward } from '../src/service/idk/steward/index.js';
import { createService, type RouteDefinition } from '../src/service/router.js';
import { InMemoryStateStore } from '../src/testing/in-memory-state-store.js';
import { FakePeople, FakePublisher, seed } from './idk-steward-support.js';

export const ORIGIN = 'https://idk.example.test';
export const PROD_ORIGIN = 'https://idk-prod.example.test';
export const BOT = 'worker:synthetic-bananabot';
export const CIMD_CLIENT = 'https://chat.example.test/oauth/synthetic-callback/client.json';
export const STATIC_CLIENT = 'synthetic-static-client';
export const REDIRECT = 'https://chat.example.test/connector/oauth/synthetic-callback';
export const OTHER_REDIRECT = 'https://chat.example.test/connector/oauth/someone-else';
/** A second bot, limited to finding and publishing articles. */
export const EDITOR = 'worker:synthetic-editor';
export const EDITOR_CLIENT = 'synthetic-editor-client';
export const EDITOR_REDIRECT = 'https://editor.example.test/api/mcp/auth_callback';
export const EDITOR_TOOLS = ['idk_health', 'knowledge_search', 'knowledge_read_article', 'knowledge_read_revision',
  'knowledge_publish', 'sources_list'];
/** Every article tool a bot other than the steward can use: Banana Bot Duet's list. */
export const ARTICLE_TOOLS = [...EDITOR_TOOLS, 'knowledge_rollback', 'knowledge_deprecate', 'knowledge_review',
  'knowledge_age_articles', 'sources_update'];
export const OPERATOR_ROCK_ID = '9001';
export const READER_ROCK_ID = '9002';
const OPERATOR_GROUP = 501;
export const ALL_SCOPES = [...BRIDGE_SCOPES, 'offline_access'].join(' ');

/** What a second deployment over the same database does differently. */
export interface BuildChanges {
  readonly config?: Partial<DotsBridgeConfig>;
  readonly publisher?: Parameters<typeof createSteward>[0]['publisher'];
}

export interface Bridge {
  db: PgliteDatabase;
  clock: { ms: number };
  sessions: InMemoryStateStore;
  publisher: FakePublisher;
  bridge: DotsBridge;
  routes: RouteDefinition[];
  handler: (request: Request) => Promise<Response>;
  /** Another deployment over the same database (environment mismatch). */
  build(environment: GrantEnvironment, origin: string, changes?: BuildChanges): (request: Request) => Promise<Response>;
  metadataFetches: string[];
}

export function bridgeConfig(environment: GrantEnvironment = 'preview', origin = ORIGIN,
  overrides: Partial<DotsBridgeConfig> = {}): DotsBridgeConfig {
  return {
    environment, issuer: origin, resource: `${origin}/mcp`, identities: [
      { subject: BOT, name: 'Bananabot', clientIds: [CIMD_CLIENT, STATIC_CLIENT], redirectUris: [REDIRECT, OTHER_REDIRECT], tools: null },
      { subject: EDITOR, name: 'Synthetic Editor', clientIds: [EDITOR_CLIENT], redirectUris: [EDITOR_REDIRECT], tools: new Set(EDITOR_TOOLS) },
    ], allowedOrigins: [], accessTokenSeconds: 300,
    refreshTokenSeconds: 30 * 86_400, ...overrides,
  };
}

export async function createBridgeWorld(): Promise<Bridge> {
  const db = await PgliteDatabase.create();
  const clock = { ms: Date.parse('2026-12-10T08:00:00Z') };
  const sealer = testSealer();
  await seed(db, clock.ms, sealer);
  const sessions = new InMemoryStateStore(() => clock.ms);
  const publisher = new FakePublisher(db);
  const metadataFetches: string[] = [];
  const now = () => clock.ms;

  const build = (environment: GrantEnvironment, origin: string, changes: BuildChanges = {}) => {
    const bridge = createDotsBridge(bridgeConfig(environment, origin, changes.config), now, async (url) => {
      metadataFetches.push(url);
      // ChatGPT-shaped Client ID Metadata Document; it lists only the synthetic callback.
      return new Response(JSON.stringify({ client_id: url, client_name: 'Synthetic Chat', redirect_uris: [REDIRECT],
        token_endpoint_auth_method: 'none' }), { headers: { 'content-type': 'application/json' } });
    });
    const identity = createIdentity({
      environment, serviceOrigin: origin,
      signIn: { authorizeUrl: () => 'https://tenant.example.test/authorize', exchange: async () => ({ ok: false }) } as never,
      sessions,
      grants: {
        forEnvironment: async (env) => env === 'preview' ? [{ capability: 'operate', rockGroupId: OPERATOR_GROUP }] : [],
        killSwitchEngaged: (name, reader) => new PostgresCapabilityGrants(db).killSwitchEngaged(name, reader),
      },
      memberships: { activeSecurityRoles: async (id) => new Set(id === OPERATOR_ROCK_ID ? [OPERATOR_GROUP] : []) },
      personStanding: { isActivePerson: async () => true },
      // No configured worker keys: the only worker credentials are the bridge's own.
      workerTokens: eitherWorkerVerifier({ verify: () => Promise.resolve(null) }, bridge.minter.verifier),
      now,
    });
    const steward = createSteward({
      db, auth: identity.authenticator, publisher: changes.publisher ?? publisher, people: new FakePeople(), cronSecret: undefined, clock: now, sealer,
      config: {
        serviceOrigin: origin, gapSendsPerDay: 10, gapMaxPayloadBytes: 131_072, chatMessagesPerDay: 5,
        followUpsPerQuestion: 10, operatorAnswersPerDay: 50, deliveryEnabled: false, chatSpaces: ['synthetic-tech'],
        stewardSubject: BOT, runnerActor: 'runner:steward',
      },
    });
    const routes = [
      ...identity.routes,
      ...steward.routes,
      ...createDotsBridgeRoutes({
        bridge, db, auth: identity.authenticator, stewardRoutes: steward.routes, now,
        signOutPerson: (request) => identity.signOutPerson(request),
      }),
    ];
    return { bridge, routes, handler: createService({ environment: 'test', modelMode: 'mock', routes }) };
  };

  const main = build('preview', ORIGIN);
  return {
    db, clock, sessions, publisher, metadataFetches, bridge: main.bridge, routes: main.routes, handler: main.handler,
    build: (environment, origin, changes) => build(environment, origin, changes).handler,
  };
}

export async function resetBridge(w: Bridge): Promise<void> {
  await w.db.admin(`TRUNCATE idk.oauth_tokens, idk.oauth_codes, idk.oauth_grants, idk.oauth_requests, idk.audit_log,
    idk.kill_switches, idk.source_registry CASCADE`);
  w.clock.ms = Date.parse('2026-12-10T08:00:00Z');
  w.publisher.calls = [];
}

/** A signed-in idk session cookie for a synthetic Rock person (preview). */
export async function sessionCookie(w: Bridge, rockPersonId: string, environment: GrantEnvironment = 'preview'): Promise<string> {
  const id = randomBytes(32).toString('base64url');
  const key = `idk:session:${environment}:${createHash('sha256').update(id).digest('base64url')}`;
  await w.sessions.set(key, JSON.stringify({ v: 1, environment, rockPersonId, displayName: 'Synthetic Operator',
    expiresAt: w.clock.ms + 3_600_000 }), { ttlSeconds: 3600 });
  return `__Host-idk_session=${id}`;
}

export function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export function authorizeUrl(params: Record<string, string>, origin = ORIGIN): string {
  const url = new URL(`${origin}/oauth/authorize`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.href;
}

export function form(path: string, values: Record<string, string | string[]>, headers: Record<string, string> = {},
  origin = ORIGIN): Request {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(values)) for (const item of Array.isArray(v) ? v : [v]) body.append(k, item);
  return new Request(`${origin}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: body.toString(),
  });
}

/** The session cookie plus the link-request cookie the authorize page set, as the same browser sends both back. */
export const withRequestCookie = (page: Response, cookie: string): string => {
  const bound = page.headers.getSetCookie().find((c) => c.startsWith('__Host-idk_oauthreq='))?.split(';')[0];
  return bound === undefined ? cookie : cookie === '' ? bound : `${cookie}; ${bound}`;
};

export const requestIdOf = (html: string): string => /name="request_id" value="([^"]+)"/.exec(html)?.[1] ?? '';

export interface Linked {
  code: string;
  verifier: string;
  tokens: { access_token: string; refresh_token?: string; scope: string; expires_in: number; token_type: string };
}

/** The whole flow: an operator approves (optionally narrowing scopes), the client exchanges the code. */
export async function link(w: Bridge, options: { scope?: string; approve?: string[]; clientId?: string; redirect?: string } = {}): Promise<Linked> {
  const { verifier, challenge } = pkce();
  const clientId = options.clientId ?? CIMD_CLIENT;
  const redirectUri = options.redirect ?? REDIRECT;
  const cookie = await sessionCookie(w, OPERATOR_ROCK_ID);
  const page = await w.handler(new Request(authorizeUrl({
    response_type: 'code', client_id: clientId, redirect_uri: redirectUri, code_challenge: challenge,
    code_challenge_method: 'S256', state: 'synthetic-state', scope: options.scope ?? ALL_SCOPES, resource: `${ORIGIN}/mcp`,
  }), { headers: { cookie } }));
  if (page.status !== 200) throw new Error(`consent page: ${String(page.status)}`);
  const requestId = requestIdOf(await page.text());
  const approve = options.approve ?? (options.scope ?? ALL_SCOPES).split(' ');
  const decided = await w.handler(form('/oauth/authorize', { request_id: requestId, decision: 'approve', scope: approve },
    { cookie: withRequestCookie(page, cookie), origin: ORIGIN }));
  const location = new URL(decided.headers.get('location') ?? 'https://invalid.example.test/');
  const code = location.searchParams.get('code') ?? '';
  const exchanged = await w.handler(form('/oauth/token', {
    grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier, client_id: clientId,
    resource: `${ORIGIN}/mcp`,
  }));
  if (exchanged.status !== 200) throw new Error(`token: ${String(exchanged.status)} ${await exchanged.text()}`);
  return { code, verifier, tokens: await exchanged.json() as Linked['tokens'] };
}

/** A legacy (2025-06-18) MCP request: no per-request metadata. */
export function mcp(token: string | null, method: string, params: Record<string, unknown> = {}, id: number | null = 1,
  headers: Record<string, string> = {}): Request {
  return new Request(`${ORIGIN}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18',
      ...(token === null ? {} : { authorization: `Bearer ${token}` }), ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', method, params, ...(id === null ? {} : { id }) }),
  });
}

/** A modern (2026-07-28) MCP request: per-request `_meta` and the mirrored headers. */
export function modern(token: string, method: string, params: Record<string, unknown> = {},
  headers: Record<string, string> = {}): Request {
  const meta = {
    'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientInfo': { name: 'synthetic-client', version: '1.0.0' },
    'io.modelcontextprotocol/clientCapabilities': {},
  };
  return new Request(`${ORIGIN}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`,
      'mcp-protocol-version': '2026-07-28', 'mcp-method': method,
      ...(typeof params['name'] === 'string' ? { 'mcp-name': params['name'] } : {}), ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params: { ...params, _meta: meta } }),
  });
}

export async function engageKillSwitch(w: Bridge): Promise<void> {
  await w.db.admin(`INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at)
    VALUES ('steward', true, 'synthetic test', 'test', now()) ON CONFLICT (name) DO UPDATE SET engaged = true`);
}
