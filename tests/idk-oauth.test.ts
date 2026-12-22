// The Dots bridge's authorization server: metadata, consent by an operator, code + PKCE, refresh
// rotation and reuse detection, revocation, the kill switch and environment binding.
// Synthetic people, clients and hosts; keys per run; no network.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database, Queryable } from '../src/ports/idk/database.js';
import { dotsBridgeConfigFromEnv, DotsBridgeConfigError } from '../src/service/idk/oauth/config.js';
import { BridgeStore } from '../src/service/idk/oauth/store.js';
import {
  ALL_SCOPES, authorizeUrl, CIMD_CLIENT, createBridgeWorld, engageKillSwitch, form, link, mcp, OPERATOR_ROCK_ID, ORIGIN,
  OTHER_REDIRECT, pkce, PROD_ORIGIN, READER_ROCK_ID, REDIRECT, requestIdOf, resetBridge, sessionCookie, STATIC_CLIENT,
  withRequestCookie, type Bridge,
} from './idk-oauth-support.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let w: Bridge;
beforeAll(async () => { w = await createBridgeWorld(); });
afterAll(async () => { await w.db.close(); });
beforeEach(async () => { await resetBridge(w); });

const json = async <T = Record<string, unknown>>(response: Response) => await response.json() as T;
const health = (token: string) => mcp(token, 'tools/call', { name: 'idk_health', arguments: {} });

async function consentPage(rockId: string | null, params: Record<string, string> = {}) {
  const { challenge } = pkce();
  const headers: Record<string, string> = {};
  if (rockId !== null) headers['cookie'] = await sessionCookie(w, rockId);
  return w.handler(new Request(authorizeUrl({
    response_type: 'code', client_id: CIMD_CLIENT, redirect_uri: REDIRECT, code_challenge: challenge,
    code_challenge_method: 'S256', state: 'synthetic-state', scope: ALL_SCOPES, ...params,
  }), { headers }));
}

describe('metadata', () => {
  it('publishes RFC 8414 metadata: code + S256 only, public clients, CIMD, iss on redirects, no registration', async () => {
    const meta = await json(await w.handler(new Request(`${ORIGIN}/.well-known/oauth-authorization-server`)));
    expect(meta).toMatchObject({
      issuer: ORIGIN, authorization_endpoint: `${ORIGIN}/oauth/authorize`, token_endpoint: `${ORIGIN}/oauth/token`,
      revocation_endpoint: `${ORIGIN}/oauth/revoke`, response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'], client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });
    expect(meta['scopes_supported']).toContain('offline_access');
    expect(meta).not.toHaveProperty('registration_endpoint');
  });

  it('publishes RFC 9728 protected resource metadata at the root and the path-inserted URL, without offline_access', async () => {
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
      const meta = await json<{ resource: string; authorization_servers: string[]; scopes_supported: string[] }>(
        await w.handler(new Request(`${ORIGIN}${path}`)));
      expect(meta.resource).toBe(`${ORIGIN}/mcp`);
      expect(meta.authorization_servers).toEqual([ORIGIN]);
      expect(meta.scopes_supported).not.toContain('offline_access');
      expect(meta.scopes_supported).not.toContain('jobs:run');
    }
  });
});

describe('the authorization code flow', () => {
  it('links the client to the worker subject after an operator approves, and the token reaches the control plane', async () => {
    const linked = await link(w);
    expect(linked.tokens.token_type).toBe('Bearer');
    expect(linked.tokens.expires_in).toBe(300);
    expect(linked.tokens.access_token).toMatch(/^idk_preview_at_/);
    expect(linked.tokens.refresh_token).toMatch(/^idk_preview_rt_/);
    expect(linked.tokens.scope.split(' ')).toContain('knowledge:publish');
    const called = await json<{ result: { isError: boolean; structuredContent: { version: number } } }>(
      await w.handler(health(linked.tokens.access_token)));
    expect(called.result.isError).toBe(false);
    expect(called.result.structuredContent.version).toBe(1);
    // Stored hashed: no raw credential is anywhere in the database.
    const rows = await w.db.admin<{ token_hash: string }>('SELECT token_hash FROM idk.oauth_tokens');
    expect(rows.every((r) => /^[a-f0-9]{64}$/.test(r.token_hash))).toBe(true);
    expect(rows.some((r) => r.token_hash.includes(linked.tokens.access_token))).toBe(false);
    const grants = await w.db.admin<{ subject: string; approved_by: string }>('SELECT subject, approved_by FROM idk.oauth_grants');
    expect(grants).toEqual([{ subject: 'worker:synthetic-bananabot', approved_by: `person:preview:${OPERATOR_ROCK_ID}` }]);
    const audit = await w.db.admin<{ actor_kind: string; action: string }>('SELECT actor_kind, action FROM idk.audit_log ORDER BY id');
    expect(audit.map((a) => `${a.actor_kind}:${a.action}`)).toEqual(expect.arrayContaining([
      'person:admin.oauth.approve', 'worker:oauth.token.issue', 'worker:mcp.tool.call',
    ]));
    // The client fetched its metadata document from the allowlisted URL only.
    expect(w.metadataFetches.every((url) => url === CIMD_CLIENT)).toBe(true);
  });

  it('returns state and iss (RFC 9207) with the code', async () => {
    const { challenge } = pkce();
    const cookie = await sessionCookie(w, OPERATOR_ROCK_ID);
    const page = await w.handler(new Request(authorizeUrl({ response_type: 'code', client_id: CIMD_CLIENT, redirect_uri: REDIRECT,
      code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', scope: 'health:read' }), { headers: { cookie } }));
    const html = await page.text();
    expect(html).toContain('worker:synthetic-bananabot');
    expect(html).toContain('Synthetic Chat');
    const decided = await w.handler(form('/oauth/authorize', { request_id: requestIdOf(html), decision: 'approve',
      scope: 'health:read' }, { cookie: withRequestCookie(page, cookie), origin: ORIGIN }));
    expect(decided.status).toBe(302);
    const location = new URL(decided.headers.get('location') ?? '');
    expect(`${location.origin}${location.pathname}`).toBe(REDIRECT);
    expect(location.searchParams.get('state')).toBe('xyz');
    expect(location.searchParams.get('iss')).toBe(ORIGIN);
    expect(location.searchParams.get('code')).toMatch(/^idk_preview_ac_/);
  });

  it('refuses the wrong PKCE verifier', async () => {
    const { challenge } = pkce();
    const cookie = await sessionCookie(w, OPERATOR_ROCK_ID);
    const page = await w.handler(new Request(authorizeUrl({ response_type: 'code', client_id: CIMD_CLIENT, redirect_uri: REDIRECT,
      code_challenge: challenge, code_challenge_method: 'S256', scope: 'health:read' }), { headers: { cookie } }));
    const decided = await w.handler(form('/oauth/authorize', { request_id: requestIdOf(await page.text()), decision: 'approve',
      scope: 'health:read' }, { cookie: withRequestCookie(page, cookie), origin: ORIGIN }));
    const code = new URL(decided.headers.get('location') ?? '').searchParams.get('code') ?? '';
    const wrong = await w.handler(form('/oauth/token', { grant_type: 'authorization_code', code, redirect_uri: REDIRECT,
      code_verifier: pkce().verifier, client_id: CIMD_CLIENT }));
    expect(wrong.status).toBe(400);
    expect(await json(wrong)).toEqual({ error: 'invalid_grant' });
  });

  it('refuses plain PKCE and a missing challenge, at the redirect', async () => {
    const plain = await consentPage(OPERATOR_ROCK_ID, { code_challenge_method: 'plain' });
    expect(plain.status).toBe(302);
    expect(new URL(plain.headers.get('location') ?? '').searchParams.get('error')).toBe('invalid_request');
    const missing = await consentPage(OPERATOR_ROCK_ID, { code_challenge: '' });
    expect(new URL(missing.headers.get('location') ?? '').searchParams.get('error')).toBe('invalid_request');
  });

  it('never redirects to an address off the allowlist, or one the client metadata does not list', async () => {
    for (const redirect of ['https://evil.example.test/callback', OTHER_REDIRECT]) {
      const page = await consentPage(OPERATOR_ROCK_ID, { redirect_uri: redirect });
      expect(page.status).toBe(400);
      expect(page.headers.get('location')).toBeNull();
    }
    const unknownClient = await consentPage(OPERATOR_ROCK_ID, { client_id: 'https://evil.example.test/client.json' });
    expect(unknownClient.status).toBe(400);
  });

  it('refuses a code exchanged with a different redirect URI', async () => {
    const { challenge, verifier } = pkce();
    const cookie = await sessionCookie(w, OPERATOR_ROCK_ID);
    const page = await w.handler(new Request(authorizeUrl({ response_type: 'code', client_id: STATIC_CLIENT,
      redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', scope: 'health:read' }), { headers: { cookie } }));
    const decided = await w.handler(form('/oauth/authorize', { request_id: requestIdOf(await page.text()), decision: 'approve',
      scope: 'health:read' }, { cookie: withRequestCookie(page, cookie), origin: ORIGIN }));
    const code = new URL(decided.headers.get('location') ?? '').searchParams.get('code') ?? '';
    const wrong = await w.handler(form('/oauth/token', { grant_type: 'authorization_code', code, redirect_uri: OTHER_REDIRECT,
      code_verifier: verifier, client_id: STATIC_CLIENT }));
    expect(await json(wrong)).toEqual({ error: 'invalid_grant' });
  });

  it('sends a signed-out visitor to sign in, and refuses rather than loops if they come back without access', async () => {
    const signedOut = await consentPage(null);
    expect(signedOut.status).toBe(302);
    const location = new URL(signedOut.headers.get('location') ?? '');
    expect(location.pathname).toBe('/auth/sign-in');
    const back = location.searchParams.get('return') ?? '';
    expect(back).toMatch(/^\/oauth\/authorize\?request_id=idk_preview_rq_.+&after_sign_in=1$/);
    const again = await w.handler(new Request(`${ORIGIN}${back}`, { headers: { cookie: withRequestCookie(signedOut, '') } }));
    expect(again.status).toBe(403);
    expect(await w.db.admin('SELECT 1 FROM idk.oauth_grants')).toHaveLength(0);
  });

  it('refuses a signed-in person without operate, on the page and on the form', async () => {
    const page = await consentPage(READER_ROCK_ID);
    expect(page.status).toBe(403);
    // Even with a live request id from an operator's page, a non-operator cannot decide it.
    const operatorPage = await consentPage(OPERATOR_ROCK_ID);
    const requestId = requestIdOf(await operatorPage.text());
    const cookie = await sessionCookie(w, READER_ROCK_ID);
    const decided = await w.handler(form('/oauth/authorize', { request_id: requestId, decision: 'approve', scope: 'health:read' },
      { cookie: withRequestCookie(operatorPage, cookie), origin: ORIGIN }));
    expect(decided.status).toBe(403);
    expect(await w.db.admin('SELECT 1 FROM idk.oauth_grants')).toHaveLength(0);
  });

  it('shows and decides a link request only in the browser that started it', async () => {
    // Someone else starts a request while signed out and learns its id from the sign-in redirect.
    const started = await consentPage(null);
    const setCookie = started.headers.getSetCookie().find((c) => c.startsWith('__Host-idk_oauthreq='));
    expect(setCookie).toMatch(/^__Host-idk_oauthreq=[A-Za-z0-9_-]+; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=600$/);
    const back = new URL(started.headers.get('location') ?? '').searchParams.get('return') ?? '';
    const requestId = new URL(`${ORIGIN}${back}`).searchParams.get('request_id') ?? '';
    // They send that link to an operator, whose browser never started it.
    const cookie = await sessionCookie(w, OPERATOR_ROCK_ID);
    const shown = await w.handler(new Request(`${ORIGIN}/oauth/authorize?request_id=${encodeURIComponent(requestId)}`,
      { headers: { cookie } }));
    expect(shown.status).toBe(400);
    expect(await shown.text()).not.toContain('name="request_id"');
    const decided = await w.handler(form('/oauth/authorize', { request_id: requestId, decision: 'approve', scope: 'health:read' },
      { cookie, origin: ORIGIN }));
    expect(decided.status).toBe(400);
    expect(decided.headers.get('location')).toBeNull();
    expect(await w.db.admin('SELECT 1 FROM idk.oauth_grants')).toHaveLength(0);
  });

  it('refuses a decision posted from another origin (CSRF)', async () => {
    const page = await consentPage(OPERATOR_ROCK_ID);
    const cookie = await sessionCookie(w, OPERATOR_ROCK_ID);
    const decided = await w.handler(form('/oauth/authorize', { request_id: requestIdOf(await page.text()), decision: 'approve',
      scope: 'health:read' }, { cookie: withRequestCookie(page, cookie), origin: 'https://evil.example.test' }));
    expect(decided.status).toBe(403);
  });

  it('sends access_denied when the operator denies, and a request id works once', async () => {
    const page = await consentPage(OPERATOR_ROCK_ID);
    const cookie = await sessionCookie(w, OPERATOR_ROCK_ID);
    const requestId = requestIdOf(await page.text());
    const bound = withRequestCookie(page, cookie);
    const denied = await w.handler(form('/oauth/authorize', { request_id: requestId, decision: 'deny' }, { cookie: bound, origin: ORIGIN }));
    expect(new URL(denied.headers.get('location') ?? '').searchParams.get('error')).toBe('access_denied');
    const replay = await w.handler(form('/oauth/authorize', { request_id: requestId, decision: 'approve', scope: 'health:read' },
      { cookie: bound, origin: ORIGIN }));
    expect(replay.status).toBe(400);
  });

  it('serialises approvals for the same client and bot before superseding, so two at once leave one live link', async () => {
    const page = await consentPage(OPERATOR_ROCK_ID);
    const requestId = requestIdOf(await page.text());
    const seen: string[] = [];
    const recording: Database = {
      transaction: (scope, work) => w.db.transaction(scope, (tx) => work({
        query: (text: string, values?: readonly unknown[]) => {
          seen.push(text);
          return tx.query(text, values);
        },
      } as Queryable)),
      close: () => w.db.close(),
    };
    const store = new BridgeStore(recording, w.bridge.config, () => w.clock.ms);
    const decided = await store.decide(`person:preview:${OPERATOR_ROCK_ID}`, requestId, ['health:read']);
    expect(decided?.code).not.toBeNull();
    const lock = seen.findIndex((text) => text.includes('pg_advisory_xact_lock') && text.includes('idk.oauth-grant:'));
    const supersede = seen.findIndex((text) => text.includes('UPDATE idk.oauth_grants'));
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(lock).toBeLessThan(supersede);
  });

  it('lets the operator narrow the scopes, never widen them', async () => {
    const linked = await link(w, { scope: 'health:read knowledge:read', approve: ['health:read', 'knowledge:publish'] });
    expect(linked.tokens.scope).toBe('health:read');
    expect(linked.tokens.refresh_token).toBeUndefined();
  });

  it('a reused authorization code revokes everything it issued', async () => {
    const linked = await link(w);
    const again = await w.handler(form('/oauth/token', { grant_type: 'authorization_code', code: linked.code, redirect_uri: REDIRECT,
      code_verifier: linked.verifier, client_id: CIMD_CLIENT }));
    expect(await json(again)).toEqual({ error: 'invalid_grant' });
    expect((await w.handler(health(linked.tokens.access_token))).status).toBe(401);
  });

  it('a spent code without its verifier is refused and ends nothing', async () => {
    const linked = await link(w);
    const again = await w.handler(form('/oauth/token', { grant_type: 'authorization_code', code: linked.code, redirect_uri: REDIRECT,
      code_verifier: 'not-the-verifier-not-the-verifier-not-the-verifier', client_id: CIMD_CLIENT }));
    expect(await json(again)).toEqual({ error: 'invalid_grant' });
    expect((await w.handler(health(linked.tokens.access_token))).status).toBe(200);
  });

  it('refuses a client that tries to authenticate with a secret (public clients only)', async () => {
    const refused = await w.handler(form('/oauth/token', { grant_type: 'authorization_code', code: 'x', client_id: CIMD_CLIENT,
      client_secret: 'synthetic' }));
    expect(refused.status).toBe(401);
    expect(await json(refused)).toEqual({ error: 'invalid_client' });
  });
});

describe('tokens over time', () => {
  it('expires an access token after its lifetime', async () => {
    const linked = await link(w);
    w.clock.ms += 301_000;
    const expired = await w.handler(health(linked.tokens.access_token));
    expect(expired.status).toBe(401);
    expect(expired.headers.get('www-authenticate')).toContain('error="invalid_token"');
  });

  it('rotates refresh tokens, and a reused refresh token revokes the whole family', async () => {
    const linked = await link(w);
    const first = await json<{ access_token: string; refresh_token: string }>(await w.handler(form('/oauth/token', {
      grant_type: 'refresh_token', refresh_token: linked.tokens.refresh_token ?? '', client_id: CIMD_CLIENT })));
    expect(first.refresh_token).not.toBe(linked.tokens.refresh_token);
    expect((await w.handler(health(first.access_token))).status).toBe(200);
    // The spent refresh token comes back later: someone else holds it.
    w.clock.ms += 11_000;
    const reused = await w.handler(form('/oauth/token', { grant_type: 'refresh_token',
      refresh_token: linked.tokens.refresh_token ?? '', client_id: CIMD_CLIENT }));
    expect(await json(reused)).toEqual({ error: 'invalid_grant' });
    expect((await w.handler(health(first.access_token))).status).toBe(401);
    const next = await w.handler(form('/oauth/token', { grant_type: 'refresh_token', refresh_token: first.refresh_token,
      client_id: CIMD_CLIENT }));
    expect(await json(next)).toEqual({ error: 'invalid_grant' });
    const [grant] = await w.db.admin<{ revoked_reason: string }>('SELECT revoked_reason FROM idk.oauth_grants');
    expect(grant?.revoked_reason).toBe('refresh-reused');
    const audit = await w.db.admin('SELECT 1 FROM idk.audit_log WHERE action = $1', ['oauth.refresh.reuse']);
    expect(audit).toHaveLength(1);
  });

  it('refuses a spent refresh token presented again within moments, without ending the link the first refresh renewed', async () => {
    const linked = await link(w);
    const first = await json<{ access_token: string; refresh_token: string }>(await w.handler(form('/oauth/token', {
      grant_type: 'refresh_token', refresh_token: linked.tokens.refresh_token ?? '', client_id: CIMD_CLIENT })));
    // A second worker of the same client refreshes with the same token a moment later.
    w.clock.ms += 2_000;
    const racing = await w.handler(form('/oauth/token', { grant_type: 'refresh_token',
      refresh_token: linked.tokens.refresh_token ?? '', client_id: CIMD_CLIENT }));
    expect(await json(racing)).toEqual({ error: 'invalid_grant' });
    expect((await w.handler(health(first.access_token))).status).toBe(200);
    const next = await json<{ refresh_token?: string }>(await w.handler(form('/oauth/token', { grant_type: 'refresh_token',
      refresh_token: first.refresh_token, client_id: CIMD_CLIENT })));
    expect(next.refresh_token).toMatch(/^idk_preview_rt_/);
    const [grant] = await w.db.admin<{ revoked_at: unknown }>('SELECT revoked_at FROM idk.oauth_grants');
    expect(grant?.revoked_at).toBeNull();
  });

  it('narrows only the access token on a refresh, so the link keeps working with its full scope', async () => {
    const linked = await link(w);
    const granted = linked.tokens.scope.split(' ');
    const narrowed = await json<{ access_token: string; refresh_token?: string; scope: string }>(await w.handler(form('/oauth/token', {
      grant_type: 'refresh_token', refresh_token: linked.tokens.refresh_token ?? '', client_id: CIMD_CLIENT, scope: 'health:read' })));
    expect(narrowed.scope).toBe('health:read');
    expect(narrowed.refresh_token).toMatch(/^idk_preview_rt_/);
    expect((await w.handler(health(narrowed.access_token))).status).toBe(200);
    const [stored] = await w.db.admin<{ scopes: string[] }>(
      `SELECT scopes FROM idk.oauth_tokens WHERE kind = 'refresh' AND rotated_at IS NULL AND revoked_at IS NULL`);
    expect([...(stored?.scopes ?? [])].sort()).toEqual([...granted].sort());
    // The next refresh, with no scope, gets the full grant back.
    const full = await json<{ refresh_token?: string; scope: string }>(await w.handler(form('/oauth/token', {
      grant_type: 'refresh_token', refresh_token: narrowed.refresh_token ?? '', client_id: CIMD_CLIENT })));
    expect(full.scope.split(' ').sort()).toEqual([...granted].sort());
    expect(full.refresh_token).toMatch(/^idk_preview_rt_/);
    const [grant] = await w.db.admin<{ revoked_at: unknown }>('SELECT revoked_at FROM idk.oauth_grants');
    expect(grant?.revoked_at).toBeNull();
  });

  it('refuses a refresh that asks for offline access and no tool scope, and spends nothing', async () => {
    const linked = await link(w);
    const refused = await w.handler(form('/oauth/token', {
      grant_type: 'refresh_token', refresh_token: linked.tokens.refresh_token ?? '', client_id: CIMD_CLIENT, scope: 'offline_access' }));
    expect(refused.status).toBe(400);
    expect(await json(refused)).toMatchObject({ error: 'invalid_scope' });
    const again = await w.handler(form('/oauth/token', {
      grant_type: 'refresh_token', refresh_token: linked.tokens.refresh_token ?? '', client_id: CIMD_CLIENT }));
    expect(again.status).toBe(200);
  });

  it('a second approved link for the same client and bot supersedes the first, and ends its tokens', async () => {
    const first = await link(w);
    const second = await link(w);
    expect((await w.handler(health(first.tokens.access_token))).status).toBe(401);
    const refreshed = await w.handler(form('/oauth/token', { grant_type: 'refresh_token',
      refresh_token: first.tokens.refresh_token ?? '', client_id: CIMD_CLIENT }));
    expect(await json(refreshed)).toEqual({ error: 'invalid_grant' });
    expect((await w.handler(health(second.tokens.access_token))).status).toBe(200);
    const grants = await w.db.admin<{ revoked_reason: string | null }>(
      'SELECT revoked_reason FROM idk.oauth_grants ORDER BY approved_at, revoked_reason NULLS LAST');
    expect(grants.map((g) => g.revoked_reason).sort()).toEqual([null, 'superseded'].sort());
  });

  it('refuses a refresh token presented by another client', async () => {
    const linked = await link(w);
    const refused = await w.handler(form('/oauth/token', { grant_type: 'refresh_token',
      refresh_token: linked.tokens.refresh_token ?? '', client_id: STATIC_CLIENT }));
    expect(await json(refused)).toEqual({ error: 'invalid_grant' });
  });

  it('revokes: a refresh token takes its grant with it; unknown tokens still answer 200', async () => {
    const linked = await link(w);
    const revoked = await w.handler(form('/oauth/revoke', { token: linked.tokens.refresh_token ?? '', client_id: CIMD_CLIENT }));
    expect(revoked.status).toBe(200);
    expect((await w.handler(health(linked.tokens.access_token))).status).toBe(401);
    const unknown = await w.handler(form('/oauth/revoke', { token: 'nonsense', client_id: CIMD_CLIENT }));
    expect(unknown.status).toBe(200);
  });

  it('stops reading a form sent with no length at its limit', async () => {
    let pulled = 0;
    const chunk = new TextEncoder().encode('a'.repeat(1024));
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += chunk.length;
        if (pulled > 1_000_000) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const sent = await w.handler(new Request(`${ORIGIN}/oauth/token`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, duplex: 'half',
    } as RequestInit));
    expect(sent.status).toBe(400);
    expect(pulled).toBeLessThan(64 * 1024);
  });

  it('lets an operator list and revoke links', async () => {
    const linked = await link(w);
    const cookie = await sessionCookie(w, OPERATOR_ROCK_ID);
    const listed = await json<{ grants: { id: string }[] }>(await w.handler(new Request(`${ORIGIN}/v1/admin/mcp/grants`,
      { headers: { cookie } })));
    expect(listed.grants).toHaveLength(1);
    const readerCookie = await sessionCookie(w, READER_ROCK_ID);
    expect((await w.handler(new Request(`${ORIGIN}/v1/admin/mcp/grants`, { headers: { cookie: readerCookie } }))).status).toBe(404);
    const revoked = await w.handler(new Request(`${ORIGIN}/v1/admin/mcp/grants/${listed.grants[0]?.id ?? ''}/revoke`,
      { method: 'POST', headers: { cookie, origin: ORIGIN } }));
    expect(revoked.status).toBe(200);
    expect((await w.handler(health(linked.tokens.access_token))).status).toBe(401);
  });
});

describe('the kill switch and the environment', () => {
  it('blocks issuance at both endpoints and every tool call while engaged', async () => {
    const linked = await link(w);
    await engageKillSwitch(w);
    const refreshed = await w.handler(form('/oauth/token', { grant_type: 'refresh_token',
      refresh_token: linked.tokens.refresh_token ?? '', client_id: CIMD_CLIENT }));
    expect(refreshed.status).toBe(503);
    expect(await json(refreshed)).toEqual({ error: 'temporarily_unavailable' });
    const page = await consentPage(OPERATOR_ROCK_ID);
    expect(new URL(page.headers.get('location') ?? '').searchParams.get('error')).toBe('temporarily_unavailable');
    const called = await json<{ result: { isError: boolean; structuredContent: { error: string } } }>(
      await w.handler(health(linked.tokens.access_token)));
    expect(called.result).toMatchObject({ isError: true, structuredContent: { error: 'switched_off' } });
  });

  it('a preview token is never valid in production, even over the same database', async () => {
    const linked = await link(w);
    const production = w.build('production', PROD_ORIGIN);
    const call = new Request(`${PROD_ORIGIN}/mcp`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${linked.tokens.access_token}`,
        'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect((await production(call)).status).toBe(401);
    const refreshed = await production(form('/oauth/token', { grant_type: 'refresh_token',
      refresh_token: linked.tokens.refresh_token ?? '', client_id: CIMD_CLIENT }, {}, PROD_ORIGIN));
    expect(await json(refreshed)).toEqual({ error: 'invalid_grant' });
    // The preview token still works where it was issued.
    expect((await w.handler(health(linked.tokens.access_token))).status).toBe(200);
  });
});

describe('configuration', () => {
  it('is off unless both allowlists are set, and refuses half or loose configuration', () => {
    expect(dotsBridgeConfigFromEnv({}, 'preview', ORIGIN, 'worker:b')).toBeUndefined();
    expect(() => dotsBridgeConfigFromEnv({ IDK_MCP_CLIENT_IDS: CIMD_CLIENT }, 'preview', ORIGIN, 'worker:b'))
      .toThrow(DotsBridgeConfigError);
    expect(() => dotsBridgeConfigFromEnv({ IDK_MCP_CLIENT_IDS: CIMD_CLIENT, IDK_MCP_REDIRECT_URIS: 'http://x.example.test/cb' },
      'preview', ORIGIN, 'worker:b')).toThrow(DotsBridgeConfigError);
    expect(() => dotsBridgeConfigFromEnv({ IDK_MCP_CLIENT_IDS: CIMD_CLIENT, IDK_MCP_REDIRECT_URIS: REDIRECT,
      IDK_MCP_ACCESS_TOKEN_SECONDS: '3600' }, 'preview', ORIGIN, 'worker:b')).toThrow(DotsBridgeConfigError);
    const config = dotsBridgeConfigFromEnv({ IDK_MCP_CLIENT_IDS: CIMD_CLIENT, IDK_MCP_REDIRECT_URIS: REDIRECT }, 'preview',
      ORIGIN, 'worker:b');
    expect(config).toMatchObject({ issuer: ORIGIN, resource: `${ORIGIN}/mcp`, accessTokenSeconds: 300 });
  });
});
