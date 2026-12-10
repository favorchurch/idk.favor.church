import { z } from 'zod';
import { principalKey, type AccessMapGrant } from '../../domain/idk/access-v2.js';
import { RockAccessError } from './internal-access.js';
import { createRockGet, idBatches, ROCK_PERSON_ID, type RockReaderOptions } from './rest.js';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const Group = z.object({ Id: z.number().int().positive(), Guid: z.string(), GroupTypeId: z.number().int().positive(), IsActive: z.boolean(), IsSecurityRole: z.boolean(), IsArchived: z.boolean().optional() });
const Role = z.object({ Id: z.number().int().positive(), Guid: z.string(), GroupTypeId: z.number().int().positive() });
const Member = z.object({ GroupId: z.number().int().positive(), GroupRoleId: z.number().int().positive(), GroupMemberStatus: z.union([z.number(), z.string()]), IsArchived: z.boolean().optional() });
const any = (field: string, ids: readonly number[]) => ids.map((id) => `${field} eq ${String(id)}`).join(' or ');
const guidBatches = <T>(items: T[]) => Array.from({ length: Math.ceil(items.length / 20) }, (_, i) => items.slice(i * 20, i * 20 + 20));

/** Resolves only named principals and active memberships, with bounded Rock queries. */
export function createRockPrincipalMemberships(options: RockReaderOptions) {
  const get = createRockGet(options);
  return async (personId: string, candidates: ReadonlySet<string>): Promise<ReadonlySet<string>> => {
    if (!ROCK_PERSON_ID.test(personId) || candidates.size > 100) throw new RockAccessError('Invalid principal request.');
    const parsed = [...candidates].map((key) => {
      const match = /^(SecurityRole|GroupRole):([^:]+)(?::([^:]+))?$/.exec(key);
      if (!match || !match[1] || !match[2] || !GUID.test(match[2]) ||
          (match[3] !== undefined && (match[1] !== 'GroupRole' || !GUID.test(match[3])))) {
        throw new RockAccessError('Invalid Rock principal.');
      }
      return { kind: match[1], guid: match[2].toLowerCase(), groupGuid: match[3]?.toLowerCase() };
    });
    const security = parsed.filter((p) => p.kind === 'SecurityRole');
    const roles = parsed.filter((p) => p.kind === 'GroupRole');
    const groups = (await Promise.all(guidBatches(security).map((batch) => get('Groups', {
      $filter: batch.map((p) => `Guid eq guid'${p.guid}'`).join(' or '),
      $select: 'Id,Guid,GroupTypeId,IsActive,IsSecurityRole,IsArchived', $top: '101',
    }, Group)))).flat();
    const roleRows = (await Promise.all(guidBatches(roles).map((batch) => get('GroupTypeRoles', {
      $filter: batch.map((p) => `Guid eq guid'${p.guid}'`).join(' or '),
      $select: 'Id,Guid,GroupTypeId', $top: '101',
    }, Role)))).flat();
    const usable = groups.filter((g) => g.IsActive && g.IsSecurityRole && g.IsArchived !== true && security.some((p) => p.guid === g.Guid.toLowerCase()));
    const groupIds = usable.map((g) => g.Id);
    const roleIds = roleRows.filter((r) => roles.some((p) => p.guid === r.Guid.toLowerCase())).map((r) => r.Id);
    const filters = [...idBatches(groupIds).map((ids) => any('GroupId', ids)), ...idBatches(roleIds).map((ids) => any('GroupRoleId', ids))];
    const memberships = (await Promise.all(filters.map(async (filter) => {
      const rows = await get('GroupMembers', { $filter: `PersonId eq ${personId} and (${filter})`, $select: 'GroupId,GroupRoleId,GroupMemberStatus,IsArchived', $top: '1001' }, Member);
      if (rows.length >= 1001) throw new RockAccessError('Too many Rock memberships.');
      return rows;
    }))).flat().filter((m) => (m.GroupMemberStatus === 1 || m.GroupMemberStatus === 'Active') && m.IsArchived !== true);
    const memberGroups = [...new Set(memberships.map((m) => m.GroupId))];
    const allGroups = (await Promise.all(idBatches(memberGroups).map((ids) => get('Groups', {
      $filter: any('Id', ids), $select: 'Id,Guid,GroupTypeId,IsActive,IsSecurityRole,IsArchived', $top: '101',
    }, Group)))).flat();
    const active = new Map(allGroups.filter((g) => g.IsActive && g.IsArchived !== true).map((g) => [g.Id, g]));
    const result = new Set<string>();
    for (const member of memberships) {
      const group = active.get(member.GroupId);
      if (!group) continue;
      const securityGroup = usable.find((g) => g.Id === group.Id);
      if (securityGroup && group.IsSecurityRole) result.add(`SecurityRole:${securityGroup.Guid.toLowerCase()}`);
      const role = roleRows.find((r) => r.Id === member.GroupRoleId && r.GroupTypeId === group.GroupTypeId);
      if (role && roleIds.includes(role.Id)) {
        for (const candidate of roles) {
          if (candidate.guid === role.Guid.toLowerCase() &&
              (candidate.groupGuid === undefined || candidate.groupGuid === group.Guid.toLowerCase())) {
            result.add(`GroupRole:${candidate.guid}${candidate.groupGuid === undefined ? '' : `:${candidate.groupGuid}`}`);
          }
        }
      }
    }
    return result;
  };
}

const Label = z.object({ Guid: z.string().regex(GUID), Name: z.string().trim().min(1).max(120).regex(/^[^\p{Cc}]+$/u) });

/** Rock's display names are explanatory only and cannot grant View, Edit or any other capability. */
export function createRockRoleLabels(options: RockReaderOptions) {
  const get = createRockGet(options);
  let previous: { grants: readonly AccessMapGrant[]; names: Promise<ReadonlyMap<string, string>> } | undefined;
  const load = async (grants: readonly AccessMapGrant[]) => {
    const tierRows = grants.filter((g) => (/^tier-/.test(g.grant) || g.grant === 'operate') && GUID.test(g.principalGuid));
    const names = new Map<string, string>();
    await Promise.all((['SecurityRole', 'GroupRole'] as const).map(async (kind) => {
      const rows = tierRows.filter((g) => g.principalKind === kind);
      const labels = (await Promise.all(guidBatches([...new Set(rows.map((g) => g.principalGuid))]).map((ids) =>
        get(kind === 'SecurityRole' ? 'Groups' : 'GroupTypeRoles', {
          $filter: ids.map((id) => `Guid eq guid'${id}'`).join(' or '), $select: 'Guid,Name', $top: '21',
        }, Label)))).flat();
      const found = new Map(labels.map((l) => [l.Guid.toLowerCase(), l.Name]));
      for (const row of rows) {
        const label = found.get(row.principalGuid);
        if (label !== undefined) names.set(principalKey(row), label);
      }
    }));
    return names;
  };
  return (grants: readonly AccessMapGrant[]): Promise<ReadonlyMap<string, string>> => {
    if (previous?.grants === grants) return previous.names;
    const names = load(grants).catch((error: unknown) => {
      if (previous?.grants === grants) previous = undefined;
      throw error;
    });
    previous = { grants, names };
    return names;
  };
}
