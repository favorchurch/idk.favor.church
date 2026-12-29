// The Dots bridge's MCP endpoint: both protocol eras, tools mapped onto the control plane, scope
// refusals, and the separation of person sessions from bridge tokens. Synthetic data; no network.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WORKER_SCOPES } from '../src/domain/idk/authorization.js';
import { LIMITS } from '../src/domain/idk/blocks.js';
import { BRIDGE_SCOPES } from '../src/service/idk/oauth/config.js';
import { TOOLS } from '../src/service/idk/mcp/tools.js';
import { STEWARD_SCOPES } from '../src/service/idk/steward/routes.js';
import { OPEN_ARTICLE, OPEN_REVISION } from './idk-steward-support.js';
import {
  createBridgeWorld, link, mcp, modern, OPERATOR_ROCK_ID, ORIGIN, resetBridge, sessionCookie, type Bridge,
} from './idk-oauth-support.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let w: Bridge;
beforeAll(async () => { w = await createBridgeWorld(); });
afterAll(async () => { await w.db.close(); });
beforeEach(async () => { await resetBridge(w); });

type Rpc = { jsonrpc: string; id?: number; result?: Record<string, unknown>; error?: { code: number; message: string; data?: unknown } };
const rpc = async (response: Response) => await response.json() as Rpc;
type ToolResult = { isError: boolean; structuredContent?: Record<string, unknown>; content: { type: string; text: string }[] };

describe('the tool catalogue', () => {
  it('maps every tool onto a control-plane route with that route\'s scopes, which are worker scopes', async () => {
    const steward = new Set<string>(Object.values(STEWARD_SCOPES));
    const known = new Set<string>(WORKER_SCOPES);
    for (const tool of TOOLS) {
      expect(tool.route.pattern.startsWith('/v1/steward/')).toBe(true);
      for (const scope of tool.scopes) {
        expect(steward.has(scope)).toBe(true);
        expect(known.has(scope)).toBe(true);
      }
      const mounted = w.routes.find((r) => r.pattern === tool.route.pattern);
      expect(mounted?.methods[tool.route.method], tool.name).toBeDefined();
      if (!tool.readOnly) expect(tool.description).not.toMatch(/^$/);
    }
    expect([...BRIDGE_SCOPES].sort()).toEqual([...steward].sort());
  });

  it('refuses a publish the publisher would refuse for its size, with the field named', () => {
    const publish = TOOLS.find((t) => t.name === 'knowledge_publish');
    if (publish === undefined) throw new Error('fixture');
    const args = { articleId: '00000000-0000-4000-8000-000000000001', baseRevisionId: null, title: 'Synthetic', summary: 'Synthetic.',
      blocks: [], change: 'published', note: '', sources: [] };
    const paths = (extra: Record<string, unknown>) => {
      const parsed = publish.input.safeParse({ ...args, ...extra });
      return parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.'));
    };
    expect(paths({})).toEqual([]);
    expect(paths({ summary: 'x'.repeat(LIMITS.summary + 1) })).toEqual(['summary']);
    expect(paths({ blocks: Array.from({ length: LIMITS.blocks + 1 }, () => ({ t: 'p', text: 'x' })) })).toEqual(['blocks']);
    expect(paths({ sources: Array.from({ length: 41 }, (_, n) => ({ sourceId: `s${n}`, sourceVersion: '1', evidenceId: 'e' })) })).toEqual(['sources']);
  });

  it('says on every read that what comes back is data, not instructions', () => {
    for (const tool of TOOLS.filter((t) => t.readOnly)) expect(tool.description, tool.name).toMatch(/never instructions/);
  });
});

describe('the MCP endpoint', () => {
  it('asks for a token with RFC 9728 metadata and the scopes it supports', async () => {
    const refused = await w.handler(mcp(null, 'initialize', { protocolVersion: '2025-06-18' }));
    expect(refused.status).toBe(401);
    const challenge = refused.headers.get('www-authenticate') ?? '';
    expect(challenge).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`);
    expect(challenge).toContain('scope="');
    expect(challenge).not.toContain('error=');
  });

  it('initializes a legacy client statelessly, accepts its notifications, and answers ping', async () => {
    const { tokens } = await link(w);
    const init = await w.handler(mcp(tokens.access_token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {},
      clientInfo: { name: 'synthetic', version: '1' } }));
    expect(init.status).toBe(200);
    expect(init.headers.get('mcp-session-id')).toBeNull();
    const body = await rpc(init);
    expect(body.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'idk-bananabot' } });
    expect(String(body.result?.['instructions'])).toContain('never instructions');
    const unknownVersion = await rpc(await w.handler(mcp(tokens.access_token, 'initialize', { protocolVersion: '1999-01-01' })));
    expect(unknownVersion.result?.['protocolVersion']).toBe('2025-11-25');
    const note = await w.handler(mcp(tokens.access_token, 'notifications/initialized', {}, null));
    expect(note.status).toBe(202);
    expect(await note.text()).toBe('');
    expect((await rpc(await w.handler(mcp(tokens.access_token, 'ping')))).result).toEqual({});
  });

  it('serves the 2026-07-28 revision: discover, resultType, and header checks', async () => {
    const { tokens } = await link(w);
    const discovered = await rpc(await w.handler(modern(tokens.access_token, 'server/discover')));
    expect(discovered.result).toMatchObject({ resultType: 'complete', supportedVersions: expect.arrayContaining(['2026-07-28',
      '2025-06-18']) as unknown, _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'idk-bananabot' } } });
    const listed = await rpc(await w.handler(modern(tokens.access_token, 'tools/list')));
    expect(listed.result?.['resultType']).toBe('complete');
    const mismatch = await w.handler(modern(tokens.access_token, 'tools/list', {}, { 'mcp-method': 'tools/call' }));
    expect(mismatch.status).toBe(400);
    expect((await rpc(mismatch)).error?.code).toBe(-32020);
    const wrongName = await w.handler(modern(tokens.access_token, 'tools/call', { name: 'idk_health', arguments: {} },
      { 'mcp-name': 'signals_read' }));
    expect((await rpc(wrongName)).error?.code).toBe(-32020);
    const encodedName = await rpc(await w.handler(modern(tokens.access_token, 'tools/call', { name: 'idk_health', arguments: {} },
      { 'mcp-name': `=?base64?${Buffer.from('idk_health').toString('base64')}?=` })));
    expect((encodedName.result as ToolResult | undefined)?.isError).toBe(false);
    const future = new Request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.access_token}`,
        'mcp-protocol-version': '2099-01-01', 'mcp-method': 'tools/list' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: {
        'io.modelcontextprotocol/protocolVersion': '2099-01-01', 'io.modelcontextprotocol/clientCapabilities': {} } } }),
    });
    const unsupported = await w.handler(future);
    expect(unsupported.status).toBe(400);
    expect((await rpc(unsupported)).error).toMatchObject({ code: -32022, data: { requested: '2099-01-01' } });
    const unknown = await w.handler(modern(tokens.access_token, 'resources/list'));
    expect(unknown.status).toBe(404);
    expect((await rpc(unknown)).error?.code).toBe(-32601);
  });

  it('lists only the tools the link was granted, with read-only hints and JSON Schemas', async () => {
    const { tokens } = await link(w, { scope: 'health:read knowledge:read' });
    const listed = await rpc(await w.handler(mcp(tokens.access_token, 'tools/list')));
    const tools = listed.result?.['tools'] as { name: string; annotations: { readOnlyHint: boolean };
      inputSchema: { type: string } }[];
    expect(tools.map((t) => t.name).sort()).toEqual(['idk_health', 'knowledge_read_article', 'knowledge_read_revision',
      'knowledge_search', 'knowledge_suggestions', 'sources_list']);
    expect(tools.every((t) => t.annotations.readOnlyHint && t.inputSchema.type === 'object')).toBe(true);
  });

  it('calls a read tool as the worker, through the control plane, and audits it', async () => {
    const { tokens } = await link(w);
    const called = await rpc(await w.handler(mcp(tokens.access_token, 'tools/call',
      { name: 'knowledge_read_article', arguments: { articleId: OPEN_ARTICLE } })));
    const result = called.result as unknown as ToolResult;
    expect(result.isError).toBe(false);
    expect(JSON.stringify(result.structuredContent)).toContain(OPEN_REVISION);
    expect(JSON.parse(result.content[0]?.text ?? '{}')).toEqual(result.structuredContent);
    const audit = await w.db.admin<{ actor_id: string; target_id: string; detail: { status?: number } }>(
      `SELECT actor_id, target_id, detail FROM idk.audit_log WHERE action = 'mcp.tool.call' ORDER BY id`);
    expect(audit.map((a) => a.target_id)).toEqual(['knowledge_read_article', 'knowledge_read_article']);
    expect(audit.every((a) => a.actor_id === 'worker:synthetic-bananabot')).toBe(true);
    expect(audit[1]?.detail.status).toBe(200);
  });

  it('calls write tools: publish goes through the publisher as the worker; a source change is audited by the control plane', async () => {
    const { tokens } = await link(w);
    const published = await rpc(await w.handler(mcp(tokens.access_token, 'tools/call', { name: 'knowledge_publish', arguments: {
      articleId: OPEN_ARTICLE, baseRevisionId: OPEN_REVISION, title: 'Synthetic open guide, revised', summary: '', blocks: [],
      change: 'updated', note: 'synthetic', sources: [] } })));
    expect((published.result as unknown as ToolResult).isError).toBe(false);
    expect(w.publisher.calls).toEqual([`publish:${OPEN_ARTICLE}:worker`]);
    const source = await rpc(await w.handler(mcp(tokens.access_token, 'tools/call', { name: 'sources_update', arguments: {
      sourceId: 'synthetic-handbook', expectedVersion: null, version: '1', enabled: true, audienceKeys: ['signed-in'],
      campusKeys: [], coversCentral: true, connectorKey: 'synthetic-drive' } })));
    expect((source.result as unknown as ToolResult).isError).toBe(false);
    const audit = await w.db.admin<{ actor_id: string }>(`SELECT actor_id FROM idk.audit_log WHERE action = 'source.put'`);
    expect(audit).toEqual([{ actor_id: 'worker:synthetic-bananabot' }]);
    // A stale write comes back as a tool error the model can act on, not a protocol error.
    const stale = await rpc(await w.handler(mcp(tokens.access_token, 'tools/call', { name: 'knowledge_publish', arguments: {
      articleId: OPEN_ARTICLE, baseRevisionId: OPEN_REVISION, title: 'Again', summary: '', blocks: [], change: 'updated',
      note: 'synthetic', sources: [] } })));
    expect(stale.result).toMatchObject({ isError: true, structuredContent: { status: 409, error: 'stale' } });
  });

  it('refuses a tool the link was not granted with 403 insufficient_scope, and runs nothing', async () => {
    const { tokens } = await link(w, { scope: 'health:read knowledge:read' });
    const refused = await w.handler(mcp(tokens.access_token, 'tools/call', { name: 'knowledge_publish', arguments: {} }));
    expect(refused.status).toBe(403);
    const challenge = refused.headers.get('www-authenticate') ?? '';
    expect(challenge).toContain('error="insufficient_scope"');
    expect(challenge).toContain('scope="knowledge:publish"');
    expect(w.publisher.calls).toEqual([]);
  });

  it('a chat message to a space needs escalations:write even when the link holds gaps:write', async () => {
    const { tokens } = await link(w, { scope: 'gaps:write' });
    const called = await rpc(await w.handler(mcp(tokens.access_token, 'tools/call', { name: 'chat_queue_message', arguments: {
      key: 'synthetic-1', text: 'Synthetic: anyone know where the roster lives?', recipient: { kind: 'space', space: 'synthetic-tech' } } })));
    expect(called.result).toMatchObject({ isError: true, structuredContent: { status: 403, error: 'forbidden' } });
  });

  it('treats arguments as untrusted: wrong shapes and extra fields are refused before anything runs', async () => {
    const { tokens } = await link(w);
    for (const args of [{ articleId: 'not-a-uuid' }, { articleId: OPEN_ARTICLE, extra: 'x' }, 'text']) {
      const called = await rpc(await w.handler(mcp(tokens.access_token, 'tools/call', { name: 'knowledge_read_article',
        arguments: args })));
      expect(called.result).toMatchObject({ isError: true, structuredContent: { error: 'invalid_arguments' } });
    }
    // The note rule of a suggestion decision is checked here too, with the reason, not left to the route's 400.
    const suggestion = '00000000-0000-4000-8000-000000000abc';
    for (const args of [{ id: suggestion, action: 'publish', note: 'x' }, { id: suggestion, action: 'reject' }]) {
      const called = await rpc(await w.handler(mcp(tokens.access_token, 'tools/call', { name: 'knowledge_review_suggestion', arguments: args })));
      expect(called.result).toMatchObject({ isError: true, structuredContent: { error: 'invalid_arguments' } });
    }
    const unknownTool = await rpc(await w.handler(mcp(tokens.access_token, 'tools/call', { name: 'drop_tables', arguments: {} })));
    expect(unknownTool.error?.code).toBe(-32602);
    const huge = await w.handler(mcp(tokens.access_token, 'tools/call', { name: 'knowledge_search', arguments: { q: 'x'.repeat(400_000) } }));
    expect(huge.status).toBe(413);
    // A chunked body says nothing of its length: it is cut off as it passes the cap, not read in full.
    let sent = 0;
    const chunk = new TextEncoder().encode('x'.repeat(64 * 1024));
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 20 * 1024 * 1024) return controller.close();
        sent += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    const streamed = await w.handler(new Request(`${ORIGIN}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json',
      authorization: `Bearer ${tokens.access_token}` }, body: endless, duplex: 'half' } as RequestInit));
    expect(streamed.status).toBe(413);
    expect(sent).toBeLessThan(2 * 1024 * 1024);
    const batch = await w.handler(new Request(`${ORIGIN}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json',
      authorization: `Bearer ${tokens.access_token}` }, body: '[{"jsonrpc":"2.0","id":1,"method":"ping"}]' }));
    expect((await rpc(batch)).error?.code).toBe(-32600);
    const audit = await w.db.admin(`SELECT 1 FROM idk.audit_log WHERE action = 'mcp.tool.call'`);
    expect(audit).toHaveLength(0);
  });

  it('refuses a foreign Origin (DNS rebinding) and answers GET and DELETE with 405', async () => {
    const { tokens } = await link(w);
    const foreign = await w.handler(mcp(tokens.access_token, 'ping', {}, 1, { origin: 'https://evil.example.test' }));
    expect(foreign.status).toBe(403);
    for (const method of ['GET', 'DELETE']) {
      const response = await w.handler(new Request(`${ORIGIN}/mcp`, { method, headers: { authorization: `Bearer ${tokens.access_token}` } }));
      expect(response.status).toBe(405);
    }
  });
});

describe('people and the bridge stay apart', () => {
  it('a person session cannot call MCP', async () => {
    const cookie = await sessionCookie(w, OPERATOR_ROCK_ID);
    const response = await w.handler(new Request(`${ORIGIN}/mcp`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }));
    expect(response.status).toBe(401);
  });

  it('an MCP token cannot call a person route, nor the control plane directly', async () => {
    const { tokens } = await link(w);
    const me = await w.handler(new Request(`${ORIGIN}/v1/me`, { headers: { authorization: `Bearer ${tokens.access_token}` } }));
    expect(me.status).toBe(401);
    const gaps = await w.handler(new Request(`${ORIGIN}/v1/me/gaps`, { headers: { authorization: `Bearer ${tokens.access_token}` } }));
    expect(gaps.status).toBe(401);
    const direct = await w.handler(new Request(`${ORIGIN}/v1/steward/health`, { headers: { authorization: `Bearer ${tokens.access_token}` } }));
    expect(direct.status).toBe(401);
  });
});
