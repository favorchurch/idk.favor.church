import { syntheticView } from '../src/testing/idk-view.js';
// idk's own sessions in Postgres and the names directory (migration 0017). Real migrations, real
// roles and policies, in-process. Every person, name, host and key here is synthetic.
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import { PostgresSessionStore } from '../src/adapters/postgres/session-store.js';
import { createModelGateway } from '../src/model-gateway/gateway.js';
import type { Database } from '../src/ports/idk/database.js';
import type { SignInProvider } from '../src/ports/sign-in.js';
import { StateStoreUnavailableError, type StateStore } from '../src/ports/state-store.js';
import { createIdkApplication } from '../src/service/idk/compose.js';
import { createIdentity, IDK_SESSION_COOKIE, type IdentityDependencies } from '../src/service/idk/identity/index.js';
import { BROWSER_SESSION_IDLE_SECONDS, IDK_SIGNED_OUT_COOKIE } from '../src/service/idk/identity/sessions.js';
import { purgeExpiredSessions } from '../src/service/idk/identity/session-purge.js';
import { cleanName, namesDirectory, namesFor } from '../src/service/idk/people.js';
import { stewardConfigFromEnv } from '../src/service/idk/steward/config.js';
import { createService } from '../src/service/router.js';
import { InMemoryStateStore } from '../src/testing/in-memory-state-store.js';
import { A, knowledgeHarness, paragraph, people, steward, type Harness } from './idk-knowledge-fixture.js';
import { testCipher } from './idk-sealing-support.js';
import { ANA, asPerson, asWorker, json, MARCO, sendSummary, world, type World } from './idk-steward-support.js';

const ORIGIN = 'https://idk-preview.example.test';
const PROD_ORIGIN = 'https://idk.example.test';
const T0 = Date.parse('2026-12-10T08:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const sha = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

let db: PgliteDatabase;
const clock = { now: T0 };
const cipher = testCipher({ environment: 'preview' });
const prodCipher = testCipher({ environment: 'production' });
const store = (environment: 'preview' | 'production' = 'preview', on: Database = db) =>
  new PostgresSessionStore({ db: on, cipher: environment === 'preview' ? cipher : prodCipher, environment, now: () => clock.now });

beforeAll(async () => {
  db = await PgliteDatabase.create();
});
afterAll(async () => db.close());

const asApp = (sql: string, params: unknown[] = [], actorId = 'person:preview:1') =>
  db.transaction({ role: 'app', actorId, audiences: [] }, (tx) => tx.query(sql, params));
const asWorkerRole = (sql: string, params: unknown[] = []) =>
  db.transaction({ role: 'worker', actorId: 'worker:synthetic', audiences: [] }, (tx) => tx.query(sql, params));
const asSystem = (sql: string, params: unknown[] = []) =>
  db.transaction({ role: 'system', actorId: null, audiences: [] }, (tx) => tx.query(sql, params));

// ---------------------------------------------------------------------------------------- the store

describe('the Postgres session store', () => {
  it('returns what was set, null for what was not, and forgets a deleted entry', async () => {
    const s = store();
    await s.set('k:basic', 'synthetic value', { ttlSeconds: 60 });
    expect(await s.get('k:basic')).toBe('synthetic value');
    expect(await s.get('k:never')).toBeNull();
    await s.delete('k:basic');
    expect(await s.get('k:basic')).toBeNull();
    await s.delete('k:basic'); // absent: not an error
  });

  it('expires an entry when its ttl is reached, and not before; a later set replaces the expiry', async () => {
    const s = store();
    clock.now = T0;
    await s.set('k:ttl', 'v', { ttlSeconds: 60 });
    clock.now += 59_000;
    expect(await s.get('k:ttl')).toBe('v');
    clock.now += 1000;
    expect(await s.get('k:ttl')).toBeNull();
    await s.set('k:ttl', 'again', { ttlSeconds: 10 });
    await s.set('k:ttl', 'longer', { ttlSeconds: 3600 });
    clock.now += 60_000;
    expect(await s.get('k:ttl')).toBe('longer');
    clock.now = T0;
  });

  it('keeps only short-lived entries: no ttl, a bad ttl or more than a day is refused before anything is written', async () => {
    const s = store();
    await expect(s.set('k:forever', 'v')).rejects.toBeInstanceOf(RangeError);
    await expect(s.set('k:forever', 'v', { ttlSeconds: 24 * 3600 + 1 })).rejects.toBeInstanceOf(RangeError);
    await expect(s.set('k:forever', 'v', { ttlSeconds: 1.5 })).rejects.toBeInstanceOf(RangeError);
    await expect(s.setIfAbsent('k:forever', 'v')).rejects.toBeInstanceOf(RangeError);
    await expect(s.applyIfUnchanged({ expect: [], write: [] })).rejects.toBeInstanceOf(RangeError);
    expect(await s.get('k:forever')).toBeNull();
    await s.set('k:day', 'v', { ttlSeconds: 24 * 3600 });
    expect(await s.get('k:day')).toBe('v');
  });

  it('setIfAbsent stores once, gives one of many concurrent callers the win, and works again after expiry or delete', async () => {
    const s = store();
    expect(await s.setIfAbsent('k:once', 'first', { ttlSeconds: 60 })).toBe(true);
    expect(await s.setIfAbsent('k:once', 'second', { ttlSeconds: 600 })).toBe(false);
    expect(await s.get('k:once')).toBe('first');
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => s.setIfAbsent('k:race', `v${String(i)}`, { ttlSeconds: 60 })));
    expect(results.filter(Boolean)).toHaveLength(1);
    clock.now += 61_000;
    expect(await s.setIfAbsent('k:once', 'third', { ttlSeconds: 60 })).toBe(true);
    await s.delete('k:once');
    expect(await s.setIfAbsent('k:once', 'fourth', { ttlSeconds: 60 })).toBe(true);
    expect(await s.get('k:once')).toBe('fourth');
    clock.now = T0;
  });

  it('applies a conditional change only when every key still holds what was expected, and writes nothing otherwise', async () => {
    const s = store();
    await s.set('k:a', '1', { ttlSeconds: 60 });
    await s.set('k:b', '2', { ttlSeconds: 60 });
    expect(await s.applyIfUnchanged({
      expect: [{ key: 'k:a', value: '1' }, { key: 'k:b', value: 'stale' }],
      write: [{ key: 'k:a', value: 'x', ttlSeconds: 60 }, { key: 'k:c', value: 'y', ttlSeconds: 60 }],
    })).toBe(false);
    expect([await s.get('k:a'), await s.get('k:c')]).toEqual(['1', null]);
    expect(await s.applyIfUnchanged({
      expect: [{ key: 'k:a', value: '1' }, { key: 'k:b', value: '2' }, { key: 'k:c', value: null }],
      write: [{ key: 'k:a', value: null }, { key: 'k:c', value: 'y', ttlSeconds: 60 }],
    })).toBe(true);
    expect([await s.get('k:a'), await s.get('k:b'), await s.get('k:c')]).toEqual([null, '2', 'y']);
    // Of many concurrent writers working from the same read, exactly one wins.
    const wins = await Promise.all(Array.from({ length: 6 }, (_, i) => s.applyIfUnchanged({
      expect: [{ key: 'k:b', value: '2' }], write: [{ key: 'k:b', value: `w${String(i)}`, ttlSeconds: 60 }],
    })));
    expect(wins.filter(Boolean)).toHaveLength(1);
  });

  it('keeps preview and production apart, even in one database', async () => {
    await store('preview').set('k:shared', 'preview value', { ttlSeconds: 60 });
    expect(await store('production').get('k:shared')).toBeNull();
    await store('production').set('k:shared', 'production value', { ttlSeconds: 60 });
    expect(await store('preview').get('k:shared')).toBe('preview value');
    expect(await store('production').get('k:shared')).toBe('production value');
  });

  it('holds neither the key nor the value in clear, and a value moved to another row does not open', async () => {
    const s = store();
    await s.set('idk:session:preview:synthetic-hash-one', '{"displayName":"Alex Synthetic","rockPersonId":"9001"}', { ttlSeconds: 60 });
    await s.set('idk:session:preview:synthetic-hash-two', '{"displayName":"Bo Synthetic"}', { ttlSeconds: 60 });
    const rows = await db.admin<Record<string, unknown>>('SELECT * FROM idk.sessions');
    const dump = rows.map((r) => Object.values(r).map((v) => (v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : String(v))).join('|')).join('\n');
    for (const leak of ['Alex Synthetic', '9001', 'synthetic-hash-one', 'idk:session']) expect(dump).not.toContain(leak);
    expect(rows.map((r) => r['key_hash'])).toContain(sha('idk:session:preview:synthetic-hash-one'));
    await db.admin(`UPDATE idk.sessions SET value_header = o.value_header, value_body = o.value_body
      FROM idk.sessions o WHERE idk.sessions.key_hash = $1 AND o.key_hash = $2`,
    [sha('idk:session:preview:synthetic-hash-two'), sha('idk:session:preview:synthetic-hash-one')]);
    expect(await s.get('idk:session:preview:synthetic-hash-two')).toBeNull();
    // Sealed under another environment's key: refused, so absent.
    const otherKey = new PostgresSessionStore({ db, cipher: testCipher({ environment: 'preview' }), environment: 'preview', now: () => clock.now });
    expect(await otherKey.get('idk:session:preview:synthetic-hash-one')).toBeNull();
  });

  it('answers "unavailable", never "absent", when the database cannot be used', async () => {
    const down: Database = { transaction: () => Promise.reject(new Error('synthetic outage')), close: async () => undefined };
    const s = new PostgresSessionStore({ db: down, cipher, environment: 'preview' });
    await expect(s.get('k')).rejects.toBeInstanceOf(StateStoreUnavailableError);
    await expect(s.set('k', 'v', { ttlSeconds: 5 })).rejects.toBeInstanceOf(StateStoreUnavailableError);
    await expect(s.delete('k')).rejects.toBeInstanceOf(StateStoreUnavailableError);
  });
});

describe('session rows: who may reach them', () => {
  it('lets no runtime role read, count or list sessions directly', async () => {
    await store().set('k:private', 'v', { ttlSeconds: 60 });
    for (const run of [asApp, asWorkerRole, asSystem]) {
      await expect(run('SELECT * FROM idk.sessions')).rejects.toThrow(/permission denied/);
      await expect(run('SELECT count(*) FROM idk.sessions')).rejects.toThrow(/permission denied/);
      await expect(run(`DELETE FROM idk.sessions`)).rejects.toThrow(/permission denied/);
    }
  });

  it('reads one exact key hash at a time: no wildcard, no empty list, no long list, no other environment', async () => {
    const now = new Date(clock.now).toISOString();
    const read = (env: string, hashes: string[]) =>
      asApp('SELECT key_hash FROM idk.session_read($1, $2::text[], $3::timestamptz)', [env, hashes, now]);
    await store().set('k:exact', 'v', { ttlSeconds: 60 });
    expect((await read('preview', [sha('k:exact')])).rows).toHaveLength(1);
    expect((await read('preview', [sha('k:other')])).rows).toHaveLength(0);
    expect((await read('production', [sha('k:exact')])).rows).toHaveLength(0);
    for (const bad of [[], ['%'], [''], [sha('k:exact').slice(0, 63)], Array.from({ length: 17 }, (_, i) => sha(`k:${String(i)}`))]) {
      await expect(read('preview', bad)).rejects.toThrow(/session key/);
    }
    await expect(read('staging', [sha('k:exact')])).rejects.toThrow(/environment/);
  });

  it('gives Bananabot and the maintenance login no way in, and only the maintenance login may purge', async () => {
    const now = new Date(clock.now).toISOString();
    await expect(asWorkerRole('SELECT * FROM idk.session_read($1, $2::text[], $3::timestamptz)', ['preview', [sha('k:exact')], now]))
      .rejects.toThrow(/permission denied/);
    await expect(asWorkerRole('SELECT idk.session_remove($1, $2)', ['preview', sha('k:exact')])).rejects.toThrow(/permission denied/);
    await expect(asSystem('SELECT * FROM idk.session_read($1, $2::text[], $3::timestamptz)', ['preview', [sha('k:exact')], now]))
      .rejects.toThrow(/permission denied/);
    await expect(asApp('SELECT idk.session_purge($1::timestamptz, 10)', [now])).rejects.toThrow(/permission denied/);
    await expect(asWorkerRole('SELECT idk.session_purge($1::timestamptz, 10)', [now])).rejects.toThrow(/permission denied/);
  });

  it('purges expired rows only, as the maintenance login', async () => {
    const s = store();
    clock.now = T0;
    await s.set('k:short', 'v', { ttlSeconds: 60 });
    await s.set('k:long', 'v', { ttlSeconds: 3600 });
    const removed = await purgeExpiredSessions(db, T0 + 120_000);
    expect(removed.removed).toBeGreaterThanOrEqual(1);
    const left = (await db.admin<{ key_hash: string }>('SELECT key_hash FROM idk.sessions')).map((r) => r.key_hash);
    expect(left).not.toContain(sha('k:short'));
    expect(left).toContain(sha('k:long'));
    expect((await purgeExpiredSessions(db, T0 + 120_000)).removed).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------- sign-in

function fakeSignIn(displayName = 'Alex Synthetic', person = '9001'): SignInProvider & { exchanges: number } {
  const provider = {
    exchanges: 0,
    authorizeUrl: ({ state }: { state: string }) => `https://tenant.example.test/authorize?state=${state}`,
    exchange: async () => {
      provider.exchanges += 1;
      return {
        ok: true as const,
        identity: { rockPersonId: person, subject: 'auth0|synthetic-0001', expiresAt: new Date(clock.now + 3600_000) },
        displayName,
      };
    },
  };
  return provider;
}

function identityOn(sessions: StateStore, overrides: Partial<IdentityDependencies> = {}) {
  let n = 0;
  const deps: IdentityDependencies = {
    environment: 'preview',
    serviceOrigin: ORIGIN,
    signIn: fakeSignIn(),
    sessions,
    grants: { forEnvironment: async () => [], killSwitchEngaged: async () => false },
    memberships: { activeSecurityRoles: async () => new Set<number>() },
    personStanding: { isActivePerson: async () => true },
    internalAccess: { canSeeInternalRock: async () => true },
    workerTokens: { verify: () => Promise.resolve(null) },
    names: namesDirectory(db, () => clock.now),
    now: () => clock.now,
    random: (bytes) => Buffer.alloc(bytes, (n += 1) + 40),
    ...overrides,
  };
  const identity = createIdentity(deps);
  return { identity, handler: createService({ environment: 'test', modelMode: 'mock', routes: identity.routes }), deps };
}

async function start(handler: (r: Request) => Promise<Response>, origin = ORIGIN) {
  const begun = await handler(new Request(`${origin}/auth/sign-in`));
  const state = new URL(begun.headers.get('location') ?? '').searchParams.get('state') ?? '';
  const signInCookie = begun.headers.getSetCookie()[0]?.split(';')[0] ?? '';
  return { state, signInCookie };
}
const callback = (handler: (r: Request) => Promise<Response>, state: string, signInCookie: string, origin = ORIGIN) =>
  handler(new Request(`${origin}/auth/callback?code=synthetic-code&state=${state}`, { headers: { cookie: signInCookie } }));
const sessionCookie = (response: Response) =>
  (response.headers.getSetCookie().find((c) => c.startsWith(`${IDK_SESSION_COOKIE}=`)) ?? '').split(';')[0] ?? '';

describe('person sessions on the Postgres store', () => {
  const browserStore = () => new PostgresSessionStore({
    db, cipher, environment: 'preview', now: () => clock.now, maxTtlSeconds: BROWSER_SESSION_IDLE_SECONDS,
  });
  const me = (handler: (r: Request) => Promise<Response>, cookie: string) =>
    handler(new Request(`${ORIGIN}/v1/me`, { headers: { cookie } }));

  it('keeps the persistent browser session after a restart and weeks away', async () => {
    clock.now = T0;
    const { handler } = identityOn(browserStore(), { staySignedIn: true });
    const { state, signInCookie } = await start(handler);
    const done = await callback(handler, state, signInCookie);
    expect(done.status).toBe(302);
    expect(done.headers.getSetCookie().find((c) => c.startsWith(IDK_SESSION_COOKIE))).toContain('Max-Age=34560000');
    const cookie = sessionCookie(done);

    const restarted = identityOn(browserStore(), { staySignedIn: true });
    clock.now = T0 + 60 * DAY_MS;
    expect((await me(restarted.handler, cookie)).status).toBe(200);
    clock.now = T0 + 149 * DAY_MS;
    expect((await me(restarted.handler, cookie)).status).toBe(200);
    clock.now = T0 + 239 * DAY_MS;
    expect((await me(restarted.handler, cookie)).status).toBe(401);
    clock.now = T0;
  });

  it('renews at most daily and lets one concurrent store write win', async () => {
    clock.now = T0;
    const sessions = browserStore();
    const { handler } = identityOn(sessions, { staySignedIn: true });
    const { state, signInCookie } = await start(handler);
    const cookie = sessionCookie(await callback(handler, state, signInCookie));
    const renew = vi.spyOn(sessions, 'applyIfUnchanged');
    clock.now = T0 + DAY_MS - 1000;
    expect((await me(handler, cookie)).status).toBe(200);
    expect(renew).not.toHaveBeenCalled();
    clock.now += 1000;
    const responses = await Promise.all([me(handler, cookie), me(handler, cookie)]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect((await Promise.all(renew.mock.results.map(({ value }) => value))).filter(Boolean)).toHaveLength(1);
    renew.mockClear();
    clock.now += 1000;
    expect((await me(handler, cookie)).status).toBe(200);
    expect(renew).not.toHaveBeenCalled();
    clock.now = T0;
  });

  it('upgrades a live one-day row on its next use and leaves an expired row expired', async () => {
    clock.now = T0;
    const legacy = store();
    const live = Buffer.alloc(32, 61).toString('base64url');
    const expired = Buffer.alloc(32, 62).toString('base64url');
    const record = JSON.stringify({
      v: 1, environment: 'preview', rockPersonId: '9001', displayName: 'Alex Synthetic',
      expiresAt: T0 + 400 * DAY_MS, heldUntil: T0 + DAY_MS,
    });
    for (const id of [live, expired]) {
      const hash = createHash('sha256').update(id).digest('base64url');
      await legacy.set(`idk:session:preview:${hash}`, record, { ttlSeconds: DAY_MS / 1000 });
    }

    const { handler } = identityOn(browserStore(), { staySignedIn: true });
    clock.now = T0 + 6 * 3600_000;
    expect((await me(handler, `${IDK_SESSION_COOKIE}=${live}`)).status).toBe(200);
    clock.now = T0 + 60 * DAY_MS;
    expect((await me(handler, `${IDK_SESSION_COOKIE}=${live}`)).status).toBe(200);
    expect((await me(handler, `${IDK_SESSION_COOKIE}=${expired}`)).status).toBe(401);
    clock.now = T0;
  });

  it('does not restore a session deleted while renewal is in flight', async () => {
    clock.now = T0;
    const sessions = browserStore();
    const { handler } = identityOn(sessions, { staySignedIn: true });
    const { state, signInCookie } = await start(handler);
    const cookie = sessionCookie(await callback(handler, state, signInCookie));
    const apply = sessions.applyIfUnchanged.bind(sessions);
    clock.now = T0 + DAY_MS;
    const renew = vi.spyOn(sessions, 'applyIfUnchanged').mockImplementationOnce(async (change) => {
      const out = await handler(new Request(`${ORIGIN}/auth/sign-out`, {
        method: 'POST', headers: { cookie, origin: ORIGIN },
      }));
      expect(out.status).toBe(200);
      return apply(change);
    });
    await me(handler, cookie);
    expect(renew).toHaveBeenCalled();
    expect((await me(handler, cookie)).status).toBe(401);
    clock.now = T0;
  });

  it('signs in, reads, signs out and expires, with idk needing no Redis', async () => {
    clock.now = T0;
    const { identity, handler } = identityOn(store());
    const { state, signInCookie } = await start(handler);
    const done = await callback(handler, state, signInCookie);
    expect(done.status).toBe(302);
    const cookie = sessionCookie(done);
    const me = await handler(new Request(`${ORIGIN}/v1/me`, { headers: { cookie } }));
    expect(await me.json()).toMatchObject({ person: { id: 'person:preview:9001', name: 'Alex Synthetic', first: 'Alex' } });
    // The row never holds the session id.
    const id = cookie.split('=')[1] ?? '';
    const dump = JSON.stringify(await db.admin('SELECT key_hash, key_id FROM idk.sessions'));
    expect(dump).not.toContain(id);

    const out = await handler(new Request(`${ORIGIN}/auth/sign-out`, { method: 'POST', headers: { cookie, origin: ORIGIN } }));
    expect(out.status).toBe(200);
    expect(await identity.authenticator.person(new Request(`${ORIGIN}/v1/me`, { headers: { cookie } }))).toBeNull();

    const again = await start(handler);
    const second = sessionCookie(await callback(handler, again.state, again.signInCookie));
    expect(await identity.authenticator.person(new Request(`${ORIGIN}/v1/me`, { headers: { cookie: second } }))).not.toBeNull();
    clock.now += 3600_000;
    expect(await identity.authenticator.person(new Request(`${ORIGIN}/v1/me`, { headers: { cookie: second } }))).toBeNull();
    clock.now = T0;
  });

  it('asks for a fresh sign-in on a browser where someone signed out, until someone signs in again', async () => {
    clock.now = T0;
    const asked: boolean[] = [];
    const signIn = fakeSignIn();
    const recording: SignInProvider = { ...signIn, exchange: signIn.exchange, authorizeUrl: (input) => {
      asked.push(input.fresh === true);
      return signIn.authorizeUrl(input);
    } };
    const { handler } = identityOn(store(), { signIn: recording });
    const first = await start(handler);
    const cookie = sessionCookie(await callback(handler, first.state, first.signInCookie));
    const out = await handler(new Request(`${ORIGIN}/auth/sign-out`, { method: 'POST', headers: { cookie, origin: ORIGIN } }));
    const marker = (out.headers.getSetCookie().find((c) => c.startsWith(`${IDK_SIGNED_OUT_COOKIE}=1`)) ?? '').split(';')[0] ?? '';
    expect(marker).toBe(`${IDK_SIGNED_OUT_COOKIE}=1`);
    const begun = await handler(new Request(`${ORIGIN}/auth/sign-in`, { headers: { cookie: marker } }));
    const state = new URL(begun.headers.get('location') ?? '').searchParams.get('state') ?? '';
    const signInCookie = begun.headers.getSetCookie()[0]?.split(';')[0] ?? '';
    const back = await callback(handler, state, `${signInCookie}; ${marker}`);
    expect(back.headers.getSetCookie()).toContain(`${IDK_SIGNED_OUT_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
    expect(asked).toEqual([false, true]);
  });

  it('asks for a fresh sign-in after a refused callback or ?fresh=1 so retries can switch accounts', async () => {
    clock.now = T0;
    const asked: boolean[] = [];
    const base = fakeSignIn();
    const recording: SignInProvider = {
      authorizeUrl: (input) => {
        asked.push(input.fresh === true);
        return base.authorizeUrl(input);
      },
      exchange: async () => ({ ok: false, reason: 'missing-rock-person' }),
    };
    const { handler } = identityOn(store(), { signIn: recording });
    const first = await start(handler);
    const refused = await callback(handler, first.state, first.signInCookie);
    expect(refused.headers.get('location')).toBe(`${ORIGIN}/?signin=not-in-rock`);
    const marker = (refused.headers.getSetCookie().find((c) => c.startsWith(`${IDK_SIGNED_OUT_COOKIE}=1`)) ?? '').split(';')[0] ?? '';
    expect(marker).toBe(`${IDK_SIGNED_OUT_COOKIE}=1`);

    await handler(new Request(`${ORIGIN}/auth/sign-in`, { headers: { cookie: marker } }));
    await handler(new Request(`${ORIGIN}/auth/sign-in?fresh=1`));
    expect(asked).toEqual([false, true, true]);
  });

  for (const [name, build] of [['Postgres', () => store()], ['in-memory', () => new InMemoryStateStore(() => clock.now)]] as const) {
    it(`lets exactly one of two concurrent callbacks use a sign-in state, and refuses a replay (${name})`, async () => {
      clock.now = T0;
      const signIn = fakeSignIn();
      const { handler } = identityOn(build(), { signIn });
      const { state, signInCookie } = await start(handler);
      const both = await Promise.all([callback(handler, state, signInCookie), callback(handler, state, signInCookie)]);
      const refused = `${ORIGIN}/?signin=expired`;
      expect(both.map((r) => r.headers.get('location') === refused).sort()).toEqual([false, true]);
      expect(signIn.exchanges).toBe(1);
      expect((await callback(handler, state, signInCookie)).headers.get('location')).toBe(refused);
    });
  }

  it('never accepts a preview session in production, even from the same database', async () => {
    clock.now = T0;
    const preview = identityOn(store('preview'));
    const { state, signInCookie } = await start(preview.handler);
    const cookie = sessionCookie(await callback(preview.handler, state, signInCookie));
    const production = identityOn(store('production'), { environment: 'production', serviceOrigin: PROD_ORIGIN });
    expect(await production.identity.authenticator.person(new Request(`${PROD_ORIGIN}/v1/me`, { headers: { cookie } }))).toBeNull();
    expect(await preview.identity.authenticator.person(new Request(`${ORIGIN}/v1/me`, { headers: { cookie } }))).not.toBeNull();
  });

  it('records the name a person signed in with, as that person, and keeps it current', async () => {
    clock.now = T0;
    const first = identityOn(store(), { signIn: fakeSignIn('  Dana   Synthetic ', '9002') });
    const a = await start(first.handler);
    await callback(first.handler, a.state, a.signInCookie);
    expect(await db.admin('SELECT person_id, display_name, first_name FROM idk.people WHERE person_id = $1', ['person:preview:9002']))
      .toEqual([{ person_id: 'person:preview:9002', display_name: 'Dana Synthetic', first_name: 'Dana' }]);
    const renamed = identityOn(store(), { signIn: fakeSignIn('Dana Renamed-Synthetic', '9002') });
    const b = await start(renamed.handler);
    await callback(renamed.handler, b.state, b.signInCookie);
    expect((await db.admin<{ display_name: string }>('SELECT display_name FROM idk.people WHERE person_id = $1', ['person:preview:9002']))[0]?.display_name)
      .toBe('Dana Renamed-Synthetic');
  });

  it('still signs a person in when their name cannot be recorded', async () => {
    clock.now = T0;
    const { handler } = identityOn(store(), { names: { record: () => Promise.reject(new Error('synthetic outage')) } });
    const { state, signInCookie } = await start(handler);
    expect((await callback(handler, state, signInCookie)).status).toBe(302);
  });

  it('cleans a name to one line of at most 120 characters', () => {
    expect(cleanName(' Ana\u0000\nSynthetic\t ')).toBe('Ana Synthetic');
    expect(cleanName('x'.repeat(300))).toHaveLength(120);
    expect(cleanName('\u0007 ')).toBe('');
  });
});

// ---------------------------------------------------------------------------------------- names

describe('who may read a name', () => {
  it('lets a person write and read only their own row; Bananabot and maintenance get nothing', async () => {
    await namesDirectory(db, () => clock.now).record('person:preview:7001', 'Eve Synthetic');
    await expect(asApp(`INSERT INTO idk.people (person_id, display_name, first_name, updated_at)
      VALUES ('person:preview:7002', 'Forged Name', 'Forged', now())`, [], 'person:preview:7001')).rejects.toThrow(/row-level security/);
    await expect(asApp(`UPDATE idk.people SET display_name = 'Forged Name' WHERE person_id = 'person:preview:9001' RETURNING 1`, [],
      'person:preview:7001').then((r) => r.rowCount)).resolves.toBe(0);
    expect((await asApp('SELECT person_id FROM idk.people', [], 'person:preview:7001')).rows).toEqual([{ person_id: 'person:preview:7001' }]);
    for (const run of [asWorkerRole, asSystem]) {
      await expect(run('SELECT * FROM idk.people')).rejects.toThrow(/permission denied/);
      await expect(run(`SELECT * FROM idk.people_named(ARRAY['person:preview:7001'])`)).rejects.toThrow(/permission denied/);
    }
  });
});

describe('names beside knowledge records', () => {
  let h: Harness;
  const BEN_STAFF_EDIT = 'A synthetic correction to payroll by Ben.';

  beforeAll(async () => {
    h = await knowledgeHarness();
    const names = namesDirectory(h.db, () => T0);
    await names.record(people.olu.principal.id, 'Olu Directory-Synthetic');
    await names.record(people.ana.principal.id, 'Ana Directory-Synthetic');
    await names.record(people.ben.principal.id, 'Ben Directory-Synthetic');
    await names.record(people.nobody.principal.id, 'Nia Directory-Synthetic');
    const sent = await h.json<{ id: string }>('ana', '/v1/knowledge/contributions', {
      method: 'POST',
      body: { articleId: A.email, baseRevisionId: await h.current(A.email), title: 'The weekend email', summary: 'How the weekend email request works.',
        blocks: [paragraph('Corrected by a synthetic writer.')], note: 'Synthetic correction.' },
    });
    expect((await h.publisher.publishContribution(steward, sent.body.id)).ok).toBe(true);
    // Ben is named only on a staff article.
    const staff = await h.json<{ id: string }>('ben', '/v1/knowledge/contributions', {
      method: 'POST',
      body: { articleId: A.staff, baseRevisionId: await h.current(A.staff), title: 'Payroll dates', summary: 'When payroll closes.',
        blocks: [paragraph(BEN_STAFF_EDIT)], note: 'Synthetic correction.' },
    });
    expect((await h.publisher.publishContribution(steward, staff.body.id)).ok).toBe(true);
  });
  afterAll(async () => h.db.close());

  const named = (who: keyof typeof people, ids: string[]) =>
    h.db.transaction({ role: 'app', actorId: people[who].principal.id, audiences: [...people[who].audiences], knowledge: syntheticView(people[who].audiences) }, (tx) => namesFor(tx, ids));

  it('names the writer on an article, never B3 or a reader', async () => {
    const { body } = await h.json<{ writtenBy: string; publishedBy: string; stamp: { by: string }; people: { id: string; name: string }[] }>(
      'ben', '/v1/knowledge/articles/weekend-email');
    expect(body.writtenBy).toBe(people.ana.principal.id);
    expect(body.publishedBy).toBe('b3');
    expect(body.people).toEqual([
      { id: people.ana.principal.id, name: 'Ana Directory-Synthetic' },
    ]);
    expect(JSON.stringify(body.people)).not.toMatch(/b3|Ben|Nia/);
  });

  it('names people in the record of changes, for that page only', async () => {
    const { body } = await h.json<{ entries: { by: string }[]; people: { id: string; name: string }[] }>('ana', '/v1/knowledge/changes');
    const byIds = new Set(body.entries.map((e) => e.by));
    expect(body.people.map((p) => p.id).every((id) => byIds.has(id))).toBe(true);
    expect(body.people).toEqual([]);
    expect(JSON.stringify(body)).not.toMatch(/Ben Directory|Ana Directory|Nia Directory/);
  });

  it('answers only for people named on records the reader may read now', async () => {
    const ids = [people.ben.principal.id, people.olu.principal.id, people.nobody.principal.id, 'b3', ''];
    expect((await named('ana', ids)).map((p) => p.name)).toEqual([]);
    expect((await named('ben', ids)).map((p) => p.name)).toEqual(['Ben Directory-Synthetic']);
    // Someone named on nothing: only they see their own name.
    expect(await named('nobody', [people.ana.principal.id, people.nobody.principal.id])).toEqual([
      { id: people.nobody.principal.id, name: 'Nia Directory-Synthetic' },
    ]);
    // No actor, no names.
    const anonymous = await h.db.transaction({ role: 'app', actorId: 'idk:session-store', audiences: [] },
      (tx) => tx.query('SELECT * FROM idk.people_named($1::text[])', [ids]));
    expect(anonymous.rows).toEqual([]);
  });

  it('keeps a person’s suggestion private from the section owner during escalation', async () => {
    const ESC = '00000000-0000-4000-8000-0000000000e7';
    const PROPOSAL = '00000000-0000-4000-8000-0000000000e8';
    await h.db.admin(`INSERT INTO idk.revisions (article_id, id, title, schema_version, blocks, author_kind, author_id, created_at,
        version, summary, change, note, base_revision_id, authorship)
      VALUES ($1, $2, 'Leader notes', 1, $3::jsonb, 'person', $4, now(), 1, 'For leaders.', 'contribution', 'Synthetic.', $5, 'human')`,
    [A.leaders, PROPOSAL, JSON.stringify([paragraph('A synthetic proposal from Ben.')]), people.ben.principal.id, await h.current(A.leaders)]);
    await h.db.admin(`INSERT INTO idk.escalations (id, article_id, node_id, reason, summary, why, raised_at, proposal_revision_id, audiences, campuses)
      VALUES ($1, $2, 'requests', 'conflict', 'Synthetic change.', 'Synthetic reason.', now(), $3, '{leaders,staff}', '{MNL,BNE,SEL}')`, [ESC, A.leaders, PROPOSAL]);
    const { body } = await h.json<{ escalations: { proposal: { writtenBy: string } }[]; people: { id: string; name: string }[] }>(
      'olu', '/v1/knowledge/escalations');
    expect(body.escalations[0]?.proposal).toBeNull();
    expect(body.people).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------- gaps

describe('questions sent to B3 carry no name from the directory', () => {
  let w: World;
  beforeAll(async () => {
    w = await world();
  });
  afterAll(async () => w.db.close());

  it('keeps the directory out of the operator’s and Bananabot’s gap views', async () => {
    // The directory holds a name the asker never put in a question.
    await namesDirectory(w.db, () => w.now.ms).record(ANA, 'Ana Directory-Only');
    const { caseId } = await sendSummary(w);
    const views = [
      await w.handler(asPerson(MARCO, 'GET', '/v1/admin/gaps')),
      await w.handler(asPerson(MARCO, 'GET', `/v1/admin/gaps/${caseId}`)),
      await w.handler(asWorker('GET', '/v1/steward/gaps')),
      await w.handler(asWorker('GET', `/v1/steward/gaps/${caseId}`)),
    ];
    for (const view of views) {
      expect(view.status).toBe(200);
      const text = JSON.stringify(await json(view));
      expect(text).not.toContain('Directory-Only');
      expect(text).not.toContain('"people"');
    }
    // The operator's view still never says who asked.
    expect(JSON.stringify(await json(await w.handler(asPerson(MARCO, 'GET', '/v1/admin/gaps'))))).not.toContain(ANA);
  });
});

// ---------------------------------------------------------------------------------------- the purge job

describe('the sessions.purge job', () => {
  it('is registered with the cron route and runs as the maintenance login', async () => {
    const secret = 'synthetic-cron-secret-'.repeat(2);
    const app = createIdkApplication({
      db,
      cipher,
      serviceOrigin: ORIGIN,
      identity: {
        environment: 'preview', serviceOrigin: ORIGIN, signIn: fakeSignIn(), sessions: store(),
        grants: { forEnvironment: async () => [], killSwitchEngaged: async () => false },
        memberships: { activeSecurityRoles: async () => new Set<number>() },
        workerTokens: { verify: () => Promise.resolve(null) },
      },
      gateway: createModelGateway({ env: { RI_ENVIRONMENT: 'test' } }),
      model: 'mock',
      linkHosts: [],
      templates: { list: () => Promise.resolve([]) },
      steward: stewardConfigFromEnv({ IDK_SERVICE_ORIGIN: ORIGIN }),
      cronSecret: secret,
      now: () => T0 + 2 * 24 * 3600_000,
    });
    clock.now = T0;
    await store().set('k:purge-me', 'v', { ttlSeconds: 60 });
    const service = createService({ environment: 'test', modelMode: 'mock', routes: app.routes });
    const response = await service(new Request(`${ORIGIN}/internal/jobs/run?kind=sessions.purge`, { headers: { authorization: `Bearer ${secret}` } }));
    expect(response.status).toBe(200);
    const body = await response.json() as { kind: string; result: { removed: number } };
    expect(body.kind).toBe('sessions.purge');
    expect(body.result.removed).toBeGreaterThanOrEqual(1);
    expect(await db.admin('SELECT 1 FROM idk.sessions WHERE key_hash = $1', [sha('k:purge-me')])).toEqual([]);
    expect((await service(new Request(`${ORIGIN}/internal/jobs/run?kind=sessions.purge`))).status).toBe(401);
  });
});

describe('a name for bylines', () => {
  it('drops characters that change how it reads without showing, and never cuts a character in half', () => {
    // A right-to-left override would show "Ana Synthetic\u202eB3" with its end reversed.
    expect(cleanName('Ana\u202e Synthetic\u2066\u200b')).toBe('Ana Synthetic');
    expect(cleanName('\ufeffBen\u200f Synthetic')).toBe('Ben Synthetic');
    expect(cleanName('Cy\u0085Synthetic\u2028x')).toBe('Cy Synthetic x');
    // The zero-width joiner holds an emoji sequence together.
    expect(cleanName('Dee \u{1F469}\u200D\u{1F4BB}')).toBe('Dee \u{1F469}\u200D\u{1F4BB}');
    const long = 'a'.repeat(119) + '\u{1F600}\u{1F600}';
    expect(Array.from(cleanName(long))).toHaveLength(120);
    expect(cleanName(long).endsWith('\u{1F600}')).toBe(true);
  });
});
