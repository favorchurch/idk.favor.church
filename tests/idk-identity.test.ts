import { RockAccessError } from '../src/adapters/rock/internal-access.js';
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWK } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  audiencesFrom, capabilitiesFrom, decideCapabilities, personIdFor, rockPersonIdOf,
} from '../src/domain/idk/authorization.js';
import type {
  CapabilityGrant, CapabilityGrants, RockGroupMemberships, RockPersonStanding,
} from '../src/ports/idk/identity.js';
import type { InternalRockAccess, SignInProvider } from '../src/ports/sign-in.js';
import { createService } from '../src/service/router.js';
import {
  createIdentity,
  createWorkerTokenVerifier,
  IDK_SESSION_COOKIE,
  IDK_SIGN_IN_COOKIE,
  safeReturnPath,
  WORKER_TOKEN_TYPE,
  type IdentityDependencies,
} from '../src/service/idk/identity/index.js';
import { StateStoreUnavailableError } from '../src/ports/state-store.js';
import { IdentityUnavailableError } from '../src/ports/idk/request-context.js';
import { MAX_SESSION_STORE_TTL_SECONDS } from '../src/adapters/postgres/session-store.js';
import { InMemoryStateStore } from '../src/testing/in-memory-state-store.js';

// Everything here is invented: hosts, groups, people, subjects. Keys are generated per run.
const ORIGIN = 'https://idk-preview.example.test';
const PROD_ORIGIN = 'https://idk.example.test';
const ROCK = 'https://rock-preview.example.test';
const T0 = Date.parse('2026-12-10T08:00:00Z');
const PERSON = '9001';
const STAFF_GROUP = 11;
const LEADER_GROUP = 12;
const CONTRIBUTE_GROUP = 13;
const WORKER_ISS = 'https://steward.example.test';
const WORKER_AUD = 'idk-preview:steward';

class FakeGrants implements CapabilityGrants {
  rows: (Extract<CapabilityGrant, { rockGroupId: number }> & { environment: 'preview' | 'production' })[] = [
    { capability: 'read-staff', rockGroupId: STAFF_GROUP, environment: 'preview' },
    { capability: 'read-leaders', rockGroupId: LEADER_GROUP, environment: 'preview' },
    { capability: 'contribute', rockGroupId: CONTRIBUTE_GROUP, environment: 'preview' },
    { capability: 'operate', rockGroupId: STAFF_GROUP, environment: 'production' },
    { capability: 'read-signed-in', rockGroupId: 99, environment: 'production' },
  ];
  switches = new Map<string, boolean>();
  failing = false;
  reads: { role: string; id: string }[] = [];
  async forEnvironment(environment: 'preview' | 'production', reader: { role: 'app' | 'worker'; id: string }) {
    this.reads.push(reader);
    if (this.failing) throw new Error('database down');
    return this.rows.filter((row) => row.environment === environment)
      .map(({ capability, rockGroupId }) => ({ capability, rockGroupId }));
  }
  async killSwitchEngaged(name: string, reader: { role: 'app' | 'worker'; id: string }) {
    this.reads.push(reader);
    if (this.failing) throw new Error('database down');
    return this.switches.get(name) ?? false;
  }
}

class FakeRock implements RockGroupMemberships {
  members = new Map<string, Set<number>>([[PERSON, new Set([STAFF_GROUP])]]);
  failing = false;
  calls = 0;
  asked: number[][] = [];
  async activeSecurityRoles(rockPersonId: string, candidates: ReadonlySet<number>) {
    this.calls += 1;
    this.asked.push([...candidates].sort());
    if (this.failing) throw new Error('Rock down');
    return new Set([...(this.members.get(rockPersonId) ?? [])]);
  }
}

/** Rock person standing: who is an active, living Rock person now. */
class FakeStanding implements RockPersonStanding {
  active = new Set<string>([PERSON]);
  failing = false;
  calls = 0;
  async isActivePerson(rockPersonId: string) {
    this.calls += 1;
    if (this.failing) throw new Error('Rock down');
    return this.active.has(rockPersonId);
  }
}

/** Ask Rock's rule: who Rock lets see internal Rock. */
class FakeInternal implements InternalRockAccess {
  internal = new Set<string>([PERSON]);
  failing = false;
  calls = 0;
  async canSeeInternalRock(rockPersonId: string) {
    this.calls += 1;
    if (this.failing) throw new Error('Rock down');
    return this.internal.has(rockPersonId);
  }
}

function fakeSignIn(person = PERSON, expiresIn = 3600_000): SignInProvider & { seen: { redirectUri: string }[] } {
  const seen: { redirectUri: string }[] = [];
  return {
    seen,
    authorizeUrl: ({ state, codeChallenge, redirectUri }) => {
      seen.push({ redirectUri });
      return `https://tenant.example.test/authorize?state=${state}&code_challenge=${codeChallenge}` +
        `&code_challenge_method=S256&redirect_uri=${encodeURIComponent(redirectUri)}`;
    },
    exchange: async () => ({
      ok: true,
      identity: { rockPersonId: person, subject: 'auth0|synthetic-0001', expiresAt: new Date(clock.now + expiresIn) },
      displayName: 'Alex Synthetic',
    }),
  };
}

const clock = { now: T0 };
let workerKeys: { publicKey: CryptoKey; privateKey: CryptoKey };
let workerJwk: JWK;
let otherKeys: { publicKey: CryptoKey; privateKey: CryptoKey };
let rsaKeys: { publicKey: CryptoKey; privateKey: CryptoKey };

beforeAll(async () => {
  workerKeys = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
  otherKeys = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
  rsaKeys = await generateKeyPair('RS256');
  workerJwk = { ...(await exportJWK(workerKeys.publicKey)), kid: 'w1' };
});

function setup(overrides: Partial<IdentityDependencies> = {}) {
  clock.now = T0;
  // The limit of the store idk's sign-in runs on in every deployment, so no flow here writes an
  // entry the real store would refuse (as #268's year-long session did, failing every sign-in).
  const store = new InMemoryStateStore(() => clock.now, { maxTtlSeconds: MAX_SESSION_STORE_TTL_SECONDS });
  const grants = new FakeGrants();
  const rock = new FakeRock();
  const standing = new FakeStanding();
  const internal = new FakeInternal();
  let n = 0;
  const deps: IdentityDependencies = {
    environment: 'preview',
    serviceOrigin: ORIGIN,
    embedOrigins: [ROCK],
    signIn: fakeSignIn(),
    sessions: store,
    grants,
    memberships: rock,
    personStanding: standing,
    internalAccess: internal,
    workerTokens: createWorkerTokenVerifier({
      issuer: WORKER_ISS, audience: WORKER_AUD, publicKeys: [workerJwk], subjects: ['bananabot'], now: () => clock.now,
    }),
    now: () => clock.now,
    random: (bytes) => Buffer.alloc(bytes, (n += 1)),
    ...overrides,
  };
  const identity = createIdentity(deps);
  const handler = createService({ environment: 'test', modelMode: 'mock', routes: identity.routes });
  return { identity, handler, store, grants, rock, standing, internal, deps };
}

type Setup = ReturnType<typeof setup>;

async function signIn(s: Setup, returnTo: string | null = '/knowledge', origin = ORIGIN) {
  const start = await s.handler(new Request(`${origin}/auth/sign-in${returnTo === null ? '' : `?return=${encodeURIComponent(returnTo)}`}`));
  const authorize = new URL(start.headers.get('location') ?? '');
  const state = authorize.searchParams.get('state') ?? '';
  const signInCookie = start.headers.getSetCookie()[0]?.split(';')[0] ?? '';
  const callback = await s.handler(new Request(`${origin}/auth/callback?code=synthetic-code&state=${state}`,
    { headers: { cookie: signInCookie } }));
  const session = callback.headers.getSetCookie().find((c) => c.startsWith(`${IDK_SESSION_COOKIE}=`)) ?? '';
  return { start, authorize, state, signInCookie, callback, cookie: session.split(';')[0] ?? '' };
}

const asPerson = (cookie: string | null, path = '/v1/me', headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${path}`, { headers: cookie === null ? headers : { cookie, ...headers } });

function workerToken(claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}, key = workerKeys.privateKey) {
  const iat = Math.floor(clock.now / 1000);
  const payload = Object.fromEntries(Object.entries({
    scope: 'knowledge:publish gaps:read', iss: WORKER_ISS, aud: WORKER_AUD, sub: 'bananabot',
    jti: 'synthetic-jti-1', iat, exp: iat + 120, ...claims,
  }).filter(([, value]) => value !== undefined));
  return new SignJWT(payload).setProtectedHeader({ alg: 'EdDSA', typ: WORKER_TOKEN_TYPE, kid: 'w1', ...header }).sign(key);
}
const asWorker = (token: string, extra: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/v1/steward/work`, { headers: { authorization: `Bearer ${token}`, ...extra } });

describe('reading idk from an assistant', () => {
  it('is offered only where the reader is on, and only to someone signed in', async () => {
    const offered = async (s: Setup, cookie: string | null) =>
      ((await (await s.handler(asPerson(cookie))).json()) as { connectAi?: boolean }).connectAi;
    const off = setup();
    expect(await offered(off, (await signIn(off)).cookie)).toBeUndefined();
    const on = setup({ tokenOwner: { ownerOf: async () => null } });
    expect(await offered(on, (await signIn(on)).cookie)).toBe(true);
    expect(await offered(on, null)).toBeUndefined();
  });
});

describe('person sessions', () => {
  it('treats a request with no session as signed out', async () => {
    const s = setup();
    expect(await s.identity.authenticator.person(asPerson(null))).toBeNull();
    const me = await s.handler(asPerson(null));
    expect(me.status).toBe(401);
    expect(await me.json()).toEqual({ error: 'signed_out' });
  });

  it('signs in with PKCE on idk’s own callback and sets a host-only, script-proof, same-site cookie', async () => {
    const s = setup();
    const { authorize, callback } = await signIn(s, '/knowledge/a-guide?campus=central#steps');
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorize.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/auth/callback`);
    expect(callback.status).toBe(302);
    expect(callback.headers.get('location')).toBe(`${ORIGIN}/knowledge/a-guide?campus=central#steps`);
    const cookies = callback.headers.getSetCookie();
    expect(cookies).toContain(`${IDK_SIGN_IN_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
    expect(cookies.find((c) => c.startsWith(IDK_SESSION_COOKIE))).toMatch(
      new RegExp(`^${IDK_SESSION_COOKIE}=[A-Za-z0-9_-]{43}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=3600$`));
  });

  it('stores only a hash of the session id', async () => {
    const s = setup();
    const { cookie } = await signIn(s);
    const id = cookie.split('=')[1] ?? '';
    expect(await s.store.get(`idk:session:preview:${id}`)).toBeNull();
  });

  it('answers /v1/me with the person, their capabilities and the audiences those open', async () => {
    const s = setup();
    const { cookie } = await signIn(s);
    const me = await s.handler(asPerson(cookie));
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({
      person: { id: 'person:preview:9001', name: 'Alex Synthetic', first: 'Alex', role: 'Staff' },
      capabilities: ['read-signed-in', 'read-staff', 'ask', 'request'],
      audiences: ['signed-in', 'leaders', 'staff'],
    });
    const context = await s.identity.authenticator.person(asPerson(cookie));
    expect(context?.principal).toEqual({ kind: 'person', id: 'person:preview:9001' });
  });

  it('refuses a callback from a browser that did not start the sign-in, and a replayed one', async () => {
    const s = setup();
    const start = await s.handler(new Request(`${ORIGIN}/auth/sign-in`));
    const state = new URL(start.headers.get('location') ?? '').searchParams.get('state') ?? '';
    const forged = await s.handler(new Request(`${ORIGIN}/auth/callback?code=c&state=${state}`));
    expect(forged.status).toBe(302);
    expect(forged.headers.get('location')).toBe(`${ORIGIN}/?signin=expired`);
    expect(forged.headers.getSetCookie().some((c) => c.startsWith(`${IDK_SESSION_COOKIE}=`) && !c.includes('Max-Age=0'))).toBe(false);

    const s2 = setup();
    const first = await signIn(s2);
    const replay = await s2.handler(new Request(`${ORIGIN}/auth/callback?code=synthetic-code&state=${first.state}`,
      { headers: { cookie: first.signInCookie } }));
    expect(replay.headers.get('location')).toBe(`${ORIGIN}/?signin=expired`);
    expect(replay.headers.getSetCookie().some((c) => c.startsWith(`${IDK_SESSION_COOKIE}=`))).toBe(false);
  });

  it('waits long enough for a first sign-in that includes registering with Rock (#119)', async () => {
    const s = setup();
    const start = await s.handler(new Request(`${ORIGIN}/auth/sign-in`));
    const state = new URL(start.headers.get('location') ?? '').searchParams.get('state') ?? '';
    const signInCookie = start.headers.getSetCookie()[0] ?? '';
    expect(signInCookie).toContain('Max-Age=1800');
    clock.now += 11 * 60_000;
    const late = await s.handler(new Request(`${ORIGIN}/auth/callback?code=synthetic-code&state=${state}`,
      { headers: { cookie: signInCookie.split(';')[0] ?? '' } }));
    expect(late.status).toBe(302);
    expect(late.headers.getSetCookie().some((c) => c.startsWith(`${IDK_SESSION_COOKIE}=`) && !c.includes('Max-Age=0'))).toBe(true);
  });

  it('sends a sign-in Auth0 declined, or Rock cannot confirm, back to the sign-in page with a reason', async () => {
    const s = setup();
    const declined = await s.handler(new Request(`${ORIGIN}/auth/callback?error=access_denied&state=x`));
    expect(declined.headers.get('location')).toBe(`${ORIGIN}/?signin=refused`);
    const noPerson = setup({ signIn: { ...fakeSignIn(PERSON), exchange: () => Promise.resolve({ ok: false as const, reason: 'missing-rock-person' as const }) } });
    const { callback } = await signIn(noPerson);
    expect(callback.status).toBe(302);
    expect(callback.headers.get('location')).toBe(`${ORIGIN}/?signin=not-in-rock`);
    expect(callback.headers.getSetCookie().some((c) => c.startsWith(`${IDK_SESSION_COOKIE}=`))).toBe(false);
    // Any other failed exchange is not blamed on the person's Rock record.
    const failedExchange = setup({ signIn: { ...fakeSignIn(PERSON), exchange: () => Promise.resolve({ ok: false as const, reason: 'exchange-failed' as const }) } });
    expect((await signIn(failedExchange)).callback.headers.get('location')).toBe(`${ORIGIN}/?signin=refused`);
    const thrown = setup({ signIn: { ...fakeSignIn(PERSON), exchange: () => Promise.reject(new Error('synthetic')) } });
    expect((await signIn(thrown)).callback.headers.get('location')).toBe(`${ORIGIN}/?signin=refused`);
  });

  it('ends a session at its expiry', async () => {
    const s = setup();
    const { cookie } = await signIn(s);
    clock.now += 3600_000;
    expect(await s.identity.authenticator.person(asPerson(cookie))).toBeNull();
  });

  it('never lets a session outlive eight hours, whatever the sign-in proof says', async () => {
    const s = setup({ signIn: fakeSignIn(PERSON, 48 * 3600_000) });
    const { callback } = await signIn(s);
    expect(callback.headers.getSetCookie().find((c) => c.startsWith(IDK_SESSION_COOKIE))).toContain('Max-Age=28800');
  });

  it('keeps a person signed in for about a year of use when idk is told to, however soon the sign-in proof ends', async () => {
    const s = setup({ signIn: fakeSignIn(PERSON, 3600_000), staySignedIn: true });
    const { callback, cookie } = await signIn(s);
    expect(callback.headers.getSetCookie().find((c) => c.startsWith(IDK_SESSION_COOKIE))).toContain('Max-Age=34560000');
    // Held a day at a time, carried on by each use: the session store keeps no entry longer.
    for (let day = 1; day <= 399; day += 1) {
      clock.now += 24 * 3600_000 - 60_000;
      expect(await s.identity.authenticator.person(asPerson(cookie))).not.toBeNull();
    }
    clock.now += 2 * 24 * 3600_000;
    expect(await s.identity.authenticator.person(asPerson(cookie))).toBeNull();
  });

  it('signs a person out after more than a day away, as the store holds a session a day at a time', async () => {
    const s = setup({ signIn: fakeSignIn(PERSON, 3600_000), staySignedIn: true });
    const { cookie } = await signIn(s);
    clock.now += 25 * 3600_000;
    expect(await s.identity.authenticator.person(asPerson(cookie))).toBeNull();
  });

  it('signs out only from idk’s own origin, and the session stops working at once', async () => {
    const s = setup();
    const { cookie } = await signIn(s);
    const fromRock = await s.handler(new Request(`${ORIGIN}/auth/sign-out`, { method: 'POST', headers: { cookie, origin: ROCK } }));
    expect(fromRock.status).toBe(403);
    const noOrigin = await s.handler(new Request(`${ORIGIN}/auth/sign-out`, { method: 'POST', headers: { cookie } }));
    expect(noOrigin.status).toBe(403);
    expect(await s.identity.authenticator.person(asPerson(cookie))).not.toBeNull();

    const out = await s.handler(new Request(`${ORIGIN}/auth/sign-out`, { method: 'POST', headers: { cookie, origin: ORIGIN } }));
    expect(out.status).toBe(200);
    expect(out.headers.getSetCookie()).toContain(`${IDK_SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
    expect(await s.identity.authenticator.person(asPerson(cookie))).toBeNull();
  });

  it('ignores a request carrying two session cookies', async () => {
    const s = setup();
    const { cookie } = await signIn(s);
    const planted = `${IDK_SESSION_COOKIE}=${'A'.repeat(43)}`;
    expect(await s.identity.authenticator.person(asPerson(`${cookie}; ${planted}`))).toBeNull();
  });
});

describe('open redirects', () => {
  const hostile = [
    'https://evil.example.test/', '//evil.example.test', '/\\evil.example.test', '\\\\evil.example.test',
    'javascript:alert(1)', ' /knowledge', '/knowledge\r\nLocation: https://evil.example.test', 'evil.example.test',
    '/auth/callback?code=x', `${ORIGIN}.evil.example.test/`, `${ORIGIN}/knowledge`, '',
  ];

  it.each(hostile)('returns to idk’s home for %j', async (attempt) => {
    const s = setup();
    const { callback } = await signIn(s, attempt);
    expect(callback.headers.get('location')).toBe(`${ORIGIN}/`);
  });

  it('keeps a plain same-origin path', () => {
    expect(safeReturnPath('/ask/c-1?x=1', ORIGIN)).toBe('/ask/c-1?x=1');
    expect(safeReturnPath('/%2F%2Fevil.example.test', ORIGIN)).toBe('/%2F%2Fevil.example.test');
    expect(safeReturnPath(null, ORIGIN)).toBe('/');
  });
});

const capabilitiesOf = async (s: Setup, cookie: string) =>
  [...(await s.identity.authenticator.person(asPerson(cookie)))?.capabilities ?? []];

describe('authorization: standing, Ask Rock’s rule, and explicit grants (idk #55)', () => {
  it('decides from standing, the internal-Rock rule and grant rows, and ignores rows for policy capabilities', () => {
    const grants = [
      { capability: 'read-leaders', rockGroupId: 12 }, { capability: 'contribute', rockGroupId: 12 },
      { capability: 'operate', rockGroupId: 14 },
      { capability: 'ask', rockGroupId: 12 }, { capability: 'request', rockGroupId: 12 },
      { capability: 'read-signed-in', rockGroupId: 12 },
    ] as const;
    expect([...capabilitiesFrom(new Set([12]), grants)]).toEqual(['read-leaders', 'contribute']);
    const decide = (activePerson: boolean, seesInternalRock: boolean, memberOf: number[]) =>
      [...decideCapabilities({ activePerson, seesInternalRock, memberOf: new Set(memberOf) }, grants)];
    expect(decide(false, true, [12, 14])).toEqual([]);
    expect(decide(true, false, [])).toEqual(['read-signed-in']);
    expect(decide(true, true, [])).toEqual(['read-signed-in', 'ask', 'request']);
    expect(decide(true, false, [12])).toEqual(['read-signed-in', 'read-leaders', 'contribute']);
    expect(audiencesFrom(new Set(['read-leaders']))).toEqual(['signed-in', 'leaders']);
    expect(audiencesFrom(new Set(['ask', 'operate']))).toEqual([]);
  });

  it('matches grant principals by kind and Guid without granting policy capabilities', () => {
    const guid = '11111111-1111-4111-8111-111111111111';
    const grants = [
      { capability: 'read-leaders', principalKind: 'GroupRole', principalGuid: guid },
      { capability: 'operate', principalKind: 'SecurityRole', principalGuid: guid },
      { capability: 'ask', principalKind: 'GroupRole', principalGuid: guid },
    ] as const;
    expect([...capabilitiesFrom(new Set(), grants, new Set([`GroupRole:${guid}`]))]).toEqual(['read-leaders']);
    expect([...capabilitiesFrom(new Set(), grants, new Set([`SecurityRole:${guid}`]))]).toEqual(['operate']);
  });

  it('lets an active person with no security group and no internal Rock read signed-in knowledge, and nothing more', async () => {
    const s = setup();
    s.rock.members.set(PERSON, new Set());
    s.internal.internal.clear();
    const { cookie } = await signIn(s);
    const context = await s.identity.authenticator.person(asPerson(cookie));
    expect([...context?.capabilities ?? []]).toEqual(['read-signed-in']);
    expect(context?.audiences).toEqual(['signed-in']);
    const me = await s.handler(asPerson(cookie));
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ person: { role: 'Signed in' }, capabilities: ['read-signed-in'], audiences: ['signed-in'] });
  });

  it('denies the staff tier without a staff role, and the internal tier without a leader role', async () => {
    const s = setup();
    s.rock.members.set(PERSON, new Set([LEADER_GROUP]));
    const { cookie } = await signIn(s);
    expect((await s.identity.authenticator.person(asPerson(cookie)))?.audiences).toEqual(['signed-in', 'leaders']);
    const other = setup();
    other.rock.members.set(PERSON, new Set([500]));
    const second = await signIn(other);
    expect((await other.identity.authenticator.person(asPerson(second.cookie)))?.audiences).toEqual(['signed-in']);
  });

  it('takes ask and request from Ask Rock’s internal-Rock rule, never from a group', async () => {
    const s = setup();
    s.internal.internal.clear();
    const { cookie } = await signIn(s);
    expect(await capabilitiesOf(s, cookie)).toEqual(['read-signed-in', 'read-staff']);
    const inside = setup();
    inside.rock.members.set(PERSON, new Set());
    const second = await signIn(inside);
    expect(await capabilitiesOf(inside, second.cookie)).toEqual(['read-signed-in', 'ask', 'request']);
  });

  it('never implies contribute, endorse, decide-escalation or operate, and never applies another environment’s rows', async () => {
    const s = setup();
    const { cookie } = await signIn(s);
    const held = await capabilitiesOf(s, cookie);
    for (const explicit of ['contribute', 'endorse', 'decide-escalation', 'operate']) expect(held).not.toContain(explicit);
    s.rock.members.set(PERSON, new Set([STAFF_GROUP, CONTRIBUTE_GROUP]));
    s.identity.forget(PERSON);
    expect(await capabilitiesOf(s, cookie)).toContain('contribute');
  });

  it('gives a person Rock no longer holds as active nothing, and asks Rock nothing else about them', async () => {
    const s = setup();
    s.standing.active.clear();
    const { cookie } = await signIn(s);
    expect(await s.identity.authenticator.person(asPerson(cookie))).toBeNull();
    const me = await s.handler(asPerson(cookie));
    expect(me.status).toBe(403);
    expect(await me.json()).toEqual({ error: 'no_access' });
    expect(s.rock.calls).toBe(0);
    expect(s.internal.calls).toBe(0);
    expect(s.grants.reads).toHaveLength(0);
  });

  it('denies everyone when no person-standing source is configured', async () => {
    const s = setup();
    const { personStanding, ...rest } = s.deps;
    expect(personStanding).toBeDefined();
    const missing = createIdentity(rest);
    const { cookie } = await signIn(s);
    expect(await s.identity.authenticator.person(asPerson(cookie))).not.toBeNull();
    expect(await missing.authenticator.person(asPerson(cookie))).toBeNull();
  });

  it('asks Rock only about the groups this environment’s grants name', async () => {
    const s = setup();
    const { cookie } = await signIn(s);
    await s.identity.authenticator.person(asPerson(cookie));
    expect(s.rock.asked[0]).toEqual([STAFF_GROUP, LEADER_GROUP, CONTRIBUTE_GROUP]);
    expect(s.grants.reads[0]).toEqual({ role: 'app', id: 'person:preview:9001' });
  });

  it('with no grant rows in the environment, opens only the policy capabilities and does not ask about groups', async () => {
    const s = setup();
    s.grants.rows = s.grants.rows.filter((row) => row.environment === 'production');
    const { cookie } = await signIn(s);
    expect(await capabilitiesOf(s, cookie)).toEqual(['read-signed-in', 'ask', 'request']);
    expect(s.rock.calls).toBe(0);
  });

  it('reuses a decision for at most 60 seconds, then honours a revoked membership', async () => {
    const s = setup({ decisionTtlMs: 10 * 60_000 });
    const { cookie } = await signIn(s);
    expect(await capabilitiesOf(s, cookie)).toContain('read-staff');
    s.rock.members.set(PERSON, new Set());
    clock.now += 59_000;
    expect(await capabilitiesOf(s, cookie)).toContain('read-staff');
    expect(s.rock.calls).toBe(1);
    clock.now += 1_000;
    expect(await capabilitiesOf(s, cookie)).not.toContain('read-staff');
    expect(s.rock.calls).toBe(2);
  });

  it('stops a person Rock has made inactive within 60 seconds', async () => {
    const s = setup();
    const { cookie } = await signIn(s);
    expect(await s.identity.authenticator.person(asPerson(cookie))).not.toBeNull();
    s.standing.active.clear();
    clock.now += 60_000;
    expect(await s.identity.authenticator.person(asPerson(cookie))).toBeNull();
  });

  it('honours a revoked grant row the same way', async () => {
    const s = setup();
    s.rock.members.set(PERSON, new Set([CONTRIBUTE_GROUP]));
    const { cookie } = await signIn(s);
    expect(await capabilitiesOf(s, cookie)).toContain('contribute');
    s.grants.rows = s.grants.rows.filter((row) => row.rockGroupId !== CONTRIBUTE_GROUP);
    clock.now += 60_000;
    expect(await capabilitiesOf(s, cookie)).not.toContain('contribute');
  });

  it('decides fresh after sign-out drops the cached decision', async () => {
    const s = setup();
    const first = await signIn(s);
    await s.identity.authenticator.person(asPerson(first.cookie));
    await s.handler(new Request(`${ORIGIN}/auth/sign-out`, { method: 'POST', headers: { cookie: first.cookie, origin: ORIGIN } }));
    s.rock.members.set(PERSON, new Set());
    const second = await signIn(s);
    expect(await capabilitiesOf(s, second.cookie)).not.toContain('read-staff');
  });

  it('logs why a decision was unavailable, and only what a Rock reader error says', async () => {
    const logs: string[] = [];
    const standing = new FakeStanding();
    const s = setup({ personStanding: standing, log: (message) => logs.push(message) });
    const { cookie } = await signIn(s);
    standing.isActivePerson = () => Promise.reject(new RockAccessError('Rock Campuses answered HTTP 401.'));
    expect((await s.handler(asPerson(cookie))).status).toBe(503);
    standing.isActivePerson = () => Promise.reject(new TypeError('person 9001 secret'));
    expect((await s.handler(asPerson(cookie))).status).toBe(503);
    expect(logs).toEqual(['Access decision unavailable: Rock Campuses answered HTTP 401.', 'Access decision unavailable: TypeError']);
  });

  it('denies during any Rock outage (standing, internal Rock, memberships), a database outage, and a session store outage', async () => {
    const s = setup();
    const { cookie } = await signIn(s);
    for (const source of [s.rock, s.standing, s.internal, s.grants]) {
      source.failing = true;
      // Not known is not signed out: routes answer 503 and the client keeps the person signed in.
      await expect(s.identity.authenticator.person(asPerson(cookie))).rejects.toBeInstanceOf(IdentityUnavailableError);
      expect((await s.handler(asPerson(cookie))).status).toBe(503);
      source.failing = false;
    }
    expect(await s.identity.authenticator.person(asPerson(cookie))).not.toBeNull();

    const broken = setup({
      sessions: Object.assign(new InMemoryStateStore(), { get: () => Promise.reject(new Error('store down')) }),
    });
    expect(await broken.identity.authenticator.person(asPerson(cookie))).toBeNull();
  });

  it('answers /v1/me with 503, not "signed out", while the session store cannot be read, and still signs out', async () => {
    const s = setup();
    const { cookie } = await signIn(s);
    const get = s.store.get.bind(s.store);
    s.store.get = () => Promise.reject(new StateStoreUnavailableError('synthetic outage'));
    await expect(s.identity.authenticator.person(asPerson(cookie))).rejects.toBeInstanceOf(IdentityUnavailableError);
    const during = await s.handler(asPerson(cookie));
    expect(during.status).toBe(503);
    expect(await during.json()).toEqual({ error: 'unavailable' });
    const out = await s.handler(new Request(`${ORIGIN}/auth/sign-out`, { method: 'POST', headers: { cookie, origin: ORIGIN } }));
    expect(out.headers.getSetCookie().some((c) => c.startsWith(`${IDK_SESSION_COOKIE}=;`))).toBe(true);
    s.store.get = get;
  });

  it('logs the kind of failure when a sign-in cannot be saved or read, and no value', async () => {
    const logs: string[] = [];
    const s = setup({ log: (message) => logs.push(message) });
    // The kind of failure the Postgres store throws: its own error over the driver's, which has a code.
    const outage = () => new StateStoreUnavailableError('synthetic store at secret-host:5432 for token abc123',
      { cause: Object.assign(new Error('password secret-value refused for synthetic-person@example.test'), { code: '08006' }) });
    const set = s.store.set.bind(s.store);
    s.store.set = () => Promise.reject(outage());
    const start = await s.handler(new Request(`${ORIGIN}/auth/sign-in?return=%2Fknowledge`));
    // What the person sees has not changed.
    expect(start.status).toBe(503);
    expect(await start.json()).toEqual({ error: 'unavailable' });
    expect(logs).toEqual(['Sign-in start: the pending sign-in could not be saved (StateStoreUnavailableError, caused by Error 08006).']);
    s.store.set = set;

    // The callback: reading the pending sign-in, then saving the session.
    const begun = await s.handler(new Request(`${ORIGIN}/auth/sign-in?return=%2Fknowledge`));
    const state = new URL(begun.headers.get('location') ?? '').searchParams.get('state') ?? '';
    const signInCookie = begun.headers.getSetCookie()[0]?.split(';')[0] ?? '';
    const callback = () => s.handler(new Request(`${ORIGIN}/auth/callback?code=synthetic-code&state=${state}`, { headers: { cookie: signInCookie } }));
    const get = s.store.get.bind(s.store);
    s.store.get = () => Promise.reject(new TypeError('fetch failed for secret-host'));
    expect((await callback()).status).toBe(302);
    s.store.get = get;
    s.store.set = () => Promise.reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    expect((await callback()).status).toBe(503);
    s.store.set = set;
    expect(logs.slice(1)).toEqual([
      'Sign-in finish: the pending sign-in could not be read (TypeError).',
      'Sign-in finish: the session could not be saved (Error ETIMEDOUT).',
    ]);
    for (const line of logs) expect(line).not.toMatch(/secret|abc123|example\.test|5432|password|timeout|fetch failed|synthetic-code/);
  });

  it('names a failure by class and code only, and nothing that is not an error', async () => {
    const { failureKind } = await import('../src/service/idk/identity/sessions.js');
    expect(failureKind(new RangeError('value 42'))).toBe('RangeError');
    expect(failureKind(Object.assign(new Error('x'), { code: 'lowercase-or-value 1' }))).toBe('Error');
    expect(failureKind(Object.assign(new Error('x'), { name: 'Error: with a value' }))).toBe('Error');
    expect(failureKind('a string with a token')).toBe('not an error');
    expect(failureKind(undefined)).toBe('not an error');
    const deep = new Error('a', { cause: new Error('b', { cause: new Error('c', { cause: new SyntaxError('d') }) }) });
    expect(failureKind(deep)).toBe('Error, caused by Error, caused by Error');
  });

  it('never stretches an old allow across an outage once it is older than the cache', async () => {
    const s = setup();
    const { cookie } = await signIn(s);
    expect(await s.identity.authenticator.person(asPerson(cookie))).not.toBeNull();
    clock.now += 61_000;
    s.standing.failing = true;
    await expect(s.identity.authenticator.person(asPerson(cookie))).rejects.toBeInstanceOf(IdentityUnavailableError);
    s.standing.failing = false;
    expect(await s.identity.authenticator.person(asPerson(cookie))).not.toBeNull();
  });

  it('answers people.audiencesOf for later jobs the same way, and not across environments', async () => {
    const s = setup();
    expect(await s.identity.people.audiencesOf('person:preview:9001')).toEqual(['signed-in', 'leaders', 'staff']);
    expect(await s.identity.people.audiencesOf('person:production:9001')).toBeNull();
    s.standing.active.clear();
    s.identity.forget(PERSON);
    expect(await s.identity.people.audiencesOf('person:preview:9001')).toBeNull();
  });
});

describe('environments', () => {
  it('binds person ids to their environment', () => {
    expect(personIdFor('preview', '9001')).toBe('person:preview:9001');
    expect(rockPersonIdOf('person:preview:9001', 'production')).toBeNull();
    expect(rockPersonIdOf('person:production:9001', 'production')).toBe('9001');
    expect(() => personIdFor('preview', '1 or 1 eq 1')).toThrow();
  });

  it('never accepts a preview session in production, even from a shared store', async () => {
    const preview = setup();
    const { cookie } = await signIn(preview);
    const production = createIdentity({
      ...preview.deps, environment: 'production', serviceOrigin: PROD_ORIGIN, embedOrigins: [],
    });
    const atProduction = new Request(`${PROD_ORIGIN}/v1/me`, { headers: { cookie } });
    expect(await production.authenticator.person(atProduction)).toBeNull();
  });

  it('never accepts a production session record in preview', async () => {
    const s = setup();
    const { cookie } = await signIn(s);
    const id = cookie.split('=')[1] ?? '';
    const { createHash } = await import('node:crypto');
    const key = `idk:session:preview:${createHash('sha256').update(id).digest('base64url')}`;
    const record = JSON.parse((await s.store.get(key)) ?? '{}') as Record<string, unknown>;
    await s.store.set(key, JSON.stringify({ ...record, environment: 'production' }), { ttlSeconds: 3600 });
    expect(await s.identity.authenticator.person(asPerson(cookie))).toBeNull();
  });

  it('refuses an insecure or malformed service origin, and allows http only for a local preview', () => {
    const base = setup().deps;
    expect(() => createIdentity({ ...base, serviceOrigin: 'http://idk.example.test' })).toThrow(/https/);
    expect(() => createIdentity({ ...base, serviceOrigin: `${ORIGIN}/app` })).toThrow(/origin only/);
    expect(() => createIdentity({ ...base, serviceOrigin: 'http://localhost:5173' })).not.toThrow();
    expect(() => createIdentity({ ...base, environment: 'production', serviceOrigin: 'http://localhost:5173' })).toThrow(/https/);
    expect(() => createIdentity({ ...base, embedOrigins: ['http://rock.example.test'] })).toThrow(/https/);
  });
});

describe('Bananabot’s credential', () => {
  it('accepts a short-lived Ed25519 credential and carries its known scopes', async () => {
    const s = setup();
    const context = await s.identity.authenticator.worker(asWorker(await workerToken({ scope: 'knowledge:publish gaps:read root' })));
    expect(context?.principal).toEqual({ kind: 'worker', id: 'bananabot' });
    expect([...(context?.scopes ?? [])]).toEqual(['knowledge:publish', 'gaps:read']);
    expect(s.grants.reads.at(-1)).toEqual({ role: 'worker', id: 'bananabot' });
  });

  it('is never accepted on the person path', async () => {
    const s = setup();
    const request = asPerson(null, '/v1/me', { authorization: `Bearer ${await workerToken()}` });
    expect(await s.identity.authenticator.person(request)).toBeNull();
    expect((await s.handler(request)).status).toBe(401);
  });

  it('does not accept a person session, or a person’s Auth0 token, on the worker path', async () => {
    const s = setup();
    const { cookie } = await signIn(s);
    expect(await s.identity.authenticator.worker(asPerson(cookie, '/v1/steward/work'))).toBeNull();
    const id = cookie.split('=')[1] ?? '';
    expect(await s.identity.authenticator.worker(asWorker(id))).toBeNull();
    const auth0 = await new SignJWT({ scope: 'knowledge:publish' })
      .setProtectedHeader({ alg: 'RS256', kid: 'w1' }).setIssuer(WORKER_ISS).setAudience(WORKER_AUD)
      .setSubject('bananabot').setJti('j').setIssuedAt(T0 / 1000).setExpirationTime(T0 / 1000 + 60)
      .sign(rsaKeys.privateKey);
    expect(await s.identity.authenticator.worker(asWorker(auth0))).toBeNull();
  });

  it.each([
    ['another issuer', { iss: 'https://tenant.example.test/' }, {}],
    ['another audience', { aud: 'idk-production:steward' }, {}],
    ['another subject', { sub: 'someone' }, {}],
    ['no known scope', { scope: 'admin' }, {}],
    ['no jti', { jti: undefined }, {}],
    ['a plain JWT type', {}, { typ: 'JWT' }],
    ['an unknown key id', {}, { kid: 'w9' }],
  ])('refuses a credential with %s', async (_name, claims, header) => {
    const s = setup();
    const token = await workerToken(claims, header);
    expect(await s.identity.authenticator.worker(asWorker(token))).toBeNull();
  });

  it('refuses a credential signed by another key, expired, or issued for too long', async () => {
    const s = setup();
    expect(await s.identity.authenticator.worker(asWorker(await workerToken({}, {}, otherKeys.privateKey)))).toBeNull();
    const long = await workerToken({ exp: Math.floor(T0 / 1000) + 3600 });
    expect(await s.identity.authenticator.worker(asWorker(long))).toBeNull();
    const token = await workerToken();
    clock.now += 10 * 60_000;
    expect(await s.identity.authenticator.worker(asWorker(token))).toBeNull();
  });

  it('stops entirely while the steward kill switch is engaged, or cannot be read', async () => {
    const s = setup();
    const token = await workerToken();
    s.grants.switches.set('steward', true);
    expect(await s.identity.authenticator.worker(asWorker(token))).toBeNull();
    s.grants.switches.set('steward', false);
    expect(await s.identity.authenticator.worker(asWorker(token))).not.toBeNull();
    s.grants.failing = true;
    expect(await s.identity.authenticator.worker(asWorker(token))).toBeNull();
  });

  it('refuses a private key in configuration', async () => {
    const pair = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
    const privateJwk = { ...(await exportJWK(pair.privateKey)), kid: 'p1' };
    expect(() => createWorkerTokenVerifier({
      issuer: WORKER_ISS, audience: WORKER_AUD, publicKeys: [privateJwk], subjects: ['bananabot'], now: () => T0,
    })).toThrow(/no private part/);
  });
});

describe('opening idk inside Rock', () => {
  it('lets only the configured Rock origins frame idk', async () => {
    const s = setup();
    const me = await s.handler(asPerson(null));
    expect(me.headers.get('content-security-policy')).toBe(`frame-ancestors ${ROCK}`);
    expect(me.headers.get('x-content-type-options')).toBe('nosniff');
    const none = setup({ embedOrigins: [] });
    expect((await none.handler(asPerson(null))).headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
  });

  it('sends no CORS grant to Rock, or anyone, and refuses a cross-origin preflight', async () => {
    const s = setup();
    const { cookie } = await signIn(s);
    const read = await s.handler(asPerson(cookie, '/v1/me', { origin: ROCK }));
    expect(read.headers.get('access-control-allow-origin')).toBeNull();
    const preflight = await s.handler(new Request(`${ORIGIN}/auth/sign-out`, {
      method: 'OPTIONS', headers: { origin: ROCK, 'access-control-request-method': 'POST' },
    }));
    expect(preflight.status).toBeGreaterThanOrEqual(400);
    expect(preflight.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('keeps every cookie on the sign-in redirect when adding the policy headers', async () => {
    const s = setup();
    const { callback } = await signIn(s);
    expect(callback.headers.getSetCookie()).toHaveLength(2);
    expect(callback.headers.get('content-security-policy')).toBe(`frame-ancestors ${ROCK}`);
  });
});
