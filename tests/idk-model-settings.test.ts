// Model settings (migration 0019): the operator's stored API key and live answers on or off.
// The real routes, the real migrations, roles and row policies over PGlite, a synthetic key made
// per run. Nothing here calls a model or reaches a network.
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import { ASK_SPEND_SCOPE } from '../src/adapters/postgres/spend-ledger.js';
import { ModelAccessError } from '../src/model-gateway/errors.js';
import { createModelRoutes } from '../src/service/idk/model/routes.js';
import { MODEL_CREDENTIAL_SCOPE, ModelSettings } from '../src/service/idk/model/settings.js';
import { at, Sealer } from '../src/service/idk/sealing.js';
import { rewrapBatch } from '../src/service/idk/sealing-rewrap.js';
import { createService } from '../src/service/router.js';
import { emptyDatabase, fakeAuthenticator, json, ORIGIN, PEOPLE, sharedDatabase, START } from './idk-ask-support.js';
import { freshKey, testCipher } from './idk-sealing-support.js';

const person = (name: string) => {
  const found = PEOPLE[name];
  if (found === undefined) throw new Error('no such synthetic person');
  return found;
};
const OPERATOR = person('ben');
const BEN = OPERATOR.principal.id; // operates
const KEY = `sk-synthetic-${randomBytes(24).toString('hex')}`;
const OTHER_KEY = `sk-synthetic-${randomBytes(24).toString('hex')}`;

let db: PgliteDatabase;
beforeAll(async () => { db = await sharedDatabase(); }, 60_000);
beforeEach(async () => emptyDatabase(db));
afterAll(async () => db.close());

function setup(options: { available?: boolean; environment?: 'preview' | 'production'; sealer?: Sealer } = {}) {
  const sealer = options.sealer ?? new Sealer(testCipher());
  const clock = { t: START };
  const settings = new ModelSettings({
    db, sealer, environment: options.environment ?? 'preview', available: options.available ?? true, now: () => clock.t,
  });
  const service = createService({
    environment: 'test', modelMode: 'mock',
    routes: createModelRoutes({ authenticate: fakeAuthenticator, serviceOrigin: ORIGIN, settings }),
  });
  const call = (person: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const init: RequestInit & { headers: Record<string, string> } = { method, headers: { ...headers } };
    if (person !== null) init.headers['x-synthetic-person'] = person;
    if (method !== 'GET') init.headers['origin'] ??= ORIGIN;
    if (body !== undefined) {
      init.body = typeof body === 'string' ? body : JSON.stringify(body);
      init.headers['content-type'] ??= 'application/json';
    }
    return service(new Request(`${ORIGIN}${path}`, init));
  };
  return { sealer, settings, clock, call };
}

const audit = (action?: string) => db.admin<{ actor_kind: string; actor_id: string; action: string; target_id: string; detail: unknown }>(
  `SELECT actor_kind, actor_id, action, target_id, detail FROM idk.audit_log WHERE action LIKE 'model.%' ${action === undefined ? '' : `AND action = '${action}'`} ORDER BY id`);

describe('who may reach it', () => {
  it('answers 401 signed out and 404 to anyone without operate, on every address and method, never cached', async () => {
    const { call } = setup();
    const addresses: [string, string, unknown?][] = [
      ['GET', '/v1/admin/model'], ['PUT', '/v1/admin/model/credential', { apiKey: KEY }],
      ['DELETE', '/v1/admin/model/credential'], ['POST', '/v1/admin/model/live', { on: true }],
      ['PUT', '/v1/admin/model/admin-credential', { apiKey: 'sk-ant-admin-synthetic' }],
      ['DELETE', '/v1/admin/model/admin-credential'],
    ];
    for (const [method, path, body] of addresses) {
      const out = await call(null, method, path, body);
      expect(out.status).toBe(401);
      expect(out.headers.get('cache-control')).toContain('no-store');
      const ana = await call('ana', method, path, body);
      expect(ana.status).toBe(404);
      expect(ana.headers.get('cache-control')).toContain('no-store');
      expect(await json(ana)).toEqual({ error: 'not_found' });
    }
    expect(await db.admin('SELECT 1 FROM idk.model_credential')).toEqual([]);
  });

  it('refuses a write from another origin, and a body that is not JSON or not exactly the shape', async () => {
    const { call, settings } = setup();
    expect((await call('ben', 'PUT', '/v1/admin/model/credential', { apiKey: KEY }, { origin: 'https://evil.example.test' })).status).toBe(403);
    expect((await call('ben', 'PUT', '/v1/admin/model/credential', `{"apiKey":"${KEY}"}`, { 'content-type': 'text/plain' })).status).toBe(400);
    expect((await call('ben', 'PUT', '/v1/admin/model/credential', { apiKey: KEY, extra: 1 })).status).toBe(400);
    expect((await call('ben', 'POST', '/v1/admin/model/live', { on: 'yes' })).status).toBe(400);
    expect((await call('ben', 'PUT', '/v1/admin/model/credential', { apiKey: KEY }, { 'content-type': 'application/jsonp' })).status).toBe(400);
    const oversized = await call('ben', 'PUT', '/v1/admin/model/credential', `{"apiKey":"${KEY}"}${' '.repeat(4096)}`);
    expect(await json(oversized)).toEqual({ error: 'invalid_request' });
    expect((await settings.status(OPERATOR)).credential.set).toBe(false);
  });
});

describe('the key', () => {
  it('rejects a key that is empty, has whitespace, is too short or too long, and never repeats what it was sent', async () => {
    const { call } = setup();
    for (const bad of ['', ' ', 'sk with space-0123456789', `${KEY}\n`, 'short', 'x'.repeat(513), 'sk-ünïcode-0123456789']) {
      const out = await call('ben', 'PUT', '/v1/admin/model/credential', { apiKey: bad });
      expect(out.status).toBe(400);
      const text = await out.text();
      expect(text).toBe('{"error":"invalid_request"}');
    }
    expect(await db.admin('SELECT 1 FROM idk.model_credential')).toEqual([]);
  });

  it('seals it, answers without any part of it, and keeps it out of the audit trail', async () => {
    const { call, sealer } = setup();
    const out = await call('ben', 'PUT', '/v1/admin/model/credential', { apiKey: KEY });
    expect(out.status).toBe(200);
    const text = await out.text();
    expect(text).not.toContain(KEY);
    expect(text).not.toContain(KEY.slice(0, 12));
    expect(text).not.toContain(KEY.slice(-8));
    const status = JSON.parse(text);
    expect(status.credential).toEqual({ set: true, setAt: new Date(START).toISOString(), setBy: BEN });
    expect(status.live).toBe(false);

    const [row] = await db.admin<{ api_key_enc: Uint8Array; key_id: string; environment: string }>('SELECT * FROM idk.model_credential');
    if (row === undefined) throw new Error('expected a stored key');
    expect(row.environment).toBe('preview');
    expect(Buffer.from(row.api_key_enc).includes(Buffer.from(KEY))).toBe(false);
    expect(await sealer.openText(row.api_key_enc, at.modelCredential('preview'))).toBe(KEY);
    // Bound to its environment: the same bytes do not open as production's.
    await expect(sealer.openText(row.api_key_enc, at.modelCredential('production'))).rejects.toThrow();

    const trail = JSON.stringify(await audit());
    expect(trail).not.toContain(KEY);
    expect(await audit('model.credential-set')).toEqual([
      { actor_kind: 'person', actor_id: BEN, action: 'model.credential-set', target_id: 'preview', detail: {} },
    ]);
    // Nothing anywhere else in the database holds it in clear.
    const everything = JSON.stringify(await db.admin(`SELECT to_jsonb(t) AS r FROM (SELECT * FROM idk.audit_log UNION ALL SELECT 0, now(), 'x', 'x', 'x', 'x', 'x', '{}') t`));
    expect(everything).not.toContain(KEY);
  });

  it('is replaced by a second key, one row, and each set is audited', async () => {
    const { call, settings, clock, sealer } = setup();
    await call('ben', 'PUT', '/v1/admin/model/credential', { apiKey: KEY });
    // Both saves have the same timestamp. A replacement is still audited separately.
    await call('ben', 'PUT', '/v1/admin/model/credential', { apiKey: OTHER_KEY });
    const rows = await db.admin<{ api_key_enc: Uint8Array; set_at: Date }>('SELECT api_key_enc, set_at FROM idk.model_credential');
    expect(rows).toHaveLength(1);
    expect(await sealer.openText(rows[0]?.api_key_enc, at.modelCredential('preview'))).toBe(OTHER_KEY);
    expect((await settings.status(OPERATOR)).credential.setAt).toBe(new Date(clock.t).toISOString());
    expect(await audit('model.credential-set')).toHaveLength(2);
  });

  it('clears it, turns live answers off with it, and audits both', async () => {
    const { call } = setup();
    await call('ben', 'PUT', '/v1/admin/model/credential', { apiKey: KEY });
    expect((await call('ben', 'POST', '/v1/admin/model/live', { on: true })).status).toBe(200);
    const cleared = await json(await call('ben', 'DELETE', '/v1/admin/model/credential'));
    expect(cleared.credential).toEqual({ set: false, setAt: null, setBy: null });
    expect(cleared.live).toBe(false);
    expect(await db.admin('SELECT 1 FROM idk.model_credential')).toEqual([]);
    expect(await db.admin('SELECT 1 FROM idk.kill_switches')).toEqual([]);
    expect((await audit()).map((a) => a.action)).toEqual(['model.credential-set', 'model.live-on', 'model.credential-cleared', 'model.live-off']);
  });
});

describe('the separate admin key', () => {
  it('seals and audits changes without returning or exposing the key to an operator', async () => {
    const key = `sk-ant-admin-synthetic-${randomBytes(16).toString('hex')}`;
    const { call, sealer } = setup();
    const result = await call('ben', 'PUT', '/v1/admin/model/admin-credential', { apiKey: key });
    expect(result.status).toBe(200);
    const text = await result.text();
    expect(text).not.toContain(key);
    expect(JSON.parse(text).adminCredential.set).toBe(true);
    const [row] = await db.admin<{ api_key_enc: Uint8Array }>('SELECT api_key_enc FROM idk.admin_credential');
    if (!row) throw new Error('expected admin credential');
    expect(Buffer.from(row.api_key_enc).includes(Buffer.from(key))).toBe(false);
    expect(await sealer.openText(row.api_key_enc, at.adminCredential('preview'))).toBe(key);
    await expect(sealer.openText(row.api_key_enc, at.modelCredential('preview'))).rejects.toThrow();
    expect((await call('ben', 'DELETE', '/v1/admin/model/admin-credential')).status).toBe(200);
    expect((await audit()).map((entry) => entry.action)).toEqual(['model.admin-credential-set', 'model.admin-credential-cleared']);
    expect(JSON.stringify(await audit())).not.toContain(key);
  });
});

describe('provider billing stop', () => {
  it('persists until operator clear or the next budget period and audits the clear', async () => {
    const { settings, clock, call } = setup();
    await settings.setCredential(OPERATOR, KEY);
    await settings.setLive(OPERATOR, true);
    const mark = settings.runtime.markProviderExhausted;
    if (!mark) throw new Error('missing provider exhaustion handler');
    await mark();
    expect((await settings.status(OPERATOR)).providerExhausted).toBe(true);
    await expect(settings.runtime.read()).rejects.toThrow(/usage is exhausted/);
    expect((await call('ana', 'DELETE', '/v1/admin/model/provider-exhaustion')).status).toBe(404);
    expect((await call('ben', 'DELETE', '/v1/admin/model/provider-exhaustion')).status).toBe(200);
    expect((await settings.status(OPERATOR)).providerExhausted).toBe(false);
    expect(await audit('model.provider-exhaustion-cleared')).toHaveLength(1);
    await mark();
    clock.t = Date.parse('2026-12-23T00:00:00.000Z');
    expect((await settings.status(OPERATOR)).providerExhausted).toBe(false);
    expect((await settings.runtime.read()).on).toBe(true);
  });
});

describe('live answers', () => {
  it('refuses to turn on without a key, and in a deployment that may not answer live', async () => {
    const { call } = setup();
    const refused = await call('ben', 'POST', '/v1/admin/model/live', { on: true });
    expect(refused.status).toBe(409);
    expect(await json(refused)).toEqual({ error: 'key_not_set' });
    expect(await db.admin('SELECT 1 FROM idk.kill_switches')).toEqual([]);

    const mockOnly = setup({ available: false });
    await mockOnly.call('ben', 'PUT', '/v1/admin/model/credential', { apiKey: KEY });
    const out = await mockOnly.call('ben', 'POST', '/v1/admin/model/live', { on: true });
    expect(out.status).toBe(409);
    expect(await json(out)).toEqual({ error: 'live_not_available' });
    expect(await db.admin('SELECT 1 FROM idk.kill_switches')).toEqual([]);
    expect((await json(await mockOnly.call('ben', 'GET', '/v1/admin/model'))).available).toBe(false);
  });

  it('reports live as off and never opens the key in a mock-only deployment, even if the switch is armed', async () => {
    const { settings } = setup();
    await settings.setCredential(OPERATOR, KEY);
    await settings.setLive(OPERATOR, true);
    const mock = setup({ available: false }).settings;
    await expect(mock.status(OPERATOR)).resolves.toMatchObject({ live: false, available: false });
    await expect(mock.runtime.read()).resolves.toEqual({ on: false });
  });

  it('turns on and off through the shared model-calls switch, each audited with who', async () => {
    const { call } = setup();
    await call('ben', 'PUT', '/v1/admin/model/credential', { apiKey: KEY });
    const on = await json(await call('ben', 'POST', '/v1/admin/model/live', { on: true }));
    expect(on.live).toBe(true);
    expect(await db.admin('SELECT name, engaged, set_by FROM idk.kill_switches')).toEqual([{ name: 'model-calls', engaged: false, set_by: BEN }]);
    // Idempotent: on again, one row, and no second "on" in the trail.
    await call('ben', 'POST', '/v1/admin/model/live', { on: true });
    expect(await db.admin('SELECT 1 FROM idk.kill_switches')).toHaveLength(1);

    const off = await json(await call('ben', 'POST', '/v1/admin/model/live', { on: false }));
    expect(off.live).toBe(false);
    expect(await db.admin('SELECT 1 FROM idk.kill_switches')).toEqual([]);
    expect(await audit()).toEqual([
      { actor_kind: 'person', actor_id: BEN, action: 'model.credential-set', target_id: 'preview', detail: {} },
      { actor_kind: 'person', actor_id: BEN, action: 'model.live-on', target_id: 'model-calls', detail: { reason: '' } },
      { actor_kind: 'person', actor_id: BEN, action: 'model.live-off', target_id: 'model-calls', detail: { reason: '' } },
    ]);
  });

  it('shows what idk stopped, keeps it through "off", and turning on re-arms it', async () => {
    const { call } = setup();
    await call('ben', 'PUT', '/v1/admin/model/credential', { apiKey: KEY });
    // The way idk stops itself: the interactive runtime engages the latch (migration 0007).
    await db.transaction(ASK_SPEND_SCOPE, (tx) => tx.query(
      `INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at) VALUES ('model-calls', true, 'a model call could not be settled in the spend ledger', 'service:ask-spend', $1)`,
      [new Date(START).toISOString()]));
    const stopped = await json(await call('ben', 'GET', '/v1/admin/model'));
    expect(stopped.live).toBe(false);
    expect(stopped.stopped).toEqual({ reason: 'a model call could not be settled in the spend ledger', since: new Date(START).toISOString() });
    await call('ben', 'POST', '/v1/admin/model/live', { on: false });
    expect(await db.admin('SELECT engaged FROM idk.kill_switches')).toEqual([{ engaged: true }]);
    const rearmed = await json(await call('ben', 'POST', '/v1/admin/model/live', { on: true }));
    expect(rearmed.live).toBe(true);
    expect(rearmed.stopped).toBeNull();
    const last = (await audit()).at(-1);
    expect(last).toMatchObject({ action: 'model.live-on', actor_kind: 'person', actor_id: BEN });
    expect((await audit('model.live-off'))[0]).toMatchObject({ actor_kind: 'system', actor_id: 'service:ask-spend' });
  });

  it('reports the budget: the decided limit, what is spent, and when it resets', async () => {
    const { call } = setup();
    const empty = await json(await call('ben', 'GET', '/v1/admin/model'));
    expect(empty.budget).toEqual({ limitUsd: 120, spentUsd: 0, resetsOn: '2026-12-23' });
    expect(empty.model).toBe('claude-sonnet-5-5');
    await db.admin(`INSERT INTO idk.spend_periods (period_start, limit_micros, reserved_micros, settled_micros) VALUES ('2026-11-23', 120000000, 500000, 12250000)`);
    expect((await json(await call('ben', 'GET', '/v1/admin/model'))).budget).toEqual({ limitUsd: 120, spentUsd: 12.75, resetsOn: '2026-12-23' });
  });
});

describe('who can read the key, in the database itself', () => {
  it('rejects direct service calls from people without operate before writing any state', async () => {
    const { settings } = setup();
    for (const change of [
      () => settings.status(person('ana')),
      () => settings.setCredential(person('ana'), KEY),
      () => settings.clearCredential(person('ana')),
      () => settings.setLive(person('ana'), true),
    ]) await expect(change()).rejects.toBeInstanceOf(ModelAccessError);
    expect(await db.admin('SELECT 1 FROM idk.model_credential')).toEqual([]);
    expect(await audit()).toEqual([]);
  });

  async function stored() {
    const s = setup();
    await s.call('ben', 'PUT', '/v1/admin/model/credential', { apiKey: KEY });
    return s;
  }

  it('only the runtime scope reads it; a person, the operator path, and Bananabot get nothing', async () => {
    await stored();
    const read = (scope: Parameters<typeof db.transaction>[0], column = 'api_key_enc') =>
      db.transaction(scope, (tx) => tx.query(`SELECT ${column} FROM idk.model_credential`));
    expect((await read(MODEL_CREDENTIAL_SCOPE)).rows).toHaveLength(1);
    // A person's own transaction: the row policy hides it.
    expect((await read({ role: 'app', actorId: 'person:synthetic-ana', audiences: ['signed-in'] })).rows).toEqual([]);
    expect((await read({ role: 'app', actorId: 'service:ask-spend', audiences: [] })).rows).toEqual([]);
    // The operator path has no grant on the key column at all.
    await expect(read({ role: 'worker', actorId: BEN, audiences: [] })).rejects.toThrow(/permission denied/);
    await expect(read({ role: 'worker', actorId: BEN, audiences: [] }, '*')).rejects.toThrow(/permission denied/);
    // ...but can say whether one is set, and by whom.
    expect((await read({ role: 'worker', actorId: BEN, audiences: [] }, 'environment, set_at, set_by')).rows).toHaveLength(1);
    // Bananabot's subject is not a person: it sees no row and may not write one.
    expect((await read({ role: 'worker', actorId: 'worker:synthetic-steward', audiences: [] }, 'environment')).rows).toEqual([]);
    await expect(db.transaction({ role: 'worker', actorId: 'worker:synthetic-steward', audiences: [] }, (tx) =>
      tx.query(`DELETE FROM idk.model_credential`))).resolves.toMatchObject({ rowCount: 0 });
    await expect(db.transaction({ role: 'worker', actorId: 'worker:synthetic-steward', audiences: [] }, (tx) =>
      tx.query(`INSERT INTO idk.model_credential VALUES ('production', '\\x00', 'k', now(), 'person:x')`))).rejects.toThrow();
    expect(await db.admin('SELECT 1 FROM idk.model_credential')).toHaveLength(1);
  });

  it("the operator path cannot move the switch for anything but model-calls, and a person's own transaction cannot arm it", async () => {
    await stored();
    const operator = { role: 'worker', actorId: BEN, audiences: [] } as const;
    await expect(db.transaction(operator, (tx) => tx.query(
      `INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at) VALUES ('knowledge-publish', true, '', $1, now())`, [BEN]))).rejects.toThrow();
    await expect(db.transaction({ role: 'app', actorId: 'person:synthetic-ana', audiences: [] }, (tx) => tx.query(
      `INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at) VALUES ('model-calls', false, '', 'person:synthetic-ana', now())`))).rejects.toThrow();
  });
});

describe('what answers a turn reads', () => {
  it('is off until the key is stored and the switch is on, then hands over the key for that call only', async () => {
    const { call, settings } = setup();
    expect(await settings.runtime.read()).toEqual({ on: false });
    await call('ben', 'PUT', '/v1/admin/model/credential', { apiKey: KEY });
    expect(await settings.runtime.read()).toEqual({ on: false });
    await call('ben', 'POST', '/v1/admin/model/live', { on: true });
    expect(await settings.runtime.read()).toEqual({ on: true, apiKey: KEY });
    // A rotation is seen on the very next read: nothing is cached.
    await call('ben', 'PUT', '/v1/admin/model/credential', { apiKey: OTHER_KEY });
    expect(await settings.runtime.read()).toEqual({ on: true, apiKey: OTHER_KEY });
    await call('ben', 'POST', '/v1/admin/model/live', { on: false });
    expect(await settings.runtime.read()).toEqual({ on: false });
  });

  it('fails closed while stopped or when the stored key will not open, without reflecting a raw latch reason', async () => {
    const { call, settings } = setup();
    await call('ben', 'PUT', '/v1/admin/model/credential', { apiKey: KEY });
    await call('ben', 'POST', '/v1/admin/model/live', { on: true });
    // Another environment's key: the same ciphertext does not open here.
    const elsewhere = new ModelSettings({ db, sealer: new Sealer(testCipher({ keys: { 'other-2026a': freshKey() } })), environment: 'preview', available: true });
    await expect(elsewhere.runtime.read()).rejects.toBeInstanceOf(ModelAccessError);
    await db.admin('UPDATE idk.kill_switches SET engaged = true, reason = $1', [KEY]);
    await expect(settings.runtime.read()).rejects.toBeInstanceOf(ModelAccessError);
    const status = await settings.status(OPERATOR);
    expect(status.stopped?.reason).toBe('the shared model switch was stopped');
    expect(JSON.stringify(await audit())).not.toContain(KEY);
  });

  it('reads only its own environment', async () => {
    const { call } = setup();
    await call('ben', 'PUT', '/v1/admin/model/credential', { apiKey: KEY });
    await call('ben', 'POST', '/v1/admin/model/live', { on: true });
    const production = setup({ environment: 'production' });
    expect(await production.settings.runtime.read()).toEqual({ on: false });
  });
});

describe('rotating the environment key', () => {
  it('moves the stored model key onto the active key without opening it', async () => {
    const oldKey = freshKey();
    const newKey = freshKey();
    const before = new Sealer(testCipher({ keys: { 'k-2026a': oldKey } }));
    const { call } = setup({ sealer: before });
    await call('ben', 'PUT', '/v1/admin/model/credential', { apiKey: KEY });
    const after = testCipher({ keys: { 'k-2026a': oldKey, 'k-2026b': newKey }, active: 'k-2026b' });
    const summary = await rewrapBatch(db, after);
    expect(summary.failed).toBe(0);
    expect(summary.remaining['model_credential']).toBe(0);
    const [row] = await db.admin<{ api_key_enc: Uint8Array; key_id: string }>('SELECT api_key_enc, key_id FROM idk.model_credential');
    expect(row?.key_id).toBe('k-2026b');
    expect(await new Sealer(after).openText(row?.api_key_enc, at.modelCredential('preview'))).toBe(KEY);
    // A re-wrap is not a new credential: nothing more in the audit trail.
    expect(await audit('model.credential-set')).toHaveLength(1);
  });
});
