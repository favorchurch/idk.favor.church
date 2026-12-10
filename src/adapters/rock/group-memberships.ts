import { z } from 'zod';
import type { RockGroupMemberships } from '../../ports/idk/identity.js';
import { RockAccessError, type RockTransport } from './internal-access.js';

/**
 * Reads a person's current Rock Security standing for idk: of the groups idk's grant table names,
 * which are active, unarchived security roles in which the person is an active, unarchived member.
 * Two reads per decision (GroupMembers, then Groups), nothing cached here; the service caches a
 * whole decision for at most 60 seconds. Fails closed: anything unreadable throws.
 *
 * The key is the service's own least-privilege Rock key (GET GroupMembers and Groups only), never
 * a maintainer key. It is sent only as Rock's `Authorization-Token` header and never in an error.
 */
export interface RockGroupMembershipOptions {
  /** `ROCK_API_URL`, for example `https://rock-preview.example.test/api`. */
  readonly apiUrl: string;
  /** `ROCK_API_KEY`. */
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
  if (options.apiKey.trim() === '') throw new RockAccessError('The Rock API key is empty.');
  const base = new URL(options.apiUrl.endsWith('/') ? options.apiUrl : `${options.apiUrl}/`);
  if (base.protocol !== 'https:') throw new RockAccessError('The Rock API URL must use https.');

  async function get<T>(path: string, params: Record<string, string>, schema: z.ZodType<T>): Promise<T[]> {
    const url = new URL(path, base);
    url.search = new URLSearchParams(params).toString();
    let response: Response;
    try {
      response = await options.transport(url.toString(), {
        method: 'GET',
        headers: { 'Authorization-Token': options.apiKey, accept: 'application/json' },
        signal: AbortSignal.timeout(options.timeoutMs ?? 5_000),
      });
    } catch {
      throw new RockAccessError(`Rock ${path} could not be reached.`);
    }
    if (!response.ok) throw new RockAccessError(`Rock ${path} answered HTTP ${String(response.status)}.`);
    const parsed = z.array(schema).safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new RockAccessError(`Rock ${path} returned something unexpected.`);
    return parsed.data;
  }

  return {
    async activeSecurityRoles(rockPersonId, candidateGroupIds) {
      if (!/^[1-9][0-9]{0,9}$/.test(rockPersonId)) throw new RockAccessError('Not a Rock person id.');
      const ids = [...candidateGroupIds];
      if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) throw new RockAccessError('Not a Rock group id.');
      if (ids.length > MAX_CANDIDATE_GROUPS) throw new RockAccessError('Too many groups to ask about at once.');
      if (ids.length === 0) return new Set();
      const anyOf = (field: string) => ids.map((id) => `${field} eq ${String(id)}`).join(' or ');

      const members = await get('GroupMembers', {
        $filter: `PersonId eq ${rockPersonId} and (${anyOf('GroupId')})`,
        $select: 'GroupId,GroupMemberStatus,IsArchived',
      }, MemberRow);
      const memberOf = new Set(members
        .filter((m) => (m.GroupMemberStatus === 1 || m.GroupMemberStatus === 'Active') && m.IsArchived !== true)
        .map((m) => m.GroupId)
        .filter((id) => candidateGroupIds.has(id)));
      if (memberOf.size === 0) return new Set();

      const groups = await get('Groups', {
        $filter: [...memberOf].map((id) => `Id eq ${String(id)}`).join(' or '),
        $select: 'Id,IsActive,IsSecurityRole,IsArchived',
      }, GroupRow);
      // Rock grants through a group only while it is an active security role.
      return new Set(groups
        .filter((g) => g.IsActive && g.IsSecurityRole && g.IsArchived !== true && memberOf.has(g.Id))
        .map((g) => g.Id));
    },
  };
}
