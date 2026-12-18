import { describe, expect, it } from 'vitest';
import {
  createRockInternalAccess,
  createRockInternalAccessFromEnv,
  evaluateViewChain,
  RockAccessError,
  type RockViewRule,
} from '../src/adapters/rock/internal-access.js';

// Synthetic group and person IDs. The shape mirrors internal Rock as read on
// rock-preview: a homepage with allows and no deny, then a site that allows
// its own groups and denies everyone else.
const HOMEPAGE_GROUP = 501;
const SITE_GROUP = 502;
const INACTIVE_GROUP = 503;
const NOT_A_ROLE = 504;
const KEY = 'synthetic-preview-only';

const allow = (groupId: number): RockViewRule => ({ allow: true, specialRole: 0, groupId, personAliasId: null });
const denyAll: RockViewRule = { allow: false, specialRole: 1, groupId: null, personAliasId: null };

describe('evaluating Rock View rules', () => {
  const chain = [[allow(HOMEPAGE_GROUP)], [allow(SITE_GROUP), denyAll]];

  it('allows a member of a homepage group or a site group', () => {
    expect(evaluateViewChain(chain, new Set([HOMEPAGE_GROUP]))).toBe(true);
    expect(evaluateViewChain(chain, new Set([SITE_GROUP]))).toBe(true);
  });

  it('denies anyone the chain does not name', () => {
    expect(evaluateViewChain(chain, new Set())).toBe(false);
    expect(evaluateViewChain(chain, new Set([999]))).toBe(false);
  });

  it('lets the first matching rule decide, even a deny ahead of an allow', () => {
    const denyFirst: RockViewRule[][] = [[{ allow: false, specialRole: 0, groupId: HOMEPAGE_GROUP, personAliasId: null }, allow(HOMEPAGE_GROUP)]];
    expect(evaluateViewChain(denyFirst, new Set([HOMEPAGE_GROUP]))).toBe(false);
  });

  it('never lets an unauthenticated-only rule match a signed-in person', () => {
    expect(evaluateViewChain([[{ allow: true, specialRole: 3, groupId: null, personAliasId: null }]], new Set())).toBe(false);
  });

  it('honours a rule naming one person, ahead of their group allow', () => {
    const personalDeny: RockViewRule = { allow: false, specialRole: 0, groupId: null, personAliasId: 8801 };
    const withDeny = [[personalDeny, allow(HOMEPAGE_GROUP)]];
    expect(evaluateViewChain(withDeny, new Set([HOMEPAGE_GROUP]), new Set([8801]))).toBe(false);
    expect(evaluateViewChain(withDeny, new Set([HOMEPAGE_GROUP]), new Set([8802]))).toBe(true);
  });

  it('denies when there are no rules at all', () => {
    expect(evaluateViewChain([[], []], new Set([HOMEPAGE_GROUP]))).toBe(false);
  });
});

interface Fixture {
  members: Record<string, { GroupId: number; GroupMemberStatus: number | string; IsArchived?: boolean }[]>;
  failOn?: string;
  /** Adds a person-level Deny on the homepage for this alias, ahead of the group allows. */
  denyAlias?: number;
  aliases?: Record<string, number[]>;
}

function fakeRock(fixture: Fixture) {
  const calls: { path: string; filter: string; token: string | null }[] = [];
  const transport = (url: string, init: RequestInit) => {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/^\/api\//, '');
    const filter = parsed.searchParams.get('$filter') ?? '';
    calls.push({ path, filter, token: new Headers(init.headers).get('Authorization-Token') });
    if (fixture.failOn === path) return Promise.resolve(new Response('nope', { status: 500 }));
    const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    switch (path) {
      case 'EntityTypes':
        return json([
          { Id: 2, Name: 'Rock.Model.Page' },
          { Id: 3, Name: 'Rock.Model.Site' },
        ]);
      case 'Auths':
        return json(
          filter.includes('EntityTypeId eq 2')
            ? [
                ...(fixture.denyAlias === undefined
                  ? []
                  : [{ Order: -1, AllowOrDeny: 'D', SpecialRole: 0, GroupId: null, PersonAliasId: fixture.denyAlias }]),
                { Order: 0, AllowOrDeny: 'A', SpecialRole: 0, GroupId: HOMEPAGE_GROUP }, { Order: 1, AllowOrDeny: 'A', SpecialRole: 0, GroupId: INACTIVE_GROUP }, ]
            : [
                { Order: 3, AllowOrDeny: 'D', SpecialRole: 1, GroupId: null },
                { Order: 0, AllowOrDeny: 'A', SpecialRole: 0, GroupId: SITE_GROUP },
                { Order: 1, AllowOrDeny: 'A', SpecialRole: 0, GroupId: NOT_A_ROLE },
              ],
        );
      case 'Groups':
        return json([
          { Id: HOMEPAGE_GROUP, IsActive: true, IsSecurityRole: true },
          { Id: SITE_GROUP, IsActive: true, IsSecurityRole: true },
          { Id: INACTIVE_GROUP, IsActive: false, IsSecurityRole: true },
          { Id: NOT_A_ROLE, IsActive: true, IsSecurityRole: false },
        ]);
      case 'PersonAlias': {
        const person = /PersonId eq (\d+)/.exec(filter)?.[1] ?? '';
        return json((fixture.aliases?.[person] ?? []).map((Id) => ({ Id })));
      }
      case 'GroupMembers': {
        const person = /PersonId eq (\d+)/.exec(filter)?.[1] ?? '';
        return json(fixture.members[person] ?? []);
      }
      default:
        return Promise.resolve(new Response('[]', { status: 404 }));
    }
  };
  return { transport, calls };
}

const access = (fixture: Fixture, now = () => 0) => {
  const rock = fakeRock(fixture);
  return {
    ...rock,
    access: createRockInternalAccess({ apiUrl: 'https://rock.example.test/api', apiKey: KEY, transport: rock.transport, now }),
  };
};

describe('the Rock key', () => {
  it('is never sent on to a redirect', async () => {
    const seen: RequestInit[] = [];
    const access = createRockInternalAccess({
      apiUrl: 'https://rock.example.test/api', apiKey: KEY, now: () => 0,
      transport: (_url, init) => { seen.push(init); return Promise.resolve(new Response('[]', { status: 200 })); },
    });
    await access.canSeeInternalRock('7001').catch(() => undefined);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((init) => init.redirect === 'error')).toBe(true);
  });
});

describe('asking Rock whether someone can see internal Rock', () => {
  const members: Fixture['members'] = {
    '7001': [{ GroupId: HOMEPAGE_GROUP, GroupMemberStatus: 1 }],
    '7002': [{ GroupId: SITE_GROUP, GroupMemberStatus: 'Active' }],
    '7003': [{ GroupId: INACTIVE_GROUP, GroupMemberStatus: 1 }],
    '7004': [{ GroupId: NOT_A_ROLE, GroupMemberStatus: 1 }],
    '7005': [{ GroupId: HOMEPAGE_GROUP, GroupMemberStatus: 0 }],
    '7006': [{ GroupId: SITE_GROUP, GroupMemberStatus: 1, IsArchived: true }],
  };

  it('says yes for an active member of a homepage or site group', async () => {
    const { access: a } = access({ members });
    expect(await a.canSeeInternalRock('7001')).toBe(true);
    expect(await a.canSeeInternalRock('7002')).toBe(true);
  });

  it('says no through an inactive group, a group that is not a security role, an inactive or archived membership, or none', async () => {
    const { access: a } = access({ members });
    for (const person of ['7003', '7004', '7005', '7006', '7999']) {
      expect(await a.canSeeInternalRock(person)).toBe(false);
    }
  });

  it('honours a Rock rule that denies one person, and reads aliases only when such a rule exists', async () => {
    const withRule = access({ members, denyAlias: 8801, aliases: { '7001': [8801], '7002': [8802] } });
    expect(await withRule.access.canSeeInternalRock('7001')).toBe(false);
    expect(await withRule.access.canSeeInternalRock('7002')).toBe(true);
    const without = access({ members });
    await without.access.canSeeInternalRock('7001');
    expect(without.calls.some((c) => c.path === 'PersonAlias')).toBe(false);
  });

  it('never sends a malformed person ID to Rock', async () => {
    const { access: a, calls } = access({ members });
    expect(await a.canSeeInternalRock('1 or 1 eq 1')).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('reads membership every time but reuses the rules until they expire', async () => {
    let clock = 0;
    const { access: a, calls } = access({ members }, () => clock);
    await a.canSeeInternalRock('7001');
    await a.canSeeInternalRock('7001');
    expect(calls.filter((c) => c.path === 'Auths')).toHaveLength(2);
    expect(calls.filter((c) => c.path === 'GroupMembers')).toHaveLength(2);
    clock = 5 * 60_000;
    await a.canSeeInternalRock('7001');
    expect(calls.filter((c) => c.path === 'Auths')).toHaveLength(4);
  });

  it('sends the key only as the Rock token header', async () => {
    const { access: a, calls } = access({ members });
    await a.canSeeInternalRock('7001');
    expect(calls.every((c) => c.token === KEY && !c.filter.includes(KEY))).toBe(true);
  });

  it('fails loudly, without the key, when Rock cannot answer', async () => {
    const { access: a } = access({ members, failOn: 'GroupMembers' });
    const error = await a.canSeeInternalRock('7001').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RockAccessError);
    expect(String(error)).not.toContain(KEY);
  });

  it('refuses a plain-http Rock address or an empty key', () => {
    const transport = fakeRock({ members }).transport;
    expect(() => createRockInternalAccess({ apiUrl: 'http://rock.example.test/api', apiKey: KEY, transport })).toThrow(RockAccessError);
    expect(() => createRockInternalAccess({ apiUrl: 'https://rock.example.test/api', apiKey: ' ', transport })).toThrow(RockAccessError);
  });
});

describe('building the check from the environment', () => {
  const transport = fakeRock({ members: {} }).transport;
  it('stays off with neither variable, and refuses a half-set pair', () => {
    expect(createRockInternalAccessFromEnv({}, transport)).toBeUndefined();
    expect(() => createRockInternalAccessFromEnv({ ROCK_API_URL: 'https://rock.example.test/api' }, transport)).toThrow(/ROCK_API_KEY/);
    expect(() => createRockInternalAccessFromEnv({ ROCK_API_KEY: KEY }, transport)).toThrow(/ROCK_API_URL/);
    expect(createRockInternalAccessFromEnv({ ROCK_API_URL: 'https://rock.example.test/api', ROCK_API_KEY: KEY }, transport)).toBeDefined();
  });
});
