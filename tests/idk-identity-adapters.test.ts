import { generateKeyPair, SignJWT, type CryptoKey } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createIdkSignIn, createIdkSignInFromEnv, ROCK_CLAIMS } from '../src/adapters/auth0/index.js';
import { PostgresCapabilityGrants } from '../src/adapters/postgres/identity-grants.js';
import { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import { createRockGroupMemberships, MAX_CANDIDATE_GROUPS } from '../src/adapters/rock/index.js';

// Invented Rock host, key, groups and people; a generated Auth0 signing key.
const ROCK_API = 'https://rock.example.test/api';
const KEY = 'synthetic-preview-only';

describe('reading Rock Security memberships', () => {
  function rock(answers: Record<string, unknown>, status = 200) {
    const urls: URL[] = [];
    const headers: Headers[] = [];
    const reader = createRockGroupMemberships({
      apiUrl: ROCK_API,
      apiKey: KEY,
      transport: async (url, init) => {
        const parsed = new URL(url);
        urls.push(parsed);
        headers.push(new Headers(init.headers));
        const path = parsed.pathname.split('/').at(-1) ?? '';
        return new Response(JSON.stringify(answers[path] ?? []), { status });
      },
    });
    return { reader, urls, headers };
  }

  it('keeps only active, unarchived memberships of active, unarchived security roles that were asked about', async () => {
    const { reader, urls, headers } = rock({
      GroupMembers: [
        { GroupId: 11, GroupMemberStatus: 1, IsArchived: false },
        { GroupId: 12, GroupMemberStatus: 0 },
        { GroupId: 13, GroupMemberStatus: 'Active', IsArchived: true },
        { GroupId: 14, GroupMemberStatus: 'Active' },
        { GroupId: 15, GroupMemberStatus: 1 },
        { GroupId: 16, GroupMemberStatus: 1 },
        { GroupId: 77, GroupMemberStatus: 1 },
      ],
      Groups: [
        { Id: 11, IsActive: true, IsSecurityRole: true },
        { Id: 14, IsActive: true, IsSecurityRole: false },
        { Id: 15, IsActive: false, IsSecurityRole: true },
        { Id: 16, IsActive: true, IsSecurityRole: true, IsArchived: true },
        { Id: 77, IsActive: true, IsSecurityRole: true },
      ],
    });
    const result = await reader.activeSecurityRoles('9001', new Set([11, 12, 13, 14, 15, 16]));
    expect([...result]).toEqual([11]);
    expect(urls[0]?.searchParams.get('$filter')).toBe(
      'PersonId eq 9001 and (GroupId eq 11 or GroupId eq 12 or GroupId eq 13 or GroupId eq 14 or GroupId eq 15 or GroupId eq 16)');
    expect(urls[1]?.searchParams.get('$filter')).toBe('Id eq 11 or Id eq 14 or Id eq 15 or Id eq 16');
    expect(headers[0]?.get('Authorization-Token')).toBe(KEY);
  });

  it('asks Rock nothing when there is nothing to ask about', async () => {
    const { reader, urls } = rock({});
    expect([...await reader.activeSecurityRoles('9001', new Set())]).toEqual([]);
    expect(urls).toHaveLength(0);
  });

  it('fails closed, and never puts the key in the error', async () => {
    const down = rock({}, 503).reader;
    const error = await down.activeSecurityRoles('9001', new Set([11])).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(String((error as Error).message)).not.toContain(KEY);
    const garbled = rock({ GroupMembers: { not: 'a list' } }).reader;
    await expect(garbled.activeSecurityRoles('9001', new Set([11]))).rejects.toThrow(/unexpected/);
    const unreachable = createRockGroupMemberships({
      apiUrl: ROCK_API, apiKey: KEY, transport: () => Promise.reject(new Error(`boom ${KEY}`)),
    });
    const why = await unreachable.activeSecurityRoles('9001', new Set([11])).catch((e: unknown) => e);
    expect(String((why as Error).message)).not.toContain(KEY);
  });

  it('refuses anything that is not a Rock id, and an unbounded question', async () => {
    const { reader, urls } = rock({});
    await expect(reader.activeSecurityRoles('1 or 1 eq 1', new Set([11]))).rejects.toThrow();
    await expect(reader.activeSecurityRoles('9001', new Set([-1]))).rejects.toThrow();
    const many = new Set(Array.from({ length: MAX_CANDIDATE_GROUPS + 1 }, (_, i) => i + 1));
    await expect(reader.activeSecurityRoles('9001', many)).rejects.toThrow(/Too many/);
    expect(urls).toHaveLength(0);
    expect(() => createRockGroupMemberships({ apiUrl: 'http://rock.example.test/api', apiKey: KEY, transport: fetch }))
      .toThrow(/https/);
  });
});

describe('the grant table and kill switches in Postgres', () => {
  let db: PgliteDatabase;
  const app = { role: 'app', id: 'person:preview:9001' } as const;
  const worker = { role: 'worker', id: 'bananabot' } as const;

  beforeAll(async () => {
    db = await PgliteDatabase.create();
    await db.admin(`INSERT INTO idk.capability_grants (capability, rock_group_id, environment, note, added_by, added_at) VALUES
      ('read-staff', 11, 'preview', 'synthetic', 'synthetic-admin', now()),
      ('ask', 11, 'preview', 'synthetic', 'synthetic-admin', now()),
      ('operate', 11, 'production', 'synthetic', 'synthetic-admin', now())`);
    await db.admin(`INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at)
      VALUES ('steward', true, 'synthetic drill', 'synthetic-admin', now())`);
  });
  afterAll(async () => db.close());

  it('reads this environment’s rows only, as the person', async () => {
    const grants = new PostgresCapabilityGrants(db);
    expect(await grants.forEnvironment('preview', app)).toEqual([
      { capability: 'ask', rockGroupId: 11 }, { capability: 'read-staff', rockGroupId: 11 },
    ]);
    expect(await grants.forEnvironment('production', app)).toEqual([{ capability: 'operate', rockGroupId: 11 }]);
  });

  it('reads a kill switch as Bananabot, and an absent one as not engaged', async () => {
    const grants = new PostgresCapabilityGrants(db);
    expect(await grants.killSwitchEngaged('steward', worker)).toBe(true);
    expect(await grants.killSwitchEngaged('publishing', worker)).toBe(false);
  });

  it('never lets the runtime grant itself a capability or lift a kill switch', async () => {
    await expect(db.transaction({ role: 'app', actorId: app.id, audiences: [] }, (tx) => tx.query(
      `INSERT INTO idk.capability_grants (capability, rock_group_id, environment, added_by, added_at)
       VALUES ('operate', 11, 'preview', 'me', now())`))).rejects.toThrow(/permission denied/);
    await expect(db.transaction({ role: 'worker', actorId: worker.id, audiences: [] }, (tx) => tx.query(
      `UPDATE idk.kill_switches SET engaged = false WHERE name = 'steward'`))).rejects.toThrow(/permission denied/);
  });
});

describe('Auth0 sign-in bound to an idk environment', () => {
  const DOMAIN = 'tenant.example.test';
  const AUDIENCE = 'https://api.example.test';
  const NOW = Date.parse('2026-12-10T08:00:00Z');
  let keys: { publicKey: CryptoKey; privateKey: CryptoKey };
  beforeAll(async () => {
    keys = await generateKeyPair('RS256');
  });

  const token = (source: string) => new SignJWT({
    [ROCK_CLAIMS.personId]: 9001, [ROCK_CLAIMS.personFound]: true,
    [ROCK_CLAIMS.accountStatus]: 'active', [ROCK_CLAIMS.source]: source,
  }).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(`https://${DOMAIN}/`).setAudience(AUDIENCE)
    .setSubject('auth0|synthetic-0001').setIssuedAt(NOW / 1000).setExpirationTime(NOW / 1000 + 3600)
    .sign(keys.privateKey);

  const signIn = (environment: 'preview' | 'production', source: string) => createIdkSignIn({
    environment, domain: DOMAIN, audience: AUDIENCE, clientId: 'synthetic-client', clientSecret: 'synthetic-secret',
    signingKeys: () => Promise.resolve(keys.publicKey), now: () => new Date(NOW),
    transport: async () => new Response(JSON.stringify({ access_token: await token(source) })),
  });

  it('accepts a sign-in resolved against the same Rock, and refuses one resolved against the other', async () => {
    const exchange = { code: 'c', codeVerifier: 'v'.repeat(43), redirectUri: 'https://idk.example.test/auth/callback' };
    expect((await signIn('preview', 'preview').exchange(exchange)).ok).toBe(true);
    expect(await signIn('production', 'preview').exchange(exchange)).toEqual({ ok: false, reason: 'rock-instance-mismatch' });
    expect(await signIn('preview', 'production').exchange(exchange)).toEqual({ ok: false, reason: 'rock-instance-mismatch' });
  });

  it('reads its configuration by name and never echoes a value', () => {
    expect(createIdkSignInFromEnv({}, 'preview', fetch)).toBeUndefined();
    expect(() => createIdkSignInFromEnv({ AUTH0_DOMAIN: DOMAIN, AUTH0_CLIENT_SECRET: 'synthetic-secret-9' }, 'preview', fetch))
      .toThrow(/AUTH0_AUDIENCE, AUTH0_CLIENT_ID/);
    try {
      createIdkSignInFromEnv({ AUTH0_CLIENT_SECRET: 'synthetic-secret-9' }, 'preview', fetch);
    } catch (error) {
      expect(String(error)).not.toContain('synthetic-secret-9');
    }
  });
});
