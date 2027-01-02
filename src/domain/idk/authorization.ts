// What a signed-in person may do in idk (ADR 0019 section 6, as decided by the founder on
// 2026-12-10 in idk #55 and #63). Pure rules: no I/O, no clock, no provider.
//
// - Standing first. A person who is not an active, living Rock person now gets nothing at all.
// - Everyone active and signed in reads the knowledge published for signed-in readers. No group is
//   needed for that, and nothing here can grant it to someone who is not signed in.
// - `ask` and `request` follow Ask Rock's rule, unchanged: anyone who can see the internal version
//   of Rock (Rock's own View rules for Internal Homepage, then the Rock RMS site). Not a group row.
// - Everything else is explicit: a row in the environment's grant table naming a Rock Security
//   group the person is an active member of. `read-leaders` and `read-staff` are the internal and
//   staff tiers; `contribute`, `endorse`, `decide-escalation` and `operate` are never implied.
// - Audiences come from the read-* capabilities only, and they are ranked: whoever may read staff
//   material may read what leaders and everyone signed in may read (the prototype's tiers).
// - A person id is bound to the environment it was proven in, so a preview person can never own,
//   match or read a production row, even if both ever shared a database.
import type { Audience, Capability, CapabilityScopes, CampusScope, ScopedCapability } from '../../ports/idk/request-context.js';
import type { CapabilityGrant, GrantEnvironment } from '../../ports/idk/identity.js';

export const CAPABILITIES: readonly Capability[] = [
  'read-signed-in', 'read-leaders', 'read-staff', 'read-admins', 'ask', 'request', 'contribute', 'endorse',
  'decide-escalation', 'operate',
];

/** Decided by policy, never by a grant row. A grant row naming one of these is drift. */
export const POLICY_CAPABILITIES: readonly Capability[] = ['read-signed-in', 'ask', 'request'];

/** The only capabilities a row in `idk.capability_grants` may carry (migration 0011 enforces it). */
export const GRANTABLE_CAPABILITIES: readonly Capability[] = CAPABILITIES.filter(
  (capability) => !POLICY_CAPABILITIES.includes(capability) && capability !== 'read-admins',
);

export function isCapability(value: unknown): value is Capability {
  return typeof value === 'string' && (CAPABILITIES as readonly string[]).includes(value);
}

export function isGrantableCapability(value: unknown): value is Capability {
  return typeof value === 'string' && (GRANTABLE_CAPABILITIES as readonly string[]).includes(value);
}

/**
 * The explicit capabilities a person holds: the union of grant rows whose group they are an active
 * member of. A row for a policy capability (`read-signed-in`, `ask`, `request`) grants nothing.
 */
export function capabilitiesFrom(
  memberOf: ReadonlySet<number>, grants: readonly CapabilityGrant[], principals: ReadonlySet<string> = new Set(),
): ReadonlySet<Capability> {
  const out = new Set<Capability>();
  for (const grant of grants) {
    if (!isGrantableCapability(grant.capability)) continue;
    if (grant.rockGroupId !== undefined && Number.isSafeInteger(grant.rockGroupId) && grant.rockGroupId > 0 && memberOf.has(grant.rockGroupId)) {
      out.add(grant.capability);
    } else if (grant.principalKind !== undefined && principals.has(`${grant.principalKind}:${grant.principalGuid}`)) {
      out.add(grant.capability);
    }
  }
  return out;
}

/** What Rock says about a verified, signed-in person now. Every field is read, never assumed. */
export interface RockStanding {
  /** An active, living Rock person (record status Active, not deceased). */
  readonly activePerson: boolean;
  /** Ask Rock's rule: Rock would let this person view the internal site. */
  readonly seesInternalRock: boolean;
  /** Active memberships of active security roles, among the groups the grant table names. */
  readonly memberOf: ReadonlySet<number>;
  readonly principals?: ReadonlySet<string>;
}

/** Every capability a signed-in person holds now. Not active in Rock: none. */
export function decideCapabilities(
  standing: RockStanding, grants: readonly CapabilityGrant[],
): ReadonlySet<Capability> {
  if (!standing.activePerson) return new Set();
  const out = new Set<Capability>(['read-signed-in']);
  if (standing.seesInternalRock) {
    out.add('ask');
    out.add('request');
  }
  for (const capability of capabilitiesFrom(standing.memberOf, grants, standing.principals)) out.add(capability);
  return out;
}

/** Exact mapping only: unknown article campus labels never match a campus-specific grant. */
export function articleCampusScope(campus: string | null): CampusScope | null {
  if (campus === null) return 'GLB';
  const map: Readonly<Record<string, CampusScope>> = {
    mnl: 'MNL', manila: 'MNL', bne: 'BNE', brisbane: 'BNE', sel: 'SEL', seoul: 'SEL',
  };
  return map[campus.trim().toLowerCase()] ?? null;
}

export function mayWriteCampus(scopes: CapabilityScopes | undefined, capability: ScopedCapability, campus: string | null): boolean {
  const allowed = scopes?.[capability];
  if (allowed?.has('GLB')) return true;
  const target = articleCampusScope(campus);
  return target !== null && target !== 'GLB' && allowed?.has(target) === true;
}

export function scopesFrom(grants: readonly CapabilityGrant[], principals: ReadonlySet<string>): CapabilityScopes {
  const scopes: Record<ScopedCapability, Set<CampusScope>> = { contribute: new Set(), endorse: new Set() };
  for (const grant of grants) {
    if ((grant.capability === 'contribute' || grant.capability === 'endorse') && grant.principalKind !== undefined &&
        grant.campus !== undefined && principals.has(`${grant.principalKind}:${grant.principalGuid}`)) {
      scopes[grant.capability].add(grant.campus);
    }
  }
  return scopes;
}

const READ_TIERS: readonly { readonly capability: Capability; readonly opens: readonly Audience[] }[] = [
  { capability: 'read-staff', opens: ['signed-in', 'leaders', 'staff'] },
  { capability: 'read-leaders', opens: ['signed-in', 'leaders'] },
  { capability: 'read-signed-in', opens: ['signed-in'] },
];

/** The knowledge tiers a person may read, lowest first. Empty means none. */
export function audiencesFrom(capabilities: ReadonlySet<Capability>): Audience[] {
  for (const tier of READ_TIERS) {
    if (capabilities.has(tier.capability)) return [...tier.opens];
  }
  return [];
}

/** How the account menu describes the person, from what they may read. Words only, never a grant. */
export function describeRole(capabilities: ReadonlySet<Capability>): string {
  const audiences = audiencesFrom(capabilities);
  if (audiences.includes('staff')) return 'Staff';
  if (audiences.includes('leaders')) return 'Leader';
  return 'Signed in';
}

/** Stable order for the wire: the order capabilities are declared in. */
export function orderedCapabilities(capabilities: ReadonlySet<Capability>): Capability[] {
  return CAPABILITIES.filter((capability) => capabilities.has(capability));
}

const ROCK_PERSON_ID = /^[1-9][0-9]{0,9}$/;
const PERSON_ID = /^person:(preview|production):([1-9][0-9]{0,9})$/;

/** The id idk stores and compares for a verified Rock person in one environment. */
export function personIdFor(environment: GrantEnvironment, rockPersonId: string): string {
  if (!ROCK_PERSON_ID.test(rockPersonId)) throw new RangeError('A Rock person id is a positive whole number.');
  return `person:${environment}:${rockPersonId}`;
}

/** The Rock person behind an idk person id, only if it belongs to `environment`. */
export function rockPersonIdOf(personId: string, environment: GrantEnvironment): string | null {
  const match = PERSON_ID.exec(personId);
  return match !== null && match[1] === environment && match[2] !== undefined ? match[2] : null;
}

/** Bananabot's scopes. A worker credential carrying anything else has that part ignored. */
export const WORKER_SCOPES = [
  'jobs:run', 'knowledge:read', 'knowledge:publish', 'gaps:read', 'gaps:write', 'escalations:write',
  'signals:read', 'activity:write', 'health:read',
] as const;
export type WorkerScope = (typeof WORKER_SCOPES)[number];

/** Parses an OAuth-style space-separated scope claim, keeping known scopes only. */
export function workerScopesFrom(claim: unknown): ReadonlySet<WorkerScope> {
  if (typeof claim !== 'string' || claim.length > 1000) return new Set();
  const known = new Set<string>(WORKER_SCOPES);
  return new Set(claim.split(' ').filter((scope): scope is WorkerScope => known.has(scope)));
}

/** The kill switch that, engaged, refuses every Bananabot credential. */
export const STEWARD_KILL_SWITCH = 'steward';

/** One bot's own off switch, by its worker subject: `worker:duet` is `bot-duet`. No row means on. */
export function botSwitch(subject: string): string {
  const name = subject.replace(/^worker:/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `bot-${name === '' ? 'unnamed' : name}`;
}
