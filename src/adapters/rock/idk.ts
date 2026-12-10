import type { RockGroupMemberships, RockPersonStanding } from '../../ports/idk/identity.js';
import type { InternalRockAccess } from '../../ports/sign-in.js';
import { createRockGroupMemberships } from './group-memberships.js';
import { createRockInternalAccess, type RockTransport } from './internal-access.js';
import { createRockPersonStanding } from './person-standing.js';

export interface IdkRockReaders {
  readonly personStanding: RockPersonStanding;
  /** Ask Rock's rule, unchanged (Internal Homepage, Page 12, then the Rock RMS site, Site 1). */
  readonly internalAccess: InternalRockAccess;
  readonly memberships: RockGroupMemberships;
}

/**
 * Everything idk reads from Rock, through one least-privilege key per environment
 * (`IDK_ROCK_API_URL`, `IDK_ROCK_API_KEY`). The key needs `View` on exactly six GET RestActions:
 * `api/People`, `api/GroupMembers`, `api/Groups`, `api/EntityTypes`, `api/Auths` and
 * `api/PersonAlias` (docs/architecture/idk-authorization.md). Never an administrator key.
 */
export function createIdkRockReaders(options: {
  readonly apiUrl: string;
  readonly apiKey: string;
  readonly transport: RockTransport;
}): IdkRockReaders {
  return {
    personStanding: createRockPersonStanding(options),
    internalAccess: createRockInternalAccess(options),
    memberships: createRockGroupMemberships(options),
  };
}
