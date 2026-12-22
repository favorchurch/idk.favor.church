// One off switch per bot: an operator turns one bot off and on again without cutting its link or
// stopping the others. Synthetic data on a throwaway database; no network.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { botSwitch } from '../src/domain/idk/authorization.js';
import {
  authorizeUrl, BOT, CIMD_CLIENT, createBridgeWorld, EDITOR, EDITOR_CLIENT, EDITOR_REDIRECT, engageKillSwitch, form, link, mcp,
  OPERATOR_ROCK_ID, ORIGIN, pkce, READER_ROCK_ID, resetBridge, sessionCookie, type Bridge,
} from './idk-oauth-support.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let w: Bridge;
beforeAll(async () => { w = await createBridgeWorld(); });
afterAll(async () => { await w.db.close(); });
beforeEach(async () => { await resetBridge(w); });

type Rpc = { result?: { isError?: boolean; structuredContent?: Record<string, unknown> }; error?: unknown };
const health = async (token: string) => {
  const response = await w.handler(mcp(token, 'tools/call', { name: 'idk_health', arguments: {} }));
  return { status: response.status, body: await response.json() as Rpc };
};
const switchedOff = (rpc: Rpc) => rpc.result?.isError === true && rpc.result.structuredContent?.['error'] === 'switched_off';

async function setBot(subject: string, on: boolean, cookie?: string, origin = ORIGIN) {
  return w.handler(new Request(`${ORIGIN}/v1/admin/mcp/bots`, {
    method: 'POST', body: JSON.stringify({ subject, on }),
    headers: { 'content-type': 'application/json', cookie: cookie ?? await sessionCookie(w, OPERATOR_ROCK_ID), origin },
  }));
}

async function listBots(cookie?: string) {
  return w.handler(new Request(`${ORIGIN}/v1/admin/mcp/bots`, { headers: { cookie: cookie ?? await sessionCookie(w, OPERATOR_ROCK_ID) } }));
}

describe('one bot\'s off switch', () => {
  it('names each bot\'s switch from its worker subject', () => {
    expect(botSwitch('worker:duet')).toBe('bot-duet');
    expect(botSwitch('worker:banana-bot-b3')).toBe('bot-banana-bot-b3');
    expect(botSwitch('worker:Synthetic Editor!')).toBe('bot-synthetic-editor');
    expect(botSwitch('worker:')).toBe('bot-unnamed');
  });

  it('stops one bot\'s tool calls and token renewals, leaves the other working, and on again needs no new approval', async () => {
    const editor = await link(w, { clientId: EDITOR_CLIENT, redirect: EDITOR_REDIRECT });
    const steward = await link(w);
    expect((await setBot(EDITOR, false)).status).toBe(200);

    expect(switchedOff((await health(editor.tokens.access_token)).body)).toBe(true);
    expect(switchedOff((await health(steward.tokens.access_token)).body)).toBe(false);
    const renewed = await w.handler(form('/oauth/token', { grant_type: 'refresh_token', refresh_token: editor.tokens.refresh_token ?? '',
      client_id: EDITOR_CLIENT }));
    expect(renewed.status).toBe(503);
    // Nothing ran for the bot that is off.
    expect(await w.db.admin(`SELECT 1 FROM idk.audit_log WHERE action = 'mcp.tool.call' AND actor_id = $1 AND detail->>'refused' IS NULL`, [EDITOR]))
      .toHaveLength(0);

    // Its link was kept: on again, the same token works.
    expect((await setBot(EDITOR, true)).status).toBe(200);
    expect(switchedOff((await health(editor.tokens.access_token)).body)).toBe(false);
    expect((await w.db.admin(`SELECT 1 FROM idk.oauth_grants WHERE subject = $1 AND revoked_at IS NULL`, [EDITOR]))).toHaveLength(1);
  });

  it('refuses a new link for a bot that is off, and only that bot', async () => {
    await setBot(EDITOR, false);
    const cookie = await sessionCookie(w, OPERATOR_ROCK_ID);
    const ask = (clientId: string, redirect: string) => w.handler(new Request(authorizeUrl({
      response_type: 'code', client_id: clientId, redirect_uri: redirect, code_challenge: pkce().challenge,
      code_challenge_method: 'S256', state: 's', scope: 'knowledge:read', resource: `${ORIGIN}/mcp`,
    }), { headers: { cookie } }));
    const refused = await ask(EDITOR_CLIENT, EDITOR_REDIRECT);
    expect(refused.status).toBe(302);
    expect(new URL(refused.headers.get('location') ?? 'https://x.test/').searchParams.get('error')).toBe('temporarily_unavailable');
    expect((await link(w)).tokens.access_token).toBeTruthy();
    expect(CIMD_CLIENT).toBeTruthy();
  });

  it('stops the bot\'s own worker credentials on the control plane too', async () => {
    const { tokens } = await link(w, { clientId: EDITOR_CLIENT, redirect: EDITOR_REDIRECT });
    const minted = await w.bridge.minter.mint(EDITOR, ['health:read']);
    const before = await w.handler(new Request(`${ORIGIN}/v1/steward/health`, { headers: { authorization: `Bearer ${minted}` } }));
    await setBot(EDITOR, false);
    const after = await w.handler(new Request(`${ORIGIN}/v1/steward/health`, { headers: { authorization: `Bearer ${minted}` } }));
    expect(before.status).not.toBe(401);
    expect(after.status).toBe(401);
    expect(tokens.access_token).toBeTruthy();
  });

  it('is listed for operators with who changed it, audited, and hidden from everyone else', async () => {
    await link(w, { clientId: EDITOR_CLIENT, redirect: EDITOR_REDIRECT });
    await setBot(EDITOR, false);
    const listed = await (await listBots()).json() as { allStopped: boolean; bots: { subject: string; on: boolean; liveLinks: number; changedBy?: string }[] };
    expect(listed.allStopped).toBe(false);
    expect(listed.bots.find((b) => b.subject === EDITOR)).toMatchObject({ on: false, liveLinks: 1, changedBy: expect.stringMatching(/^person:/) });
    expect(listed.bots.find((b) => b.subject === BOT)).toMatchObject({ on: true, liveLinks: 0 });
    const audit = await w.db.admin<{ action: string }>(`SELECT action FROM idk.audit_log WHERE action LIKE 'admin.bot.%' ORDER BY occurred_at`);
    expect(audit.map((row) => row.action)).toEqual(['admin.bot.off', 'admin.bot.list']);

    // The steward switch still stops every bot, and the list says so.
    await engageKillSwitch(w);
    expect(((await (await listBots()).json()) as { allStopped: boolean }).allStopped).toBe(true);

    const reader = await sessionCookie(w, READER_ROCK_ID);
    expect((await listBots(reader)).status).toBe(404);
    expect((await setBot(EDITOR, true, reader)).status).toBe(404);
  });

  it('refuses another origin, an unknown bot and a loose body, and changes nothing', async () => {
    expect((await setBot(EDITOR, false, undefined, 'https://elsewhere.example.test')).status).toBe(403);
    expect((await setBot('worker:not-configured', false)).status).toBe(404);
    const loose = await w.handler(new Request(`${ORIGIN}/v1/admin/mcp/bots`, {
      method: 'POST', body: JSON.stringify({ subject: EDITOR, on: 'no' }),
      headers: { 'content-type': 'application/json', cookie: await sessionCookie(w, OPERATOR_ROCK_ID), origin: ORIGIN },
    }));
    expect(loose.status).toBe(400);
    expect(await w.db.admin(`SELECT 1 FROM idk.kill_switches WHERE name LIKE 'bot-%'`)).toHaveLength(0);
  });

  it('can be set only by a person in their own name: never by a bot, and never the steward or model switches', async () => {
    const as = (actorId: string) => ({ role: 'worker' as const, actorId, audiences: [] });
    const write = (actorId: string, name: string, setBy = actorId) => w.db.transaction(as(actorId), (tx) => tx.query(
      `INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at) VALUES ($1, true, '', $2, now())`, [name, setBy]));
    await expect(write(EDITOR, botSwitch(EDITOR))).rejects.toThrow();
    await expect(write('person:synthetic:1', botSwitch(EDITOR), 'person:synthetic:2')).rejects.toThrow();
    await expect(write('person:synthetic:1', 'steward')).rejects.toThrow();
    await write('person:synthetic:1', botSwitch(EDITOR));
    expect(await w.db.admin(`SELECT 1 FROM idk.kill_switches WHERE name = $1`, [botSwitch(EDITOR)])).toHaveLength(1);
  });
});
