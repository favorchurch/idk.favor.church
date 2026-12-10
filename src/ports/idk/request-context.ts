import type { KnowledgeAccess } from '../../domain/idk/access-v2.js';
import type { Person, Worker } from './access.js';

/** What a signed-in person may do in idk. Mapped from Rock Security groups (idk.capability_grants). */
export type Capability = 'read-signed-in' | 'read-leaders' | 'read-staff' | 'ask' | 'request' |
  'contribute' | 'endorse' | 'decide-escalation' | 'operate';

export type Audience = 'signed-in' | 'leaders' | 'staff';
export type CampusScope = 'GLB' | 'MNL' | 'BNE' | 'SEL';
export type ScopedCapability = 'contribute' | 'endorse';
export type CapabilityScopes = Readonly<Record<ScopedCapability, ReadonlySet<CampusScope>>>;

export interface PersonContext {
  readonly kind: 'person';
  readonly principal: Person;
  /** Shown to the person about themselves only. */
  readonly displayName: string;
  readonly firstName: string;
  readonly capabilities: ReadonlySet<Capability>;
  /** Missing scopes deny all campus-scoped writes. */
  readonly capabilityScopes?: CapabilityScopes;
  /** Derived from the read-* capabilities. Empty means the person may read no knowledge. */
  readonly audiences: readonly Audience[];
  /** Resolved per-campus View/Edit proof, never supplied by the browser. */
  readonly knowledge?: KnowledgeAccess;
  readonly viewRoles?: Readonly<Record<Audience, readonly string[]>>;
}

export interface WorkerContext {
  readonly kind: 'worker';
  readonly principal: Worker;
  /** Scopes granted to this worker credential, e.g. 'knowledge:publish'. */
  readonly scopes: ReadonlySet<string>;
}

/**
 * Decides who is calling, from the request, against current grants. Returns null for anyone not
 * verified now: signed out, expired, revoked, unknown, or an outage. Never throws to the caller.
 * Person sessions and worker credentials are separate paths; neither accepts the other.
 */
export interface RequestAuthenticator {
  person(request: Request): Promise<PersonContext | null>;
  worker(request: Request): Promise<WorkerContext | null>;
}
