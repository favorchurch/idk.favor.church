// The people's page at `/mcp` beside the bots' endpoint of the same address, and the two kinds of
// credential, each worth nothing to the other. The bridge is the real one; its clients are made up.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { withConnectPage } from '../src/service/idk/chat/routes.js';
import { createService, type ServiceHandler } from '../src/service/router.js';
import { createBridgeWorld, link, mcp, ORIGIN, type Bridge } from './idk-oauth-support.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let w: Bridge;
let handler: ServiceHandler;
beforeAll(async () => {
  w = await createBridgeWorld();
  handler = createService({ environment: 'test', modelMode: 'mock', routes: withConnectPage(w.routes) });
});
afterAll(async () => { await w.db.close(); });

const shape = async (response: Response) => ({
  status: response.status, body: await response.text(),
  headers: Object.fromEntries([...response.headers].filter(([name]) => name !== 'date')),
});

describe('the people’s page beside the bots’ endpoint', () => {
  it('answers every bot message exactly as before', async () => {
    const { tokens } = await link(w);
    for (const request of [
      () => mcp(tokens.access_token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'synthetic', version: '1' } }),
      () => mcp(tokens.access_token, 'tools/list'),
      () => mcp(null, 'tools/list'),
      () => new Request(`${ORIGIN}/mcp`),
      () => new Request(`${ORIGIN}/mcp`, { headers: { accept: 'text/event-stream', authorization: `Bearer ${tokens.access_token}` } }),
      () => new Request(`${ORIGIN}/mcp`, { method: 'DELETE' }),
      () => new Request(`${ORIGIN}/.well-known/oauth-protected-resource/mcp`),
      () => new Request(`${ORIGIN}/.well-known/oauth-authorization-server`),
    ]) {
      const [before, after] = [await shape(await w.handler(request())), await shape(await handler(request()))];
      // The one difference: the address now also answers GET, for browsers.
      if (before.status === 405 && request().method !== 'GET') after.headers['allow'] = after.headers['allow']?.replace(', GET', '') ?? '';
      expect(after).toEqual(before);
    }
  });

  it('gives a browser the page', async () => {
    const page = await handler(new Request(`${ORIGIN}/mcp`, { headers: { accept: 'text/html', 'sec-fetch-mode': 'navigate' } }));
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
  });

  it('takes no person’s token at the bots’ endpoint', async () => {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const person = `${encode({ alg: 'RS256' })}.${encode({ sub: 'synthetic' })}.c3ludGhldGlj`;
    expect((await handler(mcp(person, 'tools/list'))).status).toBe(401);
  });
});
