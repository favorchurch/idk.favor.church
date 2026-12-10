import { generateKeyPair, SignJWT, type CryptoKey } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createIdkSignIn, createIdkSignInFromEnv, ROCK_CLAIMS } from '../src/adapters/auth0/index.js';
import { PostgresCapabilityGrants } from '../src/adapters/postgres/identity-grants.js';
import { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import {
  createIdkRockReaders, createRockGroupMemberships, createRockPersonStanding, MAX_CANDIDATE_GROUPS,
  ROCK_ACTIVE_RECORD_STATUS_GUID,
} from '../src/adapters/rock/index.js';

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

  it('asks in batches of 20 ids, because Rock refuses an OData filter over 100 nodes', async () => {
    const ids = Array.from({ length: 45 }, (_, i) => i + 1);
    const urls: URL[] = [];
    const reader = createRockGroupMemberships({
      apiUrl: ROCK_API, apiKey: KEY,
      transport: async (url) => {
        const parsed = new URL(url);
        urls.push(parsed);
        const asked = [...(parsed.searchParams.get('$filter') ?? '').matchAll(/(?:GroupId|Id) eq (\d+)/g)].map((m) => Number(m[1]));
        const rows = parsed.pathname.endsWith('GroupMembers')
          ? asked.map((id) => ({ GroupId: id, GroupMemberStatus: 1 }))
          : asked.map((id) => ({ Id: id, IsActive: true, IsSecurityRole: true }));
        return new Response(JSON.stringify(rows));
      },
    });
    expect([...await reader.activeSecurityRoles('9001', new Set(ids))].sort((a, b) => a - b)).toEqual(ids);
    expect(urls).toHaveLength(6);
    for (const url of urls) {
      expect([...(url.searchParams.get('$filter') ?? '').matchAll(/ eq \d+/g)].length).toBeLessThanOrEqual(21);
    }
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

describe('Ask Rock’s internal-Rock rule against a chain of many groups', () => {
  it('reads the chain’s groups in batches of 20, so a 31-group chain (rock-preview) is not refused', async () => {
    const chainGroups = Array.from({ length: 31 }, (_, i) => 100 + i);
    const groupFilters: string[] = [];
    const access = createIdkRockReaders({
      apiUrl: ROCK_API, apiKey: KEY,
      transport: async (url) => {
        const parsed = new URL(url);
        const path = parsed.pathname.split('/').at(-1);
        const filter = parsed.searchParams.get('$filter') ?? '';
        if (path === 'EntityTypes') return new Response(JSON.stringify([{ Id: 1, Name: 'Rock.Model.Page' }, { Id: 2, Name: 'Rock.Model.Site' }]));
        if (path === 'Auths') {
          return new Response(JSON.stringify(filter.includes('EntityTypeId eq 1')
            ? chainGroups.map((id) => ({ Order: 0, AllowOrDeny: 'A', SpecialRole: 0, GroupId: id }))
            : [{ Order: 0, AllowOrDeny: 'D', SpecialRole: 1, GroupId: null }]));
        }
        if (path === 'Groups') {
          groupFilters.push(filter);
          // A filter over 24 ids is what Rock refuses with HTTP 400.
          const asked = [...filter.matchAll(/Id eq (\d+)/g)].map((m) => Number(m[1]));
          if (asked.length > 24) return new Response('{"Message":"node count limit"}', { status: 400 });
          return new Response(JSON.stringify(asked.map((id) => ({ Id: id, IsActive: true, IsSecurityRole: true }))));
        }
        return new Response(JSON.stringify([{ GroupId: 130, GroupMemberStatus: 1 }]));
      },
    }).internalAccess;
    expect(await access.canSeeInternalRock('9001')).toBe(true);
    expect(groupFilters).toHaveLength(2);
  });
});

describe('reading a Rock person’s standing', () => {
  function rock(answer: unknown, status = 200) {
    const urls: URL[] = [];
    const reader = createRockPersonStanding({
      apiUrl: ROCK_API, apiKey: KEY,
      transport: async (url, init) => {
        urls.push(new URL(url));
        expect(new Headers(init.headers).get('Authorization-Token')).toBe(KEY);
        expect(init.method).toBe('GET');
        return new Response(JSON.stringify(answer), { status });
      },
    });
    return { reader, urls };
  }

  it('asks for one person, active and living, by the Active status Guid, and only their id', async () => {
    const { reader, urls } = rock([{ Id: 9001 }]);
    expect(await reader.isActivePerson('9001')).toBe(true);
    expect(urls[0]?.pathname).toBe('/api/People');
    expect(urls[0]?.searchParams.get('$filter')).toBe(
      `Id eq 9001 and IsDeceased eq false and RecordStatusValue/Guid eq guid'${ROCK_ACTIVE_RECORD_STATUS_GUID}'`);
    expect(urls[0]?.searchParams.get('$select')).toBe('Id');
  });

  it('is false for a person Rock does not return (inactive, pending, deceased, merged away), or another id', async () => {
    expect(await rock([]).reader.isActivePerson('9001')).toBe(false);
    expect(await rock([{ Id: 9002 }]).reader.isActivePerson('9001')).toBe(false);
  });

  it('fails closed on an error, an odd answer or an injected id, and never echoes the key', async () => {
    const down = await rock([], 401).reader.isActivePerson('9001').catch((e: unknown) => e);
    expect(down).toBeInstanceOf(Error);
    expect(String((down as Error).message)).not.toContain(KEY);
    await expect(rock({ Id: 9001 }).reader.isActivePerson('9001')).rejects.toThrow(/unexpected/);
    await expect(rock([{ Id: 9001 }, { Id: 9001 }]).reader.isActivePerson('9001')).rejects.toThrow(/more than one/);
    const { reader, urls } = rock([{ Id: 1 }]);
    await expect(reader.isActivePerson('1 or 1 eq 1')).rejects.toThrow();
    expect(urls).toHaveLength(0);
    expect(() => createRockPersonStanding({ apiUrl: 'http://rock.example.test/api', apiKey: KEY, transport: fetch }))
      .toThrow(/https/);
  });

  it('builds idk’s three Rock readers from one key, and refuses an empty key', async () => {
    const paths: string[] = [];
    const readers = createIdkRockReaders({
      apiUrl: ROCK_API, apiKey: KEY,
      transport: async (url, init) => {
        paths.push(new URL(url).pathname);
        expect(new Headers(init.headers).get('Authorization-Token')).toBe(KEY);
        return new Response('[]');
      },
    });
    expect(await readers.personStanding.isActivePerson('9001')).toBe(false);
    expect(await readers.internalAccess.canSeeInternalRock('9001').catch(() => 'refused')).toBe('refused');
    expect([...await readers.memberships.activeSecurityRoles('9001', new Set([11]))]).toEqual([]);
    expect(paths).toEqual(['/api/People', '/api/EntityTypes', '/api/GroupMembers']);
    expect(() => createIdkRockReaders({ apiUrl: ROCK_API, apiKey: ' ', transport: fetch })).toThrow(/empty/);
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
      ('contribute', 11, 'preview', 'synthetic', 'synthetic-admin', now()),
      ('operate', 11, 'production', 'synthetic', 'synthetic-admin', now())`);
    await db.admin(`INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at)
      VALUES ('steward', true, 'synthetic drill', 'synthetic-admin', now())`);
  });
  afterAll(async () => db.close());

  it('reads this environment’s rows only, as the person', async () => {
    const grants = new PostgresCapabilityGrants(db);
    expect((await grants.forEnvironment('preview', app)).filter((g) => g.rockGroupId === 11)).toEqual([
      { capability: 'contribute', rockGroupId: 11 }, { capability: 'read-staff', rockGroupId: 11 },
    ]);
    expect(await grants.forEnvironment('production', app)).toEqual([{ capability: 'operate', rockGroupId: 11 }]);
  });

  it('carries 0011’s proposed preview tiers only: staff and internal, nothing explicit, nothing in production', async () => {
    const proposed = (await new PostgresCapabilityGrants(db).forEnvironment('preview', app)).filter((g) => g.rockGroupId !== 11);
    const of = (capability: string) => proposed.filter((g) => g.capability === capability).map((g) => g.rockGroupId).sort((a, b) => a - b);
    expect(of('read-staff')).toEqual([46, 32894, 32895, 32899, 32900, 32903, 33131, 103370, 171691]);
    expect(of('read-leaders')).toEqual([24379, 33130, 33132, 34441, 34442, 57919, 57920, 57921, 103375]);
    expect(proposed).toHaveLength(18);
  });

  it('refuses a grant row for a capability decided by policy (read-signed-in, ask, request)', async () => {
    for (const capability of ['read-signed-in', 'ask', 'request']) {
      await expect(db.admin(`INSERT INTO idk.capability_grants (capability, rock_group_id, environment, added_by, added_at)
        VALUES ('${capability}', 77, 'preview', 'synthetic-admin', now())`)).rejects.toThrow(/capability_grants_grantable/);
    }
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
    // Bananabot's role may move only the operator's own switch, and only as a person (0019): for
    // its own subject, and for any other switch, a row policy leaves nothing to change.
    for (const statement of [
      `UPDATE idk.kill_switches SET engaged = false WHERE name = 'steward'`,
      `DELETE FROM idk.kill_switches WHERE name = 'steward'`,
      `UPDATE idk.kill_switches SET engaged = false WHERE name = 'model-calls'`,
    ]) {
      const result = await db.transaction({ role: 'worker', actorId: worker.id, audiences: [] }, (tx) => tx.query(statement));
      expect(result.rowCount).toBe(0);
    }
    await expect(db.transaction({ role: 'worker', actorId: worker.id, audiences: [] }, (tx) => tx.query(
      `INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at) VALUES ('model-calls', false, '', $1, now())`, [worker.id]))).rejects.toThrow();
    expect(await db.admin(`SELECT engaged FROM idk.kill_switches WHERE name = 'steward'`)).toEqual([{ engaged: true }]);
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
