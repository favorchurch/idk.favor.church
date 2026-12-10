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
});
