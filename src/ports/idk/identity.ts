import type { Capability, CampusScope } from './request-context.js';

/**
 * The sources the identity lane decides from (ADR 0019 section 6, idk #55): whether the person is
 * an active Rock person now, whether Rock lets them see internal Rock (Ask Rock's rule, through
 * `InternalRockAccess` in `ports/sign-in.ts`), who belongs to which Rock Security group now, and
 * which groups this environment maps to which explicit idk capability. All are read at decision
 * time. None ever answers "allow" by itself, and any of them failing denies.
 */

/** Which grant table rows apply. Matches `idk.capability_grants.environment`. */
export type GrantEnvironment = 'preview' | 'production';

/** One row of `idk.capability_grants` for this environment. Never `read-signed-in`, `ask` or `request`. */
export type CapabilityGrant =
  | { readonly capability: Capability; readonly principalKind: 'SecurityRole' | 'GroupRole'; readonly principalGuid: string; readonly campus?: CampusScope; readonly rockGroupId?: never }
  | { readonly capability: Capability; readonly rockGroupId: number; readonly principalKind?: never; readonly principalGuid?: never; readonly campus?: never };

/** Who is reading the grant table or a kill switch. The database's policies see this actor. */
export interface IdentityReader {
  readonly role: 'app' | 'worker';
  readonly id: string;
}

export interface CapabilityGrants {
  /** Every grant row for `environment`. Throws when the store cannot answer; never guesses. */
  forEnvironment(environment: GrantEnvironment, reader: IdentityReader): Promise<readonly CapabilityGrant[]>;
  /**
   * Whether the named kill switch is engaged now. A switch with no row is not engaged. Throws when
   * the store cannot answer; the caller treats that as engaged.
   */
  killSwitchEngaged(name: string, reader: IdentityReader): Promise<boolean>;
}

/**
 * Current Rock Security standing. Answers only about the groups it is asked about, so the service
 * never reads more of a person's memberships than the grant table names.
 */
export interface RockGroupMemberships {
  /**
   * Of `candidateGroupIds`, the ones that are active, unarchived Rock security roles in which the
   * person is an active, unarchived member right now. Throws when Rock cannot answer.
   */
  activeSecurityRoles(rockPersonId: string, candidateGroupIds: ReadonlySet<number>): Promise<ReadonlySet<number>>;
  /** Keys are `SecurityRole:<guid>`, `GroupRole:<guid>`, or `GroupRole:<role-guid>:<group-guid>`. */
  activePrincipals?(rockPersonId: string, candidates: ReadonlySet<string>): Promise<ReadonlySet<string>>;
}

/** A Rock person's record standing now. */
export interface RockPersonStanding {
  /**
   * True only for a person Rock holds as Active and not deceased right now. A person Rock does not
   * know (merged away, removed) is false. Throws when Rock cannot answer.
   */
  isActivePerson(rockPersonId: string): Promise<boolean>;
}

export interface RockTokenOwner {
  /**
   * The person Rock itself says a sign-in token belongs to, or null when Rock does not accept the
   * token. Throws when Rock cannot answer. Never answers for any person but the token's own.
   */
  ownerOf(token: string): Promise<{ readonly rockPersonId: string; readonly displayName: string } | null>;
}
