// One on and off switch per bot, on idk's own page. Synthetic data; no network.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { botSwitch } from '../src/domain/idk/authorization.js';
import { BOT, createBridgeWorld, EDITOR, EDITOR_CLIENT, EDITOR_REDIRECT, engageKillSwitch, form, link, mcp, OPERATOR_ROCK_ID, ORIGIN,
  READER_ROCK_ID, resetBridge, sessionCookie, type Bridge } from './idk-oauth-support.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let w: Bridge;
beforeAll(async () => { w = await createBridgeWorld(); });
afterAll(async () => { await w.db.close(); });
beforeEach(async () => { await resetBridge(w); });

const page = async (rockId: string | null, path = '/oauth/bots') => w.handler(new Request(`${ORIGIN}${path}`,
  { headers: rockId === null ? {} : { cookie: await sessionCookie(w, rockId) } }));
const turn = async (bot: string, to: string, rockId = OPERATOR_ROCK_ID, origin = ORIGIN) =>
  w.handler(form('/oauth/bots', { bot, turn: to }, { cookie: await sessionCookie(w, rockId), origin }));
const linkEditor = () => link(w, { clientId: EDITOR_CLIENT, redirect: EDITOR_REDIRECT });
const works = async (token: string) => {
  const response = await w.handler(mcp(token, 'tools/call', { name: 'idk_health', arguments: {} }));
  return response.status === 200 && (await response.json() as { result: { isError: boolean } }).result.isError === false;
};

describe('the bots page', () => {
  it('turns one bot off at once and on again with no new approval, and leaves the other alone', async () => {
    const steward = await link(w);
    const editor = await linkEditor();
    expect((await turn(EDITOR, 'off')).status).toBe(303);
    expect(await works(editor.tokens.access_token)).toBe(false);
    expect(await works(steward.tokens.access_token)).toBe(true);
    const refresh = () => w.handler(form('/oauth/token', { grant_type: 'refresh_token',
      refresh_token: editor.tokens.refresh_token ?? '', client_id: EDITOR_CLIENT }));
    expect((await refresh()).status).toBe(503);
    await turn(EDITOR, 'on');
    expect(await works(editor.tokens.access_token)).toBe(true);
    expect((await refresh()).status).toBe(200);
    await turn(BOT, 'off');
    expect(await works(steward.tokens.access_token)).toBe(false);
    expect(await works(editor.tokens.access_token)).toBe(true);
    const audit = await w.db.admin<{ action: string; target_id: string; actor_kind: string }>(
      `SELECT action, target_id, actor_kind FROM idk.audit_log WHERE action LIKE 'admin.bot.%' ORDER BY id`);
    expect(audit).toEqual([
      { action: 'admin.bot.off', target_id: EDITOR, actor_kind: 'person' },
      { action: 'admin.bot.on', target_id: EDITOR, actor_kind: 'person' },
      { action: 'admin.bot.off', target_id: BOT, actor_kind: 'person' },
    ]);
  });

  it('shows each bot, whether it is on and connected, and when everything is stopped', async () => {
    await linkEditor();
    await turn(BOT, 'off');
    const html = await (await page(OPERATOR_ROCK_ID)).text();
    expect(html).toMatch(/Synthetic Editor<\/legend>\s*<p><strong>On<\/strong>, connected/);
    expect(html).toMatch(/Bananabot<\/legend>\s*<p><strong>Off<\/strong>, not connected yet/);
    expect(html).not.toContain('Every bot is stopped');
    await engageKillSwitch(w);
    expect(await (await page(OPERATOR_ROCK_ID)).text()).toContain('Every bot is stopped');
  });

  it('is for operators only, from idk itself, for a configured bot only', async () => {
    const signedOut = await page(null);
    expect(signedOut.status).toBe(302);
    expect(signedOut.headers.get('location')).toContain('/auth/sign-in?return=');
    expect((await page(null, '/oauth/bots?after_sign_in=1')).status).toBe(403);
    expect((await page(READER_ROCK_ID)).status).toBe(403);
    expect((await turn(EDITOR, 'off', READER_ROCK_ID)).status).toBe(403);
    expect((await turn(EDITOR, 'off', OPERATOR_ROCK_ID, 'https://evil.example.test')).status).toBe(403);
    expect((await turn('worker:nobody', 'off')).status).toBe(400);
    expect((await turn(EDITOR, 'sideways')).status).toBe(400);
    expect(await w.db.admin('SELECT 1 FROM idk.kill_switches')).toHaveLength(0);
  });

  it('the database lets only a person, in their own name, set a bot switch, and no other switch', async () => {
    const write = (actorId: string, name: string, setBy = actorId) => w.db.transaction({ role: 'worker', actorId, audiences: [] }, (tx) =>
      tx.query(`INSERT INTO idk.kill_switches (name, engaged, set_by, set_at) VALUES ($1, true, $2, now())`, [name, setBy]));
    await expect(write(EDITOR, botSwitch(EDITOR))).rejects.toThrow();
    await expect(write('person:synthetic', botSwitch(EDITOR), 'person:someone-else')).rejects.toThrow();
    await expect(write('person:synthetic', 'steward')).rejects.toThrow();
    await write('person:synthetic', botSwitch(EDITOR));
  });
});
