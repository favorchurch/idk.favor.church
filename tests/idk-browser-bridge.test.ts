// Browser publisher path (/oauth/browser*): operator-approved OAuth 2.1 PKCE link stored in
// HttpOnly cookies, strict server-side tool allowlist, audience-override guard, automatic operator
// sign-out on link completion, revocation, and sibling-bot isolation. Synthetic data; no network.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PostgresKnowledgePublisher } from '../src/service/idk/knowledge/publisher.js';
import {
  BROWSER_ACCESS_COOKIE,
  BROWSER_CLIENT_COOKIE,
  BROWSER_PKCE_COOKIE,
  BROWSER_REFRESH_COOKIE,
} from '../src/service/idk/oauth/browser.js';
import { dotsBridgeConfigFromEnv, DotsBridgeConfigError } from '../src/service/idk/oauth/config.js';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { createWorkerTokenVerifier, WORKER_TOKEN_TYPE } from '../src/service/idk/identity/worker-credentials.js';
import { createSteward } from '../src/service/idk/steward/index.js';
import { createService } from '../src/service/router.js';
import { FakePeople } from './idk-steward-support.js';
import { testSealer } from './idk-sealing-support.js';
import { stewardConfigFromEnv } from '../src/service/idk/steward/config.js';
import {
  BOT,
  bridgeConfig,
  createBridgeWorld,
  EDITOR,
  EDITOR_CLIENT,
  EDITOR_REDIRECT,
  EDITOR_TOOLS,
  engageKillSwitch,
  form,
  link,
  mcp,
  OPERATOR_ROCK_ID,
  ORIGIN,
  READER_ROCK_ID,
  requestIdOf,
  resetBridge,
  sessionCookie,
  withRequestCookie,
  type Bridge,
} from './idk-oauth-support.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const BROWSER_CLIENT = 'synthetic-browser-publisher';
const BROWSER_CALLBACK = `${ORIGIN}/oauth/browser/callback`;
const ALLOWED_TOOLS = [
  'idk_health',
  'knowledge_search',
  'knowledge_read_article',
  'knowledge_read_revision',
  'sources_list',
  'knowledge_publish',
];

let w: Bridge;
beforeAll(async () => { w = await createBridgeWorld(); });
afterAll(async () => { await w.db.close(); });
beforeEach(async () => { await resetBridge(w); });

/** Minimal cookie jar for simulating one browser across redirects and form posts. */
class Jar {
  readonly #values = new Map<string, string>();

  absorb(response: Response): void {
    for (const raw of response.headers.getSetCookie()) {
      const parts = raw.split(';').map((p) => p.trim());
      const [name, ...rest] = (parts[0] ?? '').split('=');
      if (!name) continue;
      const value = rest.join('=');
      const maxAge = parts.find((p) => p.toLowerCase().startsWith('max-age='));
      if (maxAge !== undefined && Number(maxAge.split('=')[1]) <= 0) {
        this.#values.delete(name);
      } else {
        this.#values.set(name, value);
      }
    }
  }

  setRaw(cookiePair: string): void {
    const [name, ...rest] = cookiePair.split('=');
    if (name) this.#values.set(name.trim(), rest.join('=').trim());
  }

  has(name: string): boolean {
    return this.#values.has(name);
  }

  get(name: string): string | undefined {
    return this.#values.get(name);
  }

  delete(name: string): void {
    this.#values.delete(name);
  }

  header(): string {
    return [...this.#values.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
}

function buildBrowserHandler(withRealPublisher = false) {
  const [, editor] = bridgeConfig().identities;
  if (editor === undefined) throw new Error('fixture');
  return w.build('preview', ORIGIN, {
    config: {
      identities: [
        {
          subject: BOT,
          name: 'Bananabot',
          clientIds: [BROWSER_CLIENT],
          redirectUris: [BROWSER_CALLBACK],
          tools: new Set(ALLOWED_TOOLS),
          forbidAudienceChange: true,
        },
        editor,
      ],
    },
    ...(withRealPublisher
      ? { publisher: new PostgresKnowledgePublisher({ db: w.db, now: () => (w.clock.ms += 1000), linkHosts: [] }) }
      : {}),
  });
}

async function connectBrowser(handler: (request: Request) => Promise<Response>): Promise<{ jar: Jar; operatorCookie: string }> {
  const jar = new Jar();
  const operatorCookie = await sessionCookie(w, OPERATOR_ROCK_ID);
  jar.setRaw(operatorCookie);

  const connectPage = await handler(new Request(`${ORIGIN}/oauth/browser`));
  expect(connectPage.status).toBe(200);
  const csp = connectPage.headers.get('content-security-policy') ?? '';
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).not.toContain('form-action');

  const started = await handler(form('/oauth/browser/connect', { client_id: BROWSER_CLIENT }, {
    origin: ORIGIN,
    cookie: jar.header(),
  }));
  expect(started.status).toBe(303);
  jar.absorb(started);
  expect(jar.has(BROWSER_PKCE_COOKIE)).toBe(true);

  const authorizeLocation = started.headers.get('location') ?? '';
  expect(authorizeLocation.startsWith(`${ORIGIN}/oauth/authorize?`)).toBe(true);
  const consent = await handler(new Request(authorizeLocation, { headers: { cookie: jar.header() } }));
  expect(consent.status).toBe(200);
  const consentHtml = await consent.text();
  expect(consentHtml).toContain('Bananabot');
  expect(consentHtml).toContain(BOT);
  expect(consentHtml).not.toMatch(/roll back|deprecate|change sources/i);

  const approved = await handler(form('/oauth/authorize', {
    request_id: requestIdOf(consentHtml),
    decision: 'approve',
    scope: ['health:read', 'knowledge:read', 'knowledge:publish', 'offline_access'],
  }, {
    origin: ORIGIN,
    cookie: withRequestCookie(consent, jar.header()),
  }));
  expect(approved.status).toBe(302);
  const callbackLocation = approved.headers.get('location') ?? '';
  expect(callbackLocation.startsWith(`${BROWSER_CALLBACK}?`)).toBe(true);

  const finished = await handler(new Request(callbackLocation, { headers: { cookie: jar.header() } }));
  expect(finished.status).toBe(303);
  expect(finished.headers.get('location')).toBe(`${ORIGIN}/oauth/browser`);
  jar.absorb(finished);
  return { jar, operatorCookie };
}

describe('IDK_MCP_TOOLS and IDK_MCP_FORBID_AUDIENCE_CHANGE config', () => {
  const base = {
    IDK_MCP_CLIENT_IDS: BROWSER_CLIENT,
    IDK_MCP_REDIRECT_URIS: BROWSER_CALLBACK,
  };

  it('scopes the primary identity while preserving sibling identities', () => {
    const duet = [{ subject: EDITOR, name: 'Synthetic Editor', clientId: EDITOR_CLIENT, redirectUris: [EDITOR_REDIRECT], tools: EDITOR_TOOLS }];
    const cfg = dotsBridgeConfigFromEnv({
      ...base,
      IDK_MCP_TOOLS: ALLOWED_TOOLS.join(','),
      IDK_MCP_FORBID_AUDIENCE_CHANGE: 'enabled',
      IDK_MCP_IDENTITIES: JSON.stringify(duet),
    }, 'preview', ORIGIN, BOT);
    expect(cfg?.identities).toHaveLength(2);
    expect(cfg?.identities[0]).toMatchObject({
      subject: BOT,
      clientIds: [BROWSER_CLIENT],
      redirectUris: [BROWSER_CALLBACK],
      forbidAudienceChange: true,
    });
    expect([...(cfg?.identities[0]?.tools ?? [])].sort()).toEqual([...ALLOWED_TOOLS].sort());
    expect(cfg?.identities[1]?.subject).toBe(EDITOR);
  });

  it('fails closed on invalid IDK_MCP_TOOLS or IDK_MCP_FORBID_AUDIENCE_CHANGE', () => {
    expect(() => dotsBridgeConfigFromEnv({ IDK_MCP_TOOLS: 'idk_health' }, 'preview', ORIGIN, BOT)).toThrow(DotsBridgeConfigError);
    expect(() => dotsBridgeConfigFromEnv({ ...base, IDK_MCP_TOOLS: 'idk_health,not_a_tool' }, 'preview', ORIGIN, BOT)).toThrow(DotsBridgeConfigError);
    expect(() => dotsBridgeConfigFromEnv({ ...base, IDK_MCP_TOOLS: ',,' }, 'preview', ORIGIN, BOT)).toThrow(DotsBridgeConfigError);
    expect(() => dotsBridgeConfigFromEnv({ IDK_MCP_FORBID_AUDIENCE_CHANGE: 'enabled' }, 'preview', ORIGIN, BOT)).toThrow(DotsBridgeConfigError);
    expect(() => dotsBridgeConfigFromEnv({ ...base, IDK_MCP_FORBID_AUDIENCE_CHANGE: 'true' }, 'preview', ORIGIN, BOT)).toThrow(DotsBridgeConfigError);
  });
});

describe('browser publisher bridge (/oauth/browser)', () => {
  it('stays unmounted (404) when no identity allowlists /oauth/browser/callback', async () => {
    const page = await w.handler(new Request(`${ORIGIN}/oauth/browser`));
    expect(page.status).toBe(404);
  });

  it('links via PKCE + operator consent, signs out operator session, and enforces exact tools', async () => {
    const handler = buildBrowserHandler(true);
    const { jar } = await connectBrowser(handler);

    // Operator session was cleared on callback; only HttpOnly publisher cookies remain.
    expect(jar.has(BROWSER_PKCE_COOKIE)).toBe(false);
    expect(jar.has(BROWSER_ACCESS_COOKIE)).toBe(true);
    expect(jar.has(BROWSER_REFRESH_COOKIE)).toBe(true);
    expect(jar.has(BROWSER_CLIENT_COOKIE)).toBe(true);
    expect(jar.has('__Host-idk_session')).toBe(false);
    const meAfter = await handler(new Request(`${ORIGIN}/v1/me`, { headers: { cookie: jar.header() } }));
    expect(meAfter.status).toBe(401);

    // Workspace page lists only the 6 authorized tools.
    const workspace = await handler(new Request(`${ORIGIN}/oauth/browser`, { headers: { cookie: jar.header() } }));
    expect(workspace.status).toBe(200);
    const html = await workspace.text();
    expect(html).toContain(BOT);
    expect(html).toContain('preview');
    for (const name of ALLOWED_TOOLS) expect(html).toContain(`data-tool="${name}"`);
    for (const forbidden of ['sources_update', 'knowledge_rollback', 'knowledge_deprecate', 'questions_list', 'chat_queue_message']) {
      expect(html).not.toContain(`data-tool="${forbidden}"`);
    }

    // Authenticated health, catalog search, and sources_list succeed.
    const health = await handler(form('/oauth/browser/tool', { tool: 'idk_health' }, {
      origin: ORIGIN, cookie: jar.header(), accept: 'application/json',
    }));
    expect(health.status).toBe(200);
    expect(await health.json()).toHaveProperty('killSwitches');

    const catalog = await handler(form('/oauth/browser/tool', { tool: 'knowledge_search' }, {
      origin: ORIGIN, cookie: jar.header(), accept: 'application/json',
    }));
    expect(catalog.status).toBe(200);
    expect(await catalog.json()).toHaveProperty('articles');

    const sources = await handler(form('/oauth/browser/tool', { tool: 'sources_list' }, {
      origin: ORIGIN, cookie: jar.header(), accept: 'application/json',
    }));
    expect(sources.status).toBe(200);
    expect(await sources.json()).toHaveProperty('sources');

    // Disallowed tools are refused server-side.
    for (const disallowed of ['sources_update', 'knowledge_rollback', 'knowledge_deprecate', 'questions_set_outcome', 'chat_queue_message']) {
      const denied = await handler(form('/oauth/browser/tool', { tool: disallowed }, {
        origin: ORIGIN, cookie: jar.header(), accept: 'application/json',
      }));
      expect(denied.status, disallowed).toBe(403);
      expect(await denied.json()).toMatchObject({ error: 'unknown_tool' });
    }

    // Cross-origin POST is refused.
    const csrf = await handler(form('/oauth/browser/tool', { tool: 'idk_health' }, {
      origin: 'https://evil.example.test', cookie: jar.header(), accept: 'application/json',
    }));
    expect(csrf.status).toBe(403);

    // Seed a synthetic registered source and test publish + audience-override refusal.
    await w.db.admin(`INSERT INTO idk.source_registry (id, version, enabled, audience_keys, campus_keys, connector_key, title, kind)
      VALUES ('synthetic-guide-src', '1', true, '{signed-in,leaders,staff,admins}', '{MNL,BNE,SEL}', 'synthetic', 'Synthetic SOP', 'Decision record')`);
    const articleId = randomUUID();
    const basePayload = {
      articleId,
      baseRevisionId: null,
      create: { slug: 'synthetic-browser-guide' },
      settings: { audiences: ['staff'], campuses: ['MNL'], kind: 'guide', state: 'active' },
      title: 'Synthetic browser guide',
      summary: 'Synthetic summary.',
      blocks: [{ t: 'answer', text: 'Synthetic answer.[^1]' }],
      change: 'published',
      note: 'Initial synthetic publish',
      sources: [{ sourceId: 'synthetic-guide-src', sourceVersion: '1', evidenceId: 'ev-1' }],
    };
    const created = await handler(form('/oauth/browser/tool', {
      tool: 'knowledge_publish',
      payload: JSON.stringify(basePayload),
    }, { origin: ORIGIN, cookie: jar.header(), accept: 'application/json' }));
    expect(created.status).toBe(200);
    const createdBody = await created.json() as { ok: boolean; revisionId: string };
    expect(createdBody.ok).toBe(true);

    // Updating the same article with the same audience/campus succeeds.
    const updated = await handler(form('/oauth/browser/tool', {
      tool: 'knowledge_publish',
      payload: JSON.stringify({
        ...basePayload,
        create: undefined,
        baseRevisionId: createdBody.revisionId,
        change: 'updated',
        note: 'Synthetic edit',
      }),
    }, { origin: ORIGIN, cookie: jar.header(), accept: 'application/json' }));
    expect(updated.status).toBe(200);
    const updatedBody = await updated.json() as { ok: boolean; revisionId: string };
    expect(updatedBody.ok).toBe(true);

    // Attempting to override audience or campus on an existing article is refused server-side.
    const overrideAudience = await handler(form('/oauth/browser/tool', {
      tool: 'knowledge_publish',
      payload: JSON.stringify({
        ...basePayload,
        create: undefined,
        baseRevisionId: updatedBody.revisionId,
        settings: { audiences: ['signed-in', 'staff'], campuses: ['MNL'], kind: 'guide', state: 'active' },
        change: 'updated',
        note: 'Attempted audience override',
      }),
    }, { origin: ORIGIN, cookie: jar.header(), accept: 'application/json' }));
    expect(overrideAudience.status).toBe(403);
    expect(await overrideAudience.json()).toMatchObject({ error: 'not_allowed' });

    // Attempting rollback or deprecate via publish fields is also refused server-side.
    const rollbackViaPublish = await handler(form('/oauth/browser/tool', {
      tool: 'knowledge_publish',
      payload: JSON.stringify({
        ...basePayload,
        create: undefined,
        baseRevisionId: updatedBody.revisionId,
        change: 'rolled-back',
        note: 'Attempted rollback',
      }),
    }, { origin: ORIGIN, cookie: jar.header(), accept: 'application/json' }));
    expect(rollbackViaPublish.status).toBe(403);
    expect(await rollbackViaPublish.json()).toMatchObject({ error: 'not_allowed' });
  });

  it('refreshes expired access tokens, honors kill switch, and revokes without affecting sibling bots', async () => {
    const handler = buildBrowserHandler(false);
    const originalHandler = w.handler;
    w.handler = handler;
    let siblingRefresh: string;
    try {
      siblingRefresh = (await link(w, { clientId: EDITOR_CLIENT, redirect: EDITOR_REDIRECT })).tokens.refresh_token ?? '';
    } finally {
      w.handler = originalHandler;
    }
    const { jar } = await connectBrowser(handler);

    // Expire the access token; next call transparently refreshes via the HttpOnly refresh cookie.
    const oldAccess = jar.get(BROWSER_ACCESS_COOKIE);
    w.clock.ms += 400_000;
    const refreshed = await handler(form('/oauth/browser/tool', { tool: 'idk_health' }, {
      origin: ORIGIN, cookie: jar.header(), accept: 'application/json',
    }));
    expect(refreshed.status).toBe(200);
    jar.absorb(refreshed);
    expect(jar.get(BROWSER_ACCESS_COOKIE)).not.toBe(oldAccess);

    // Steward kill switch stops browser tool calls.
    await engageKillSwitch(w);
    const stopped = await handler(form('/oauth/browser/tool', { tool: 'idk_health' }, {
      origin: ORIGIN, cookie: jar.header(), accept: 'application/json',
    }));
    expect(stopped.status).toBe(503);
    expect(await stopped.json()).toMatchObject({ error: 'switched_off' });
    await w.db.admin(`DELETE FROM idk.kill_switches`);

    // Disconnect revokes the browser grant while sibling bot remains unaffected.
    const disconnected = await handler(form('/oauth/browser/disconnect', {}, { origin: ORIGIN, cookie: jar.header() }));
    expect(disconnected.status).toBe(303);
    const afterDisconnect = await handler(form('/oauth/browser/tool', { tool: 'idk_health' }, {
      origin: ORIGIN, cookie: jar.header(), accept: 'application/json',
    }));
    expect(afterDisconnect.status).toBe(401);

    // Sibling bot refreshes and still works.
    const siblingRenewed = await handler(form('/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: siblingRefresh,
      client_id: EDITOR_CLIENT,
    }));
    expect(siblingRenewed.status).toBe(200);
    const { access_token: siblingToken } = await siblingRenewed.json() as { access_token: string };
    const siblingHealth = await handler(mcp(siblingToken, 'tools/call', { name: 'idk_health', arguments: {} }));
    expect(siblingHealth.status).toBe(200);
  });

  it('pairs across two separate browsers: bot starts, operator approves in own browser, bot completes', async () => {
    const handler = buildBrowserHandler(false);
    const botJar = new Jar();
    const operatorJar = new Jar();
    const readerJar = new Jar();

    // 1. Bot browser (unauthenticated as any Rock person) starts pairing.
    const started = await handler(form('/oauth/browser/pair', { client_id: BROWSER_CLIENT }, { origin: ORIGIN }));
    expect(started.status).toBe(200);
    botJar.absorb(started);
    expect(botJar.has(BROWSER_PKCE_COOKIE)).toBe(true);
    const startHtml = await started.text();
    const pairMatch = /id="pairing-code"[^>]*>([A-Z0-9]{4}-[A-Z0-9]{4})</.exec(startHtml);
    expect(pairMatch).not.toBeNull();
    const pairCode = pairMatch?.[1] ?? '';

    // 2. Completing before operator approval stays pending and mints no tokens.
    const early = await handler(form('/oauth/browser/complete', {}, { origin: ORIGIN, cookie: botJar.header() }));
    expect(early.status).toBe(200);
    expect(await early.text()).toContain('Waiting for operator approval');
    expect(botJar.has(BROWSER_ACCESS_COOKIE)).toBe(false);

    // 3. Unauthenticated /approve redirects to sign-in; non-operator gets 403.
    const unauthApprove = await handler(new Request(`${ORIGIN}/oauth/browser/approve`));
    expect(unauthApprove.status).toBe(302);
    expect(unauthApprove.headers.get('location')).toBe(`${ORIGIN}/auth/sign-in?return=%2Foauth%2Fbrowser%2Fapprove`);

    readerJar.setRaw(await sessionCookie(w, READER_ROCK_ID));
    const readerGet = await handler(new Request(`${ORIGIN}/oauth/browser/approve`, { headers: { cookie: readerJar.header() } }));
    expect(readerGet.status).toBe(403);
    const readerPost = await handler(form('/oauth/browser/approve', {
      action: 'decide', pair_code: pairCode, decision: 'approve', scope: ['health:read'],
    }, { origin: ORIGIN, cookie: readerJar.header() }));
    expect(readerPost.status).toBe(403);

    // 4. Operator signs into their OWN separate browser and looks up the pairing code.
    operatorJar.setRaw(await sessionCookie(w, OPERATOR_ROCK_ID));
    const approveForm = await handler(new Request(`${ORIGIN}/oauth/browser/approve`, { headers: { cookie: operatorJar.header() } }));
    expect(approveForm.status).toBe(200);

    const review = await handler(form('/oauth/browser/approve', {
      action: 'lookup', pair_code: pairCode.toLowerCase().replace('-', ' '),
    }, { origin: ORIGIN, cookie: operatorJar.header() }));
    expect(review.status).toBe(200);
    const reviewHtml = await review.text();
    expect(reviewHtml).toContain(BOT);
    expect(reviewHtml).toContain(BROWSER_CLIENT);
    expect(reviewHtml).toContain('preview');
    expect(reviewHtml).not.toMatch(/roll back|deprecate|change sources/i);

    // 5. Operator approves in their own browser; operator browser receives NO bot cookies.
    const approved = await handler(form('/oauth/browser/approve', {
      action: 'decide',
      pair_code: pairCode,
      decision: 'approve',
      scope: ['health:read', 'knowledge:read', 'knowledge:publish', 'offline_access'],
    }, { origin: ORIGIN, cookie: operatorJar.header() }));
    expect(approved.status).toBe(200);
    expect(await approved.text()).toContain('Pairing approved');
    operatorJar.absorb(approved);
    expect(operatorJar.has(BROWSER_ACCESS_COOKIE)).toBe(false);
    expect(operatorJar.has(BROWSER_REFRESH_COOKIE)).toBe(false);

    // 6. Another browser without the bot's PKCE cookie cannot steal the grant.
    const stolen = await handler(form('/oauth/browser/complete', {}, { origin: ORIGIN }));
    expect(stolen.status).toBe(200);
    expect(stolen.headers.getSetCookie().some((c) => c.startsWith(`${BROWSER_ACCESS_COOKIE}=idk_`))).toBe(false);

    // 7. Bot's own browser completes pairing and receives HttpOnly publisher cookies.
    const completed = await handler(form('/oauth/browser/complete', {}, { origin: ORIGIN, cookie: botJar.header() }));
    expect(completed.status).toBe(303);
    expect(completed.headers.get('location')).toBe(`${ORIGIN}/oauth/browser`);
    botJar.absorb(completed);
    expect(botJar.has(BROWSER_PKCE_COOKIE)).toBe(false);
    expect(botJar.has(BROWSER_ACCESS_COOKIE)).toBe(true);
    expect(botJar.has(BROWSER_REFRESH_COOKIE)).toBe(true);

    // 8. Bot browser is connected as worker:bananabot with only the 6 authorized tools.
    const workspace = await handler(new Request(`${ORIGIN}/oauth/browser`, { headers: { cookie: botJar.header() } }));
    expect(workspace.status).toBe(200);
    const wsHtml = await workspace.text();
    expect(wsHtml).toContain(BOT);
    expect(wsHtml).toContain('data-tool="knowledge_publish"');
    expect(wsHtml).not.toContain('data-tool="sources_update"');

    const health = await handler(form('/oauth/browser/tool', { tool: 'idk_health' }, {
      origin: ORIGIN, cookie: botJar.header(), accept: 'application/json',
    }));
    expect(health.status).toBe(200);
    const denied = await handler(form('/oauth/browser/tool', { tool: 'knowledge_rollback' }, {
      origin: ORIGIN, cookie: botJar.header(), accept: 'application/json',
    }));
    expect(denied.status).toBe(403);
  });

  it('denies cross-browser pairing cleanly without creating a grant', async () => {
    const handler = buildBrowserHandler(false);
    const botJar = new Jar();
    const operatorJar = new Jar();
    operatorJar.setRaw(await sessionCookie(w, OPERATOR_ROCK_ID));

    const started = await handler(form('/oauth/browser/pair', { client_id: BROWSER_CLIENT }, { origin: ORIGIN }));
    botJar.absorb(started);
    const pairCode = /id="pairing-code"[^>]*>([A-Z0-9]{4}-[A-Z0-9]{4})</.exec(await started.text())?.[1] ?? '';

    const denied = await handler(form('/oauth/browser/approve', {
      action: 'decide', pair_code: pairCode, decision: 'deny',
    }, { origin: ORIGIN, cookie: operatorJar.header() }));
    expect(denied.status).toBe(200);
    expect(await denied.text()).toContain('Pairing denied');

    const completed = await handler(form('/oauth/browser/complete', {}, { origin: ORIGIN, cookie: botJar.header() }));
    expect(completed.status).toBe(200);
    expect(await completed.text()).toContain('Pairing expired, was denied, or was already used');
    expect(await w.db.admin('SELECT 1 FROM idk.oauth_grants')).toHaveLength(0);
  });
});

describe('IDK_WORKER_TOOLS direct worker route scoping', () => {
  it('parses valid tool limits and fails closed on invalid settings', () => {
    const cfg = stewardConfigFromEnv({
      IDK_WORKER_SUBJECTS: 'worker:synthetic-repo',
      IDK_WORKER_TOOLS: ALLOWED_TOOLS.join(','),
      IDK_WORKER_FORBID_AUDIENCE_CHANGE: 'enabled',
    });
    expect(cfg.workerToolLimits?.subjects.has('worker:synthetic-repo')).toBe(true);
    expect([...(cfg.workerToolLimits?.tools ?? [])].sort()).toEqual([...ALLOWED_TOOLS].sort());
    expect(cfg.workerToolLimits?.forbidAudienceChange).toBe(true);

    expect(() => stewardConfigFromEnv({ IDK_WORKER_TOOLS: 'idk_health' })).toThrow();
    expect(() => stewardConfigFromEnv({ IDK_WORKER_SUBJECTS: 'worker:synthetic-repo', IDK_WORKER_TOOLS: 'nope' })).toThrow();
    expect(() => stewardConfigFromEnv({ IDK_WORKER_SUBJECTS: 'worker:synthetic-repo', IDK_WORKER_TOOLS: 'idk_health', IDK_WORKER_FORBID_AUDIENCE_CHANGE: 'yes' })).toThrow();
  });

  it('enforces allowed routes and forbids rollback, source writes, gaps, and audience overrides for restricted worker JWTs', async () => {
    const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
    const pubJwk = { ...(await exportJWK(publicKey)), kid: 'synthetic-repo-1' };
    const subject = 'worker:synthetic-repo';
    const issuer = 'https://repo-publisher.example.test';
    const audience = 'idk-preview:steward';
    const verifier = createWorkerTokenVerifier({
      issuer, audience, publicKeys: [pubJwk], subjects: [subject], now: () => w.clock.ms,
    });
    const mint = async (scopes: string[]) => new SignJWT({ scope: scopes.join(' ') })
      .setProtectedHeader({ alg: 'EdDSA', typ: WORKER_TOKEN_TYPE, kid: 'synthetic-repo-1' })
      .setIssuer(issuer).setAudience(audience).setSubject(subject).setJti(randomUUID())
      .setIssuedAt(Math.floor(w.clock.ms / 1000)).setExpirationTime(Math.floor(w.clock.ms / 1000) + 120)
      .sign(privateKey);

    const auth = {
      person: async () => null,
      worker: async (request: Request) => {
        const raw = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
        const verified = await verifier.verify(raw);
        return verified === null ? null : { kind: 'worker' as const, principal: { kind: 'worker' as const, id: verified.subject }, scopes: verified.scopes };
      },
    };
    const steward = createSteward({
      db: w.db, auth,
      publisher: new PostgresKnowledgePublisher({ db: w.db, now: () => (w.clock.ms += 1000), linkHosts: [] }),
      people: new FakePeople(), cronSecret: undefined, clock: () => w.clock.ms, sealer: testSealer(),
      config: {
        serviceOrigin: ORIGIN, gapSendsPerDay: 10, gapMaxPayloadBytes: 131_072, chatMessagesPerDay: 5,
        followUpsPerQuestion: 10, operatorAnswersPerDay: 50, deliveryEnabled: false, chatSpaces: [],
        stewardSubject: BOT, runnerActor: 'runner:steward',
        workerToolLimits: { subjects: new Set([subject]), tools: new Set(ALLOWED_TOOLS), forbidAudienceChange: true },
      },
    });
    const svc = createService({ environment: 'test', modelMode: 'mock', routes: steward.routes });
    const jwt = await mint(['health:read', 'knowledge:read', 'knowledge:publish', 'gaps:read', 'gaps:write']);
    const req = (method: string, path: string, body?: unknown) => svc(new Request(`${ORIGIN}${path}`, {
      method,
      headers: { authorization: `Bearer ${jwt}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }));

    expect((await req('GET', '/v1/steward/health')).status).toBe(200);
    expect((await req('GET', '/v1/steward/articles')).status).toBe(200);
    expect((await req('GET', '/v1/steward/sources')).status).toBe(200);

    // Disallowed routes refused 403 even though token carried broad scopes.
    expect((await req('GET', '/v1/steward/gaps')).status).toBe(403);
    expect((await req('POST', '/v1/steward/rollback', { articleId: randomUUID(), expectedRevisionId: randomUUID(), reason: 'no' })).status).toBe(403);
    expect((await req('POST', '/v1/steward/deprecate', { articleId: randomUUID(), expectedRevisionId: randomUUID(), reason: 'no' })).status).toBe(403);
    expect((await req('PUT', '/v1/steward/sources/synthetic-new', {
      expectedVersion: null, version: '1', enabled: true, audienceKeys: ['staff'], campusKeys: ['MNL'], coversCentral: false, connectorKey: 'synthetic',
    })).status).toBe(403);

    // Publish works for new article and refuses audience override on update.
    await w.db.admin(`INSERT INTO idk.source_registry (id, version, enabled, audience_keys, campus_keys, connector_key, title, kind)
      VALUES ('synthetic-repo-src', '1', true, '{signed-in,leaders,staff,admins}', '{MNL,BNE,SEL}', 'synthetic', 'Synthetic Repo SOP', 'Decision record')`);
    const articleId = randomUUID();
    const base = {
      articleId, baseRevisionId: null, create: { slug: 'synthetic-repo-guide' },
      settings: { audiences: ['staff'], campuses: ['MNL'], kind: 'guide', state: 'active' },
      title: 'Synthetic repo guide', summary: 'Synthetic.',
      blocks: [{ t: 'answer', text: 'Synthetic repo answer.[^1]' }],
      change: 'published', note: 'initial',
      sources: [{ sourceId: 'synthetic-repo-src', sourceVersion: '1', evidenceId: 'ev-1' }],
    };
    const created = await req('POST', '/v1/steward/publish', base);
    expect(created.status).toBe(200);
    const { revisionId } = await created.json() as { revisionId: string };
    const override = await req('POST', '/v1/steward/publish', {
      ...base, create: undefined, baseRevisionId: revisionId, change: 'updated',
      settings: { audiences: ['signed-in', 'staff'], campuses: ['MNL'], kind: 'guide', state: 'active' },
    });
    expect(override.status).toBe(403);
  });

  it('holds a restricted worker JWT to the same chat limits over HTTP as through MCP', async () => {
    const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
    const pubJwk = { ...(await exportJWK(publicKey)), kid: 'synthetic-chat-1' };
    const subject = 'worker:synthetic-chat';
    const issuer = 'https://chat-worker.example.test';
    const audience = 'idk-preview:steward';
    const verifier = createWorkerTokenVerifier({ issuer, audience, publicKeys: [pubJwk], subjects: [subject], now: () => w.clock.ms });
    const jwt = await new SignJWT({ scope: 'health:read gaps:read gaps:write escalations:write' })
      .setProtectedHeader({ alg: 'EdDSA', typ: WORKER_TOKEN_TYPE, kid: 'synthetic-chat-1' })
      .setIssuer(issuer).setAudience(audience).setSubject(subject).setJti(randomUUID())
      .setIssuedAt(Math.floor(w.clock.ms / 1000)).setExpirationTime(Math.floor(w.clock.ms / 1000) + 120)
      .sign(privateKey);
    const auth = {
      person: async () => null,
      worker: async (request: Request) => {
        const raw = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
        const verified = await verifier.verify(raw);
        return verified === null ? null : { kind: 'worker' as const, principal: { kind: 'worker' as const, id: verified.subject }, scopes: verified.scopes };
      },
    };
    const steward = createSteward({
      db: w.db, auth,
      publisher: new PostgresKnowledgePublisher({ db: w.db, now: () => (w.clock.ms += 1000), linkHosts: [] }),
      people: new FakePeople(), cronSecret: undefined, clock: () => w.clock.ms, sealer: testSealer(),
      config: {
        serviceOrigin: ORIGIN, gapSendsPerDay: 10, gapMaxPayloadBytes: 131_072, chatMessagesPerDay: 5,
        followUpsPerQuestion: 10, operatorAnswersPerDay: 50, deliveryEnabled: false, chatSpaces: ['synthetic-space'],
        stewardSubject: BOT, runnerActor: 'runner:steward',
        workerToolLimits: { subjects: new Set([subject]), tools: new Set([...ALLOWED_TOOLS, 'chat_queue_message']), forbidAudienceChange: true },
      },
    });
    const svc = createService({ environment: 'test', modelMode: 'mock', routes: steward.routes });
    const chat = (recipient: unknown) => svc(new Request(`${ORIGIN}/v1/steward/chat-messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ key: `synthetic-${randomUUID()}`, text: 'Synthetic note from B3.', recipient }),
    }));
    // Without the follow-up tool, no message to an asker; without the questions tool, no question named.
    expect((await chat({ kind: 'asker', caseId: randomUUID() })).status).toBe(403);
    expect((await chat({ kind: 'space', space: 'synthetic-space', caseId: randomUUID() })).status).toBe(403);
    // A space message naming no question is what the chat tool alone allows.
    expect((await chat({ kind: 'space', space: 'synthetic-space' })).status).toBe(201);
  });
});
