// More than one bot on the bridge: each client acts only as its own worker subject, within its own
// tool list, and one bot's link, tokens and addresses are useless to another. Synthetic data; no network.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dotsBridgeConfigFromEnv, DotsBridgeConfigError, identityOfClient, identityScopes } from '../src/service/idk/oauth/config.js';
import { PostgresKnowledgePublisher } from '../src/service/idk/knowledge/publisher.js';
import { TOOLS } from '../src/service/idk/mcp/tools.js';
import { OPEN_ARTICLE, OPEN_REVISION } from './idk-steward-support.js';
import {
  ALL_SCOPES, ARTICLE_TOOLS, authorizeUrl, BOT, bridgeConfig, CIMD_CLIENT, createBridgeWorld, EDITOR, EDITOR_CLIENT, EDITOR_REDIRECT, EDITOR_TOOLS,
  engageKillSwitch, form, link, mcp, OPERATOR_ROCK_ID, ORIGIN, pkce, REDIRECT, requestIdOf, withRequestCookie, resetBridge, sessionCookie, STATIC_CLIENT,
  type Bridge,
} from './idk-oauth-support.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let w: Bridge;
beforeAll(async () => { w = await createBridgeWorld(); });
afterAll(async () => { await w.db.close(); });
beforeEach(async () => { await resetBridge(w); });

type ToolResult = { isError: boolean; structuredContent?: Record<string, unknown> };
type Rpc = { result?: Record<string, unknown>; error?: { code: number; message: string } };
const linkEditor = () => link(w, { clientId: EDITOR_CLIENT, redirect: EDITOR_REDIRECT });
const call = async (token: string, name: string, args: Record<string, unknown> = {}, handler = w.handler) => {
  const response = await handler(mcp(token, 'tools/call', { name, arguments: args }));
  return { status: response.status, body: await response.json() as Rpc };
};
const toolResult = (body: Rpc) => body.result as unknown as ToolResult;
const revision = (extra: Record<string, unknown> = {}) => ({ articleId: OPEN_ARTICLE, baseRevisionId: OPEN_REVISION,
  title: 'Synthetic open guide, edited', summary: 'Synthetic.', blocks: [], change: 'updated', note: 'synthetic', sources: [], ...extra });
const open = { campuses: ['MNL'], audiences: ['signed-in'], kind: 'guide' };

async function consent(clientId: string, redirectUri: string, scope = ALL_SCOPES) {
  const cookie = await sessionCookie(w, OPERATOR_ROCK_ID);
  const page = await w.handler(new Request(authorizeUrl({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri,
    code_challenge: pkce().challenge, code_challenge_method: 'S256', state: 's', scope }), { headers: { cookie } }));
  return { page, cookie: withRequestCookie(page, cookie) };
}

describe('a limited bot', () => {
  it('acts and is audited as itself, and Bananabot still as Bananabot', async () => {
    const editor = await linkEditor();
    const steward = await link(w);
    expect(toolResult((await call(editor.tokens.access_token, 'idk_health')).body).isError).toBe(false);
    expect(toolResult((await call(steward.tokens.access_token, 'idk_health')).body).isError).toBe(false);
    const grants = await w.db.admin<{ client_id: string; subject: string; revoked_at: unknown }>(
      'SELECT client_id, subject, revoked_at FROM idk.oauth_grants ORDER BY client_id');
    expect(grants).toEqual([
      { client_id: CIMD_CLIENT, subject: BOT, revoked_at: null },
      { client_id: EDITOR_CLIENT, subject: EDITOR, revoked_at: null },
    ]);
    const audit = await w.db.admin<{ actor_id: string; action: string }>(
      `SELECT actor_id, action FROM idk.audit_log WHERE actor_kind = 'worker' ORDER BY id`);
    expect(audit).toEqual([
      { actor_id: EDITOR, action: 'oauth.token.issue' }, { actor_id: BOT, action: 'oauth.token.issue' },
      { actor_id: EDITOR, action: 'mcp.tool.call' }, { actor_id: EDITOR, action: 'mcp.tool.call' },
      { actor_id: BOT, action: 'mcp.tool.call' }, { actor_id: BOT, action: 'mcp.tool.call' },
    ]);
  });

  it('publishes through the real publisher and database policies under its own name, with the same source check', async () => {
    const handler = w.build('preview', ORIGIN,
      { publisher: new PostgresKnowledgePublisher({ db: w.db, now: () => w.clock.ms, linkHosts: [] }) });
    const { tokens } = await linkEditor();
    await w.db.admin(`INSERT INTO idk.source_registry (id, version, enabled, audience_keys, campus_keys, connector_key, title, kind)
      VALUES ('synthetic-sop', '1', true, '{}', '{}', 'synthetic', 'The synthetic SOP', 'Decision record')`);
    const base = (await w.db.admin<{ id: string }>('SELECT published_revision_id AS id FROM idk.articles WHERE id = $1', [OPEN_ARTICLE]))[0]?.id;
    const blocks = [{ t: 'answer', text: 'Synthetic: the guide is here.[^1]' }];
    const cite = (sourceId: string) => [{ sourceId, sourceVersion: '1', evidenceId: 'evidence-1' }];
    const unregistered = toolResult((await call(tokens.access_token, 'knowledge_publish',
      revision({ baseRevisionId: base, blocks, sources: cite('synthetic-nowhere') }), handler)).body);
    expect(unregistered).toMatchObject({ isError: true, structuredContent: { status: 422, error: 'invalid' } });
    const published = toolResult((await call(tokens.access_token, 'knowledge_publish',
      revision({ baseRevisionId: base, blocks, sources: cite('synthetic-sop') }), handler)).body);
    expect(published).toMatchObject({ isError: false, structuredContent: { ok: true } });
    const [row] = await w.db.admin<{ author_id: string; actor_id: string }>(
      `SELECT r.author_id, p.actor_id FROM idk.articles a JOIN idk.revisions r ON r.article_id = a.id AND r.id = a.published_revision_id
       JOIN idk.publication_audit p ON p.revision_id = r.id WHERE a.id = $1`, [OPEN_ARTICLE]);
    expect(row).toEqual({ author_id: EDITOR, actor_id: EDITOR });
    const audit = await w.db.admin(`SELECT actor_id FROM idk.audit_log WHERE action = 'knowledge.publish'`);
    expect(audit).toEqual([{ actor_id: EDITOR }]);
  });

  it('lists only its own tools, and knows the server by its own name', async () => {
    const { tokens } = await linkEditor();
    const listed = await (await w.handler(mcp(tokens.access_token, 'tools/list'))).json() as { result: { tools: { name: string }[] } };
    expect(listed.result.tools.map((t) => t.name).sort()).toEqual([...EDITOR_TOOLS].sort());
    const init = await (await w.handler(mcp(tokens.access_token, 'initialize', { protocolVersion: '2025-06-18' }))).json() as Rpc;
    expect(init.result).toMatchObject({ serverInfo: { title: 'idk for Synthetic Editor' } });
    expect(String(init.result?.['instructions'])).not.toContain('Bananabot');
  });

  it('cannot call any other tool, including those its publish scope would cover, and nothing runs', async () => {
    const { tokens } = await linkEditor();
    for (const tool of TOOLS.filter((t) => !EDITOR_TOOLS.includes(t.name))) {
      const refused = await call(tokens.access_token, tool.name);
      expect(refused.body.error, tool.name).toMatchObject({ code: -32602, message: 'Unknown tool' });
    }
    expect(w.publisher.calls).toEqual([]);
    expect(await w.db.admin(`SELECT 1 FROM idk.audit_log WHERE action = 'mcp.tool.call'`)).toHaveLength(0);
  });

  it('cannot retire, roll back or answer a question through the fields of publish; Bananabot can', async () => {
    const { tokens } = await linkEditor();
    const cases: [Record<string, unknown>, string][] = [
      [{ settings: { ...open, state: 'inactive' } }, 'knowledge_deprecate'],
      [{ change: 'rolled-back' }, 'knowledge_rollback'],
      [{ gapCaseId: OPEN_ARTICLE }, 'questions_read'],
    ];
    for (const [extra, needs] of cases) {
      const refused = toolResult((await call(tokens.access_token, 'knowledge_publish', revision(extra))).body);
      expect(refused).toMatchObject({ isError: true, structuredContent: { error: 'not_allowed' } });
      expect(JSON.stringify(refused.structuredContent)).toContain(needs);
    }
    expect(w.publisher.calls).toEqual([]);
    const audit = await w.db.admin<{ detail: { refused?: string } }>(`SELECT detail FROM idk.audit_log WHERE action = 'mcp.tool.call'`);
    expect(audit.map((a) => a.detail.refused)).toEqual(['not_allowed', 'not_allowed', 'not_allowed']);
    const steward = await link(w);
    await call(steward.tokens.access_token, 'knowledge_publish', revision({ settings: { ...open, state: 'inactive' } }));
    expect(w.publisher.calls).toHaveLength(1);
  });

  it('can post in a space with chat_queue_message, but not write to an asker or name a question', async () => {
    const [steward, editor] = bridgeConfig().identities;
    if (steward === undefined || editor === undefined) throw new Error('fixture');
    const handler = w.build('preview', ORIGIN, {
      config: { identities: [steward, { ...editor, tools: new Set(['idk_health', 'chat_queue_message']) }] },
    });
    const original = w.handler;
    w.handler = handler;
    let token: string;
    try {
      token = (await linkEditor()).tokens.access_token;
    } finally {
      w.handler = original;
    }
    const caseId = randomUUID();
    const send = async (recipient: Record<string, unknown>) =>
      toolResult((await call(token, 'chat_queue_message', { key: randomUUID(), text: 'Synthetic note.', recipient }, handler)).body);
    for (const [recipient, needs] of [
      [{ kind: 'asker', caseId }, 'questions_post_follow_up'],
      [{ kind: 'space', space: 'synthetic-tech', caseId }, 'questions_read'],
    ] as const) {
      const refused = await send(recipient);
      expect(refused).toMatchObject({ isError: true, structuredContent: { error: 'not_allowed' } });
      expect(JSON.stringify(refused.structuredContent)).toContain(needs);
    }
    const audit = await w.db.admin<{ detail: { refused?: string } }>(`SELECT detail FROM idk.audit_log WHERE action = 'mcp.tool.call'`);
    expect(audit.map((a) => a.detail.refused)).toEqual(['not_allowed', 'not_allowed']);
    const space = await send({ kind: 'space', space: 'synthetic-tech' });
    expect(space.structuredContent?.['error']).not.toBe('not_allowed');
  });
});

describe('a bot with every article tool', () => {
  it('creates, edits, changes audience, rolls back, retires, restores and changes sources, all as itself', async () => {
    const [steward, editor] = bridgeConfig().identities;
    if (steward === undefined || editor === undefined) throw new Error('fixture');
    const handler = w.build('preview', ORIGIN, {
      config: { identities: [steward, { ...editor, tools: new Set(ARTICLE_TOOLS) }] },
      publisher: new PostgresKnowledgePublisher({ db: w.db, now: () => (w.clock.ms += 1000), linkHosts: [] }),
    });
    // Approved with every article tool on the consent page.
    const { tokens } = await link({ ...w, handler }, { clientId: EDITOR_CLIENT, redirect: EDITOR_REDIRECT });
    const run = async (name: string, args: Record<string, unknown>) => {
      const done = toolResult((await call(tokens.access_token, name, args, handler)).body);
      expect(done, `${name} ${JSON.stringify(done)}`).toMatchObject({ isError: false });
      return done.structuredContent ?? {};
    };
    const source = (version: string, expectedVersion: string | null) => ({ sourceId: 'synthetic-sop', expectedVersion, version,
      enabled: true, audienceKeys: ['signed-in', 'leaders', 'staff', 'admins'], campusKeys: [], coversCentral: true, connectorKey: 'synthetic' });
    await run('sources_update', source('1', null));
    const articleId = randomUUID();
    const write = (baseRevisionId: unknown, extra: Record<string, unknown>) => ({ articleId, baseRevisionId, title: 'Synthetic new guide',
      summary: 'Synthetic.', blocks: [{ t: 'answer', text: 'Synthetic: here is how.[^1]' }], change: 'updated', note: 'synthetic',
      sources: [{ sourceId: 'synthetic-sop', sourceVersion: '1', evidenceId: 'evidence-1' }], ...extra });
    const settings = { ...open, state: 'active' };
    const state = async () => (await w.db.admin<{ state: string; audiences: string[] }>(
      'SELECT state, audiences FROM idk.articles WHERE id = $1', [articleId]))[0];

    const created = await run('knowledge_publish', write(null, { change: 'published', create: { slug: 'synthetic-new-guide' }, settings }));
    const narrowed = await run('knowledge_publish', write(created['revisionId'], { settings: { ...settings, audiences: ['staff'] } }));
    expect((await state())?.audiences).not.toContain('signed-in');
    const back = await run('knowledge_rollback', { articleId, expectedRevisionId: narrowed['revisionId'], reason: 'synthetic' });
    expect((await state())?.audiences).toContain('signed-in');
    await run('knowledge_review', { articleId, revisionId: back['revisionId'] });
    await run('knowledge_deprecate', { articleId, expectedRevisionId: back['revisionId'], reason: 'synthetic' });
    expect((await state())?.state).toBe('inactive');
    const restored = await run('knowledge_publish', write(back['revisionId'], { settings }));
    expect((await state())?.state).toBe('active');
    await run('knowledge_publish', write(restored['revisionId'], { settings: { ...settings, state: 'inactive' } }));
    expect((await state())?.state).toBe('inactive');
    await run('knowledge_age_articles', {});
    await run('sources_update', source('2', '1'));

    const actors = await w.db.admin<{ actor_id: string }>(`SELECT DISTINCT actor_id FROM idk.audit_log WHERE actor_kind = 'worker'`);
    expect(actors).toEqual([{ actor_id: EDITOR }]);
    // People's questions stay closed to it, by tool and by the publish field.
    for (const name of ['questions_waiting', 'questions_list', 'questions_read', 'questions_set_outcome', 'chat_queue_message']) {
      expect((await call(tokens.access_token, name, {}, handler)).body.error, name).toMatchObject({ message: 'Unknown tool' });
    }
  });

  it('cannot widen who reads an article by rolling back, when it may not change audience', async () => {
    const [steward, editor] = bridgeConfig().identities;
    if (steward === undefined || editor === undefined) throw new Error('fixture');
    const publisher = new PostgresKnowledgePublisher({ db: w.db, now: () => (w.clock.ms += 1000), linkHosts: [] });
    const free = w.build('preview', ORIGIN, { config: { identities: [steward, { ...editor, tools: new Set(ARTICLE_TOOLS) }] }, publisher });
    const locked = w.build('preview', ORIGIN, {
      config: { identities: [steward, { ...editor, tools: new Set(ARTICLE_TOOLS), forbidAudienceChange: true }] }, publisher,
    });
    const { tokens } = await link({ ...w, handler: free }, { clientId: EDITOR_CLIENT, redirect: EDITOR_REDIRECT });
    const run = async (name: string, args: Record<string, unknown>, handler: typeof free) =>
      toolResult((await call(tokens.access_token, name, args, handler)).body);
    await run('sources_update', { sourceId: 'synthetic-sop', expectedVersion: null, version: '1', enabled: true,
      audienceKeys: ['signed-in', 'leaders', 'staff', 'admins'], campusKeys: [], coversCentral: true, connectorKey: 'synthetic' }, free);
    const articleId = randomUUID();
    const write = (baseRevisionId: unknown, extra: Record<string, unknown>) => ({ articleId, baseRevisionId, title: 'Synthetic locked guide',
      summary: 'Synthetic.', blocks: [{ t: 'answer', text: 'Synthetic: here is how.[^1]' }], change: 'updated', note: 'synthetic',
      sources: [{ sourceId: 'synthetic-sop', sourceVersion: '1', evidenceId: 'evidence-1' }], ...extra });
    const settings = { ...open, state: 'active' };
    const audiences = async () => (await w.db.admin<{ audiences: string[] }>('SELECT audiences FROM idk.articles WHERE id = $1', [articleId]))[0]?.audiences;

    const created = await run('knowledge_publish', write(null, { change: 'published', create: { slug: 'synthetic-locked-guide' }, settings }), free);
    const narrowed = await run('knowledge_publish', write(created.structuredContent?.['revisionId'], { settings: { ...settings, audiences: ['staff'] } }), free);
    const refused = await run('knowledge_rollback', { articleId, expectedRevisionId: narrowed.structuredContent?.['revisionId'], reason: 'synthetic' }, locked);
    expect(refused.isError).toBe(true);
    expect(await audiences()).toEqual(['staff']);

    // A rollback that keeps the same View settings is still allowed.
    const again = await run('knowledge_publish', write(narrowed.structuredContent?.['revisionId'], { title: 'Synthetic locked guide, again',
      settings: { ...settings, audiences: ['staff'] } }), free);
    const back = await run('knowledge_rollback', { articleId, expectedRevisionId: again.structuredContent?.['revisionId'], reason: 'synthetic' }, locked);
    expect(back.isError).toBe(false);
    expect(await audiences()).toEqual(['staff']);
  });

  it('is offered no question scope at consent', () => {
    const config = bridgeConfig();
    const editor = config.identities[1];
    if (editor === undefined) throw new Error('fixture');
    expect([...identityScopes({ ...editor, tools: new Set(ARTICLE_TOOLS) })].sort())
      .toEqual(['health:read', 'knowledge:publish', 'knowledge:read']);
  });
});

describe('consent for a limited bot', () => {
  it('names the bot and offers only its own scopes and tools, whatever the client asked for', async () => {
    const { page } = await consent(EDITOR_CLIENT, EDITOR_REDIRECT);
    const html = await page.text();
    expect(page.status).toBe(200);
    expect(html).toContain('to Synthetic Editor?');
    expect(html).toContain(EDITOR);
    expect(html).not.toContain('Bananabot');
    expect([...html.matchAll(/name="scope" value="([^"]+)"/g)].map((m) => m[1]).sort())
      .toEqual(['health:read', 'knowledge:publish', 'knowledge:read', 'offline_access']);
    expect(html).toContain('Publish a revision');
    expect(html).not.toMatch(/roll back|deprecate|change sources/i);
  });

  it('a forged form cannot add a scope outside the bot\'s limit', async () => {
    const { page, cookie } = await consent(EDITOR_CLIENT, EDITOR_REDIRECT);
    await w.handler(form('/oauth/authorize', { request_id: requestIdOf(await page.text()), decision: 'approve',
      scope: ['knowledge:read', 'gaps:read', 'gaps:write'] }, { cookie, origin: ORIGIN }));
    expect(await w.db.admin('SELECT subject, scopes FROM idk.oauth_grants')).toEqual([{ subject: EDITOR, scopes: ['knowledge:read'] }]);
  });

  it('refuses a request for nothing the bot may hold', async () => {
    const { page } = await consent(EDITOR_CLIENT, EDITOR_REDIRECT, 'gaps:read offline_access');
    expect(page.status).toBe(302);
    expect(new URL(page.headers.get('location') ?? '').searchParams.get('error')).toBe('invalid_scope');
  });
});

describe('bots stay apart', () => {
  it('one bot\'s client cannot use another bot\'s return address', async () => {
    for (const [client, redirect] of [[EDITOR_CLIENT, REDIRECT], [STATIC_CLIENT, EDITOR_REDIRECT], [CIMD_CLIENT, EDITOR_REDIRECT]] as const) {
      const { page } = await consent(client, redirect);
      expect(page.status).toBe(400);
      expect(page.headers.get('location')).toBeNull();
    }
  });

  it('one bot\'s refresh token is refused for, and not revoked by, another bot\'s client', async () => {
    const editor = await linkEditor();
    const token = editor.tokens.refresh_token ?? '';
    const stolen = await w.handler(form('/oauth/token', { grant_type: 'refresh_token', refresh_token: token, client_id: STATIC_CLIENT }));
    expect(await stolen.json()).toEqual({ error: 'invalid_grant' });
    await w.handler(form('/oauth/revoke', { token, client_id: STATIC_CLIENT }));
    const own = await w.handler(form('/oauth/token', { grant_type: 'refresh_token', refresh_token: token, client_id: EDITOR_CLIENT }));
    expect(own.status).toBe(200);
  });

  it('linking or revoking one bot leaves the other linked; the kill switch stops both', async () => {
    const steward = await link(w);
    const editor = await linkEditor();
    await w.handler(form('/oauth/revoke', { token: editor.tokens.refresh_token ?? '', client_id: EDITOR_CLIENT }));
    expect((await call(editor.tokens.access_token, 'idk_health')).status).toBe(401);
    expect((await call(steward.tokens.access_token, 'idk_health')).status).toBe(200);
    const again = await linkEditor();
    await engageKillSwitch(w);
    for (const token of [steward.tokens.access_token, again.tokens.access_token]) {
      expect(toolResult((await call(token, 'idk_health')).body)).toMatchObject({ isError: true, structuredContent: { error: 'switched_off' } });
    }
  });

  it('loses a tool at once when its configured tool list shrinks, though its token still holds the scope', async () => {
    const { tokens } = await linkEditor();
    const [steward, editor] = bridgeConfig().identities;
    if (steward === undefined || editor === undefined) throw new Error('fixture');
    const fewer = w.build('preview', ORIGIN, { config: { identities: [steward, { ...editor, tools: new Set(['idk_health']) }] } });
    const listed = await (await fewer(mcp(tokens.access_token, 'tools/list'))).json() as { result: { tools: { name: string }[] } };
    expect(listed.result.tools.map((t) => t.name)).toEqual(['idk_health']);
    const refused = await call(tokens.access_token, 'knowledge_search', { query: 'synthetic' }, fewer);
    expect(refused.body.error).toMatchObject({ code: -32602, message: 'Unknown tool' });
    expect((await call(tokens.access_token, 'idk_health', {}, fewer)).status).toBe(200);
    expect(await w.db.admin(`SELECT 1 FROM idk.audit_log WHERE action = 'mcp.tool.call' AND target_id = 'knowledge_search'`))
      .toHaveLength(0);
  });

  it('gains no tool when its configured tool list grows: the new tool needs a fresh approval', async () => {
    const { tokens } = await linkEditor();
    const granted = await w.db.admin<{ tools: string[] | null }>(`SELECT tools FROM idk.oauth_grants WHERE subject = $1 AND revoked_at IS NULL`, [EDITOR]);
    expect([...(granted[0]?.tools ?? [])].sort()).toEqual([...EDITOR_TOOLS].sort());
    // The service's own login cannot widen a grant's list after approval.
    await expect(w.db.transaction({ role: 'worker', actorId: EDITOR, audiences: [] }, (tx) =>
      tx.query(`UPDATE idk.oauth_grants SET tools = tools || 'knowledge_age_articles'::text WHERE subject = $1`, [EDITOR])))
      .rejects.toThrow(/permission denied/);

    // The bot's list grows by a tool its link already holds the scope for.
    const [steward, editor] = bridgeConfig().identities;
    if (steward === undefined || editor === undefined) throw new Error('fixture');
    const more = { config: { identities: [steward, { ...editor, tools: new Set([...EDITOR_TOOLS, 'knowledge_age_articles']) }] } };
    const wider = w.build('preview', ORIGIN, more);
    const names = async (token: string) =>
      ((await (await wider(mcp(token, 'tools/list'))).json()) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
    expect(await names(tokens.access_token)).not.toContain('knowledge_age_articles');
    const refused = await call(tokens.access_token, 'knowledge_age_articles', {}, wider);
    expect(refused.body.error).toMatchObject({ code: -32602, message: 'Unknown tool' });
    expect(await w.db.admin(`SELECT 1 FROM idk.audit_log WHERE action = 'mcp.tool.call' AND target_id = 'knowledge_age_articles'`))
      .toHaveLength(0);
    // Its other tools keep working.
    expect((await call(tokens.access_token, 'idk_health', {}, wider)).status).toBe(200);

    // An operator approves the link again: the new grant replaces the old one and carries the new tool.
    const again = await link({ ...w, handler: wider }, { clientId: EDITOR_CLIENT, redirect: EDITOR_REDIRECT });
    expect(await names(again.tokens.access_token)).toContain('knowledge_age_articles');
    const ran = await call(again.tokens.access_token, 'knowledge_age_articles', {}, wider);
    expect(ran.body.error).toBeUndefined();
    expect((await call(tokens.access_token, 'idk_health', {}, wider)).status).toBe(401);
  });

  it('a link approved before grants recorded their tools keeps following the configured list', async () => {
    const { tokens } = await linkEditor();
    // As every link approved before this change: no recorded tools.
    await w.db.admin(`UPDATE idk.oauth_grants SET tools = NULL WHERE subject = $1`, [EDITOR]);
    const [steward, editor] = bridgeConfig().identities;
    if (steward === undefined || editor === undefined) throw new Error('fixture');
    const wider = w.build('preview', ORIGIN, { config: { identities: [steward, { ...editor, tools: new Set([...EDITOR_TOOLS, 'knowledge_age_articles']) }] } });
    const listed = await (await wider(mcp(tokens.access_token, 'tools/list'))).json() as { result: { tools: { name: string }[] } };
    expect(listed.result.tools.map((t) => t.name)).toContain('knowledge_age_articles');
    const same = await (await w.handler(mcp(tokens.access_token, 'tools/list'))).json() as { result: { tools: { name: string }[] } };
    expect(same.result.tools.map((t) => t.name).sort()).toEqual([...EDITOR_TOOLS].sort());
  });

  it('Bananabot\'s link records every tool its approved scopes reached, and only those', async () => {
    await link(w, { approve: ['knowledge:read', 'health:read'] });
    const granted = await w.db.admin<{ tools: string[] }>(`SELECT tools FROM idk.oauth_grants WHERE subject = $1 AND revoked_at IS NULL`, [BOT]);
    const expected = TOOLS.filter((t) => t.scopes.some((scope) => scope === 'knowledge:read' || scope === 'health:read')).map((t) => t.name);
    expect([...(granted[0]?.tools ?? [])].sort()).toEqual([...expected].sort());
  });

  it('a link stops working when its client is removed or moved to another bot', async () => {
    const { tokens } = await linkEditor();
    const [steward, editor] = bridgeConfig().identities;
    if (steward === undefined || editor === undefined) throw new Error('fixture');
    const removed = w.build('preview', ORIGIN, { config: { identities: [steward] } });
    const moved = w.build('preview', ORIGIN, { config: { identities: [steward, { ...editor, subject: 'worker:synthetic-other' }] } });
    for (const handler of [removed, moved]) {
      expect((await call(tokens.access_token, 'idk_health', {}, handler)).status).toBe(401);
      const refreshed = await handler(form('/oauth/token', { grant_type: 'refresh_token', refresh_token: tokens.refresh_token ?? '',
        client_id: EDITOR_CLIENT }));
      expect(refreshed.status).toBeGreaterThanOrEqual(400);
    }
    expect((await call(tokens.access_token, 'idk_health')).status).toBe(200);
  });
});

describe('IDK_MCP_IDENTITIES', () => {
  const entry = { subject: EDITOR, name: 'Synthetic Editor', clientId: EDITOR_CLIENT, redirectUris: [EDITOR_REDIRECT], tools: EDITOR_TOOLS };
  const pair = { IDK_MCP_CLIENT_IDS: CIMD_CLIENT, IDK_MCP_REDIRECT_URIS: REDIRECT };
  const read = (entries: unknown, env: Record<string, string> = pair) => dotsBridgeConfigFromEnv(
    { ...env, IDK_MCP_IDENTITIES: typeof entries === 'string' ? entries : JSON.stringify(entries) }, 'preview', ORIGIN, BOT);

  it('adds a limited bot beside Bananabot, or alone', () => {
    const both = read([entry]);
    expect(both?.identities.map((i) => [i.subject, i.tools === null])).toEqual([[BOT, true], [EDITOR, false]]);
    const alone = read([entry], {});
    expect(alone?.identities.map((i) => i.subject)).toEqual([EDITOR]);
    const editor = alone === undefined ? undefined : identityOfClient(alone, EDITOR_CLIENT);
    expect(editor === undefined ? [] : [...identityScopes(editor)].sort()).toEqual(['health:read', 'knowledge:publish', 'knowledge:read']);
    expect(read([], {})).toBeUndefined();
    expect(read('', {})).toBeUndefined();
  });

  it('refuses anything loose, so a mistake turns the bridge off rather than widening it', () => {
    const bad: [string, unknown][] = [
      ['not JSON', '{'],
      ['not a list', entry],
      ['no tools', [{ ...entry, tools: [] }]],
      ['tools left out', [{ ...entry, tools: undefined }]],
      ['an unknown tool', [{ ...entry, tools: ['everything'] }]],
      ['an extra field', [{ ...entry, secret: 'x' }]],
      ['a person', [{ ...entry, subject: 'person:1' }]],
      ['Bananabot\'s subject', [{ ...entry, subject: BOT }]],
      ['a subject twice', [entry, { ...entry, clientId: 'synthetic-second-client' }]],
      ['Bananabot\'s client', [{ ...entry, clientId: CIMD_CLIENT }]],
      ['a client twice', [entry, { ...entry, subject: 'worker:synthetic-second' }]],
      ['an http redirect', [{ ...entry, redirectUris: ['http://editor.example.test/cb'] }]],
      ['no redirect', [{ ...entry, redirectUris: [] }]],
    ];
    for (const [why, entries] of bad) expect(() => read(entries), why).toThrow(DotsBridgeConfigError);
    expect(() => read([{ ...entry, subject: BOT }], {}), 'Bananabot\'s subject while it is not linked').toThrow(DotsBridgeConfigError);
  });
});
