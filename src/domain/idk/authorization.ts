// What a signed-in person may do in idk, decided from Rock Security group memberships and the
// environment's grant table (ADR 0019 section 6). Pure rules: no I/O, no clock, no provider.
//
// - A Rock account alone grants nothing. Only a grant row naming a group the person is an active
//   member of gives a capability.
// - Audiences come from the read-* capabilities only, and they are ranked: whoever may read staff
//   material may read what leaders and everyone signed in may read (the prototype's tiers).
// - A person id is bound to the environment it was proven in, so a preview person can never own,
//   match or read a production row, even if both ever shared a database.
import type { Audience, Capability } from '../../ports/idk/request-context.js';
import type { CapabilityGrant, GrantEnvironment } from '../../ports/idk/identity.js';

export const CAPABILITIES: readonly Capability[] = [
  'read-signed-in', 'read-leaders', 'read-staff', 'ask', 'request', 'contribute', 'endorse',
  'decide-escalation', 'operate',
];

export function isCapability(value: unknown): value is Capability {
  return typeof value === 'string' && (CAPABILITIES as readonly string[]).includes(value);
}

/** The capabilities a person holds: the union of grants whose group they are an active member of. */
export function capabilitiesFrom(
  memberOf: ReadonlySet<number>, grants: readonly CapabilityGrant[],
): ReadonlySet<Capability> {
  const out = new Set<Capability>();
  for (const grant of grants) {
    if (isCapability(grant.capability) && Number.isSafeInteger(grant.rockGroupId) && grant.rockGroupId > 0 &&
        memberOf.has(grant.rockGroupId)) {
      out.add(grant.capability);
    }
  }
  return out;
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
