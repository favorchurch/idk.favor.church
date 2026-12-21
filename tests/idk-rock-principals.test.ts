import { describe, expect, it } from 'vitest';
import { createRockPrincipalMemberships } from '../src/adapters/rock/principal-memberships.js';
import { decideCapabilities } from '../src/domain/idk/authorization.js';

const SECURITY = '11111111-1111-4111-8111-111111111111';
const LEADER = '22222222-2222-4222-8222-222222222222';
const MEMBER = '33333333-3333-4333-8333-333333333333';

describe('Rock principal membership', () => {
  it('requires active membership and active groups, and distinguishes leader from member roles', async () => {
    const rows: Record<string, unknown[]> = {
      Groups: [
        { Id: 10, Guid: SECURITY, GroupTypeId: 1, IsActive: true, IsSecurityRole: true },
        { Id: 20, Guid: '44444444-4444-4444-8444-444444444444', GroupTypeId: 25, IsActive: true, IsSecurityRole: false },
        { Id: 21, Guid: '55555555-5555-4555-8555-555555555555', GroupTypeId: 25, IsActive: false, IsSecurityRole: false },
      ],
      GroupTypeRoles: [
        { Id: 30, Guid: LEADER, GroupTypeId: 25 }, { Id: 31, Guid: MEMBER, GroupTypeId: 25 },
      ],
      GroupMembers: [
        { GroupId: 10, GroupRoleId: 1, GroupMemberStatus: 1 },
        { GroupId: 20, GroupRoleId: 30, GroupMemberStatus: 1 },
        { GroupId: 21, GroupRoleId: 31, GroupMemberStatus: 1 },
        { GroupId: 20, GroupRoleId: 31, GroupMemberStatus: 0 },
      ],
    };
    const read = createRockPrincipalMemberships({ apiUrl: 'https://rock.example.test/api', apiKey: 'synthetic', transport: async (url) => {
      const name = new URL(url).pathname.split('/').at(-1) ?? '';
      return new Response(JSON.stringify(rows[name] ?? []));
    } });
    const result = await read('9001', new Set([`SecurityRole:${SECURITY}`, `GroupRole:${LEADER}`, `GroupRole:${MEMBER}`]));
    expect([...result].sort()).toEqual([`GroupRole:${LEADER}`, `SecurityRole:${SECURITY}`].sort());
    const grants = [{ capability: 'read-leaders', principalKind: 'GroupRole', principalGuid: LEADER }] as const;
    expect(decideCapabilities({ activePerson: true, seesInternalRock: false, memberOf: new Set(), principals: result }, grants).has('read-leaders')).toBe(true);
    rows['GroupMembers'] = [{ GroupId: 20, GroupRoleId: 31, GroupMemberStatus: 1 }];
    const member = await read('9001', new Set([`GroupRole:${LEADER}`]));
    expect(decideCapabilities({ activePerson: true, seesInternalRock: false, memberOf: new Set(), principals: member }, grants).has('read-leaders')).toBe(false);
  });

  it('answers for an access map naming more than 100 principals, asking Rock once per role', async () => {
    const guid = (n: number) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
    const groupGuid = (n: number) => `${n.toString(16).padStart(8, '0')}-1111-4111-8111-111111111111`;
    // 120 principals: 40 roles, each scoped to three groups.
    const candidates = new Set<string>();
    for (let r = 1; r <= 40; r += 1) for (let g = 1; g <= 3; g += 1) candidates.add(`GroupRole:${guid(r)}:${groupGuid(g)}`);
    const asked: string[] = [];
    const read = createRockPrincipalMemberships({ apiUrl: 'https://rock.example.test/api', apiKey: 'synthetic', transport: async (url) => {
      const name = new URL(url).pathname.split('/').at(-1) ?? '';
      asked.push(name);
      const rows: Record<string, unknown[]> = {
        GroupTypeRoles: [{ Id: 30, Guid: guid(1), GroupTypeId: 25 }],
        GroupMembers: [{ GroupId: 20, GroupRoleId: 30, GroupMemberStatus: 1 }],
        Groups: [{ Id: 20, Guid: groupGuid(2), GroupTypeId: 25, IsActive: true, IsSecurityRole: false }],
      };
      return new Response(JSON.stringify(rows[name] ?? []));
    } });
    expect([...await read('9001', candidates)]).toEqual([`GroupRole:${guid(1)}:${groupGuid(2)}`]);
    // 40 distinct roles in batches of 12: four requests, not ten.
    expect(asked.filter((n) => n === 'GroupTypeRoles')).toHaveLength(4);
  });

  it('matches a group-scoped role only in the named active group, without broadening it', async () => {
    const group = '44444444-4444-4444-8444-444444444444';
    const other = '55555555-5555-4555-8555-555555555555';
    const rows: Record<string, unknown[]> = {
      Groups: [{ Id: 20, Guid: group, GroupTypeId: 25, IsActive: true, IsSecurityRole: false }],
      GroupTypeRoles: [{ Id: 30, Guid: LEADER, GroupTypeId: 25 }],
      GroupMembers: [{ GroupId: 20, GroupRoleId: 30, GroupMemberStatus: 1 }],
    };
    const read = createRockPrincipalMemberships({ apiUrl: 'https://rock.example.test/api', apiKey: 'synthetic', transport: async (url) =>
      new Response(JSON.stringify(rows[new URL(url).pathname.split('/').at(-1) ?? ''] ?? [])) });
    const exact = `GroupRole:${LEADER}:${group}`;
    const wrong = `GroupRole:${LEADER}:${other}`;
    expect([...await read('9001', new Set([exact, wrong]))]).toEqual([exact]);
    expect([...await read('9001', new Set([wrong]))]).toEqual([]);
    rows['Groups'] = [{ Id: 20, Guid: group, GroupTypeId: 25, IsActive: false, IsSecurityRole: false }];
    expect([...await read('9001', new Set([exact]))]).toEqual([]);
    await expect(read('9001', new Set([`SecurityRole:${SECURITY}:${group}`]))).rejects.toThrow();
  });
});

describe('GroupRole campus constraints', () => {
  it('compares the active group campus to the deployment’s fixed Guid and preserves exact group scope', async () => {
    const mnl = '60000000-0000-4000-8000-000000000001';
    const bne = '60000000-0000-4000-8000-000000000002';
    const group = '44444444-4444-4444-8444-444444444444';
    const groupRow = { Id: 20, Guid: group, GroupTypeId: 25, IsActive: true, IsSecurityRole: false };
    let groupCampus: number | null = 729;
    let inactive = false;
    const read = createRockPrincipalMemberships({
      apiUrl: 'https://rock.example.test/api', apiKey: 'synthetic', campusGuids: { MNL: mnl, BNE: bne },
      transport: (address) => {
        const url = new URL(address);
        const entity = url.pathname.split('/').at(-1);
        const rows: Record<string, unknown[]> = {
          Campuses: [
            { Id: 729, Guid: mnl, ShortCode: 'BNE' },
            { Id: 730, Guid: bne, ShortCode: 'MNL' },
          ],
          Groups: [{ ...groupRow, CampusId: groupCampus, IsActive: !inactive }],
          GroupTypeRoles: [{ Id: 30, Guid: LEADER, GroupTypeId: 25 }],
          GroupMembers: [{ GroupId: 20, GroupRoleId: 30, GroupMemberStatus: 1 }],
        };
        if (entity === 'Campuses') {
          expect(url.searchParams.get('$filter')).toContain(mnl);
          expect(url.searchParams.get('$select')).toBe('Id,Guid');
        }
        return Promise.resolve(Response.json(rows[entity ?? ''] ?? []));
      },
    });
    const target = `GroupRole:${LEADER}:${group}@MNL`;
    const wrongCampus = `GroupRole:${LEADER}:${group}@BNE`;
    const wrongGroup = `GroupRole:${LEADER}:55555555-5555-4555-8555-555555555555@MNL`;
    const global = `GroupRole:${LEADER}@GLB`;
    const candidates = new Set([target, wrongGroup, wrongCampus, global]);
    expect(await read('9001', candidates)).toEqual(new Set([target, global]));
    groupCampus = 730;
    expect(await read('9001', candidates)).toEqual(new Set([wrongCampus, global]));
    groupCampus = null;
    expect(await read('9001', candidates)).toEqual(new Set([global]));
    inactive = true;
    expect(await read('9001', candidates)).toEqual(new Set());
  });
});
