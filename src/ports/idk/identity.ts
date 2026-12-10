import type { Capability } from './request-context.js';

/**
 * The two sources the identity lane decides from (ADR 0019 section 6): who belongs to which Rock
 * Security group now, and which groups this environment maps to which idk capability. Both are
 * read at decision time. Neither ever answers "allow" by itself.
 */

/** Which grant table rows apply. Matches `idk.capability_grants.environment`. */
export type GrantEnvironment = 'preview' | 'production';

/** One row of `idk.capability_grants` for this environment. */
export interface CapabilityGrant {
  readonly capability: Capability;
  readonly rockGroupId: number;
}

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
}
