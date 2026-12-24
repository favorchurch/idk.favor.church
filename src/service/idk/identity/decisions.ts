import { accessScope, principalKey, type AccessMapGrant, type Campus, type KnowledgeAccess, type Tier } from '../../../domain/idk/access-v2.js';
import { decideCapabilities, personIdFor, scopesFrom } from '../../../domain/idk/authorization.js';
import type {
  CapabilityGrants,
  GrantEnvironment,
  RockGroupMemberships,
  RockPersonStanding,
} from '../../../ports/idk/identity.js';
import type { Capability, CapabilityScopes } from '../../../ports/idk/request-context.js';
import type { InternalRockAccess } from '../../../ports/sign-in.js';

/** The longest a decision may be reused. A removed membership stops working within this. */
export const MAX_DECISION_TTL_MS = 60_000;
const MAX_CACHED_PEOPLE = 2_000;

export interface ResolvedDecision {
  readonly capabilities: ReadonlySet<Capability>;
  readonly capabilityScopes: CapabilityScopes;
  readonly knowledge?: KnowledgeAccess;
  readonly audiences?: readonly Tier[];
  readonly viewRoles?: Readonly<Record<Tier, readonly string[]>>;
}

export type Decision = ({ readonly kind: 'decided' } & ResolvedDecision) | { readonly kind: 'unavailable' };

export interface AccessMapDecisionSource {
  forEnvironment(environment: GrantEnvironment): Promise<readonly AccessMapGrant[]>;
  familyCampus(rockPersonId: string): Promise<Campus | null>;
  activePrincipals(rockPersonId: string, candidates: ReadonlySet<string>): Promise<ReadonlySet<string>>;
  roleLabels?(grants: readonly AccessMapGrant[]): Promise<ReadonlyMap<string, string>>;
}

export interface DecisionOptions {
  readonly environment: GrantEnvironment;
  readonly grants: CapabilityGrants;
  readonly memberships: RockGroupMemberships;
  /** Absent: nobody counts as an active Rock person, so nobody gets anything. */
  readonly personStanding?: RockPersonStanding;
  /** Absent: nobody may `ask` or `request`. */
  readonly internalAccess?: InternalRockAccess;
  readonly accessMap?: AccessMapDecisionSource;
  readonly now: () => number;
  /** How long one person's decision is reused. Default and maximum 60 seconds; 0 decides every time. */
  readonly ttlMs?: number;
  /** Told why a decision was `unavailable`: no key, no person, no value. */
  readonly log?: (message: string) => void;
}

export interface Decisions {
  /** Capabilities for a verified Rock person now, or `unavailable` when any source failed. */
  decide(rockPersonId: string): Promise<Decision>;
  /** Forget a person's cached decision, so the next one is read fresh (sign-out, a known revocation). */
  forget(rockPersonId: string): void;
}

/**
 * capabilities = f(Rock person standing, Ask Rock's internal-Rock rule, current Rock Security
 * memberships, this environment's grant rows). A decision is cached per person for at most 60
 * seconds. Only complete answers are cached: an error, a timeout or an unreadable answer from any
 * source is `unavailable`, which every caller treats as deny, and it also drops any cached decision
 * so an outage never extends an old allow.
 */
export function createDecisions(options: DecisionOptions): Decisions {
  const ttl = Math.min(Math.max(options.ttlMs ?? MAX_DECISION_TTL_MS, 0), MAX_DECISION_TTL_MS);
  const cache = new Map<string, { at: number; decision: ResolvedDecision }>();

  async function read(rockPersonId: string): Promise<ResolvedDecision> {
    // Standing first: a person Rock no longer holds as active is not asked about anything else.
    const activePerson = options.personStanding === undefined
      ? false
      : await options.personStanding.isActivePerson(rockPersonId);
    if (!activePerson) return { capabilities: new Set(), capabilityScopes: { contribute: new Set(), endorse: new Set() } };
    if (options.accessMap !== undefined) {
      const source = options.accessMap;
      const [map, familyCampus] = await Promise.all([
        source.forEnvironment(options.environment), source.familyCampus(rockPersonId),
      ]);
      const candidates = new Set(map.map(principalKey));
      const [memberships, labels] = await Promise.all([
        candidates.size === 0 ? new Set<string>() : source.activePrincipals(rockPersonId, candidates),
        source.roleLabels?.(map).catch(() => new Map<string, string>()) ?? new Map<string, string>(),
      ]);
      const grants = map.filter((g) => memberships.has(principalKey(g)));
      const knowledge = accessScope({ active: true, familyCampus, grants });
      const capabilities = new Set<Capability>(['read-signed-in']);
      const audiences: Tier[] = ['signed-in'];
      for (const tier of ['leaders', 'staff', 'admins'] as const) {
        if (knowledge.bot || knowledge.pairs.some((pair) => pair.endsWith(`:${tier}`))) {
          capabilities.add(`read-${tier}`);
          audiences.push(tier);
        }
      }
      if (knowledge.bot || knowledge.editCampuses.length > 0) capabilities.add('decide-escalation');
      if (grants.some((g) => g.grant === 'operate' && g.campus === 'GLB')) capabilities.add('operate');
      if (grants.some((g) => g.grant === 'ask-testers' && g.campus === 'GLB')) capabilities.add('ask');
      const mapped = (...kinds: AccessMapGrant['grant'][]): string[] => Array.from(new Set(map.filter((g) => kinds.includes(g.grant))
        .flatMap((g) => labels.get(principalKey(g)) ?? []))).sort();
      return { capabilities, audiences, knowledge, capabilityScopes: { contribute: new Set(), endorse: new Set() },
        viewRoles: { 'signed-in': [], leaders: mapped('tier-leaders'), staff: mapped('tier-staff', 'tier-admins'), admins: mapped('tier-admins') } };
    }
    const reader = { role: 'app', id: personIdFor(options.environment, rockPersonId) } as const;
    const [grants, seesInternalRock] = await Promise.all([
      options.grants.forEnvironment(options.environment, reader),
      options.internalAccess === undefined
        ? Promise.resolve(false)
        : options.internalAccess.canSeeInternalRock(rockPersonId),
    ]);
    if (typeof seesInternalRock !== 'boolean') throw new TypeError('Rock answered something unexpected.');
    const candidates = new Set(grants.flatMap((grant) => grant.rockGroupId === undefined ? [] : [grant.rockGroupId]));
    const principalCandidates = new Set(grants.flatMap((grant) => grant.principalKind === undefined ? [] : [`${grant.principalKind}:${grant.principalGuid}`]));
    // A person is only asked about groups some grant names; with none, Rock is not asked at all.
    const memberOf = candidates.size === 0
      ? new Set<number>()
      : await options.memberships.activeSecurityRoles(rockPersonId, candidates);
    // Only groups that were asked about count, whatever the reader returned.
    const asked = new Set([...memberOf].filter((id) => candidates.has(id)));
    const matched = principalCandidates.size === 0 ? new Set<string>() :
      await (options.memberships.activePrincipals?.(rockPersonId, principalCandidates) ?? Promise.reject(new Error('Rock principal reader unavailable.')));
    const principals = new Set([...matched].filter((key) => principalCandidates.has(key)));
    return { capabilities: decideCapabilities({ activePerson, seesInternalRock, memberOf: asked, principals }, grants),
      capabilityScopes: scopesFrom(grants, principals) };
  }

  return {
    async decide(rockPersonId) {
      const cached = cache.get(rockPersonId);
      const now = options.now();
      if (cached !== undefined && now - cached.at < ttl && now >= cached.at) {
        return { kind: 'decided', ...cached.decision };
      }
      cache.delete(rockPersonId);
      try {
        const decision = await read(rockPersonId);
        if (ttl > 0) {
          if (cache.size >= MAX_CACHED_PEOPLE) {
            const oldest = cache.keys().next();
            if (oldest.done !== true) cache.delete(oldest.value);
          }
          cache.set(rockPersonId, { at: now, decision });
        }
        return { kind: 'decided', ...decision };
      } catch (error) {
        // Only Rock's reader errors (path and status, nothing else) are safe to repeat in full.
        options.log?.(`Access decision unavailable: ${error instanceof Error ? (error.name === 'RockAccessError' ? error.message : error.name) : 'unknown error'}`);
        return { kind: 'unavailable' };
      }
    },
    forget(rockPersonId) {
      cache.delete(rockPersonId);
    },
  };
}
