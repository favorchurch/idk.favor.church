import { z } from 'zod';
import type { RockGroupMemberships } from '../../ports/idk/identity.js';
import { RockAccessError, type RockTransport } from './internal-access.js';
import { createRockGet, idBatches, ROCK_PERSON_ID } from './rest.js';
import { createRockPrincipalMemberships } from './principal-memberships.js';

/**
 * Reads a person's current Rock Security standing for idk: of the groups idk's grant table names,
 * which are active, unarchived security roles in which the person is an active, unarchived member.
 * Two reads per decision (GroupMembers, then Groups), each in batches of 20 ids because Rock refuses
 * larger OData filters; nothing cached here; the service caches a whole decision for at most 60
 * seconds. Fails closed: anything unreadable throws.
 *
 * The key is the service's own least-privilege Rock key (`API - idk.favor.church`: GET-only, six
 * exact RestActions), never a maintainer or administrator key. It is sent only as Rock's
 * `Authorization-Token` header and never in an error.
 */
export interface RockGroupMembershipOptions {
  /** `IDK_ROCK_API_URL`, for example `https://rock-preview.example.test/api`. */
  readonly apiUrl: string;
  /** `IDK_ROCK_API_KEY`. */
  readonly apiKey: string;
  readonly transport: RockTransport;
  readonly timeoutMs?: number;
}

/** Keeps each OData filter, and so each URL, a bounded size. */
export const MAX_CANDIDATE_GROUPS = 100;

const MemberRow = z.object({
  GroupId: z.number().int(),
  // Rock's GroupMemberStatus: 0 inactive, 1 active, 2 pending. Some hosts serialise the name.
  GroupMemberStatus: z.union([z.number(), z.string()]),
  IsArchived: z.boolean().optional(),
});
const GroupRow = z.object({
  Id: z.number().int(),
  IsActive: z.boolean(),
  IsSecurityRole: z.boolean(),
  IsArchived: z.boolean().optional(),
});

export function createRockGroupMemberships(options: RockGroupMembershipOptions): RockGroupMemberships {
  const get = createRockGet(options);

  return {
    activePrincipals: createRockPrincipalMemberships(options),
    async activeSecurityRoles(rockPersonId, candidateGroupIds) {
      if (!ROCK_PERSON_ID.test(rockPersonId)) throw new RockAccessError('Not a Rock person id.');
      const ids = [...candidateGroupIds];
      if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) throw new RockAccessError('Not a Rock group id.');
      if (ids.length > MAX_CANDIDATE_GROUPS) throw new RockAccessError('Too many groups to ask about at once.');
      if (ids.length === 0) return new Set();
      const anyOf = (field: string, batch: readonly number[]) =>
        batch.map((id) => `${field} eq ${String(id)}`).join(' or ');

      const members = (await Promise.all(idBatches(ids).map((batch) => get('GroupMembers', {
        $filter: `PersonId eq ${rockPersonId} and (${anyOf('GroupId', batch)})`,
        $select: 'GroupId,GroupMemberStatus,IsArchived',
      }, MemberRow)))).flat();
      const memberOf = new Set(members
        .filter((m) => (m.GroupMemberStatus === 1 || m.GroupMemberStatus === 'Active') && m.IsArchived !== true)
        .map((m) => m.GroupId)
        .filter((id) => candidateGroupIds.has(id)));
      if (memberOf.size === 0) return new Set();

      const groups = (await Promise.all(idBatches([...memberOf]).map((batch) => get('Groups', {
        $filter: anyOf('Id', batch),
        $select: 'Id,IsActive,IsSecurityRole,IsArchived',
      }, GroupRow)))).flat();
      // Rock grants through a group only while it is an active security role.
      return new Set(groups
        .filter((g) => g.IsActive && g.IsSecurityRole && g.IsArchived !== true && memberOf.has(g.Id))
        .map((g) => g.Id));
    },
  };
}
