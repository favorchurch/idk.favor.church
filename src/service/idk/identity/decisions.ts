import { capabilitiesFrom, personIdFor } from '../../../domain/idk/authorization.js';
import type { CapabilityGrants, GrantEnvironment, RockGroupMemberships } from '../../../ports/idk/identity.js';
import type { Capability } from '../../../ports/idk/request-context.js';

/** The longest a decision may be reused. A removed membership stops working within this. */
export const MAX_DECISION_TTL_MS = 60_000;
const MAX_CACHED_PEOPLE = 2_000;

export type Decision =
  | { readonly kind: 'decided'; readonly capabilities: ReadonlySet<Capability> }
  | { readonly kind: 'unavailable' };

export interface DecisionOptions {
  readonly environment: GrantEnvironment;
  readonly grants: CapabilityGrants;
  readonly memberships: RockGroupMemberships;
  readonly now: () => number;
  /** How long one person's decision is reused. Default and maximum 60 seconds; 0 decides every time. */
  readonly ttlMs?: number;
}

export interface Decisions {
  /** Capabilities for a verified Rock person now, or `unavailable` when any source failed. */
  decide(rockPersonId: string): Promise<Decision>;
  /** Forget a person's cached decision, so the next one is read fresh (sign-out, a known revocation). */
  forget(rockPersonId: string): void;
}

/**
 * capabilities = f(current Rock Security memberships, this environment's grant rows). A decision
 * is cached per person for at most 60 seconds. Only complete answers are cached: an error, a
 * timeout or an unreadable answer from either source is `unavailable`, which every caller treats
 * as deny, and it also drops any cached decision so an outage never extends an old allow.
 */
export function createDecisions(options: DecisionOptions): Decisions {
  const ttl = Math.min(Math.max(options.ttlMs ?? MAX_DECISION_TTL_MS, 0), MAX_DECISION_TTL_MS);
  const cache = new Map<string, { at: number; capabilities: ReadonlySet<Capability> }>();

  return {
    async decide(rockPersonId) {
      const cached = cache.get(rockPersonId);
      const now = options.now();
      if (cached !== undefined && now - cached.at < ttl && now >= cached.at) {
        return { kind: 'decided', capabilities: cached.capabilities };
      }
      cache.delete(rockPersonId);
      try {
        const reader = { role: 'app', id: personIdFor(options.environment, rockPersonId) } as const;
        const grants = await options.grants.forEnvironment(options.environment, reader);
        const candidates = new Set(grants.map((grant) => grant.rockGroupId));
        // A person is only asked about when some grant exists; with none, nothing can be granted.
        const memberOf = candidates.size === 0
          ? new Set<number>()
          : await options.memberships.activeSecurityRoles(rockPersonId, candidates);
        // Only groups that were asked about count, whatever the reader returned.
        const asked = new Set([...memberOf].filter((id) => candidates.has(id)));
        const capabilities = capabilitiesFrom(asked, grants);
        if (ttl > 0) {
          if (cache.size >= MAX_CACHED_PEOPLE) {
            const oldest = cache.keys().next();
            if (oldest.done !== true) cache.delete(oldest.value);
          }
          cache.set(rockPersonId, { at: options.now(), capabilities });
        }
        return { kind: 'decided', capabilities };
      } catch {
        return { kind: 'unavailable' };
      }
    },
    forget(rockPersonId) {
      cache.delete(rockPersonId);
    },
  };
}
