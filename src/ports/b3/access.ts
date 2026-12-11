/** Principals are minted at the trusted server boundary, never parsed from a request body. */
export interface Person {
  readonly kind: 'person';
  readonly id: string; // Environment-bound verified Rock person mapping.
}
export interface Worker {
  readonly kind: 'worker';
  readonly id: string; // Verified service subject, not an email or Rock account.
}
export type Principal = Person | Worker;
export type AccessTarget =
  | { readonly kind: 'article'; readonly id: string; readonly audience: string;
      readonly campus: string | null; readonly section: string }
  | { readonly kind: 'personal'; readonly ownerId: string }
  | { readonly kind: 'source'; readonly id: string }
  | { readonly kind: 'gap'; readonly id: string }
  | { readonly kind: 'operations'; readonly id: string };

export type Action = 'read' | 'draft' | 'publish' | 'recover' | 'endorse' | 'ask' |
  'read-source' | 'share-gap' | 'research-gap' | 'operate' | 'signal-activity';

export interface AccessAuthority {
  /** Decide against current authority (including session/service revocation); no stale allow on outage. */
  allows(actor: Principal, action: Action, target: AccessTarget): Promise<boolean>;
}

export async function permitted(
  authority: AccessAuthority, actor: Principal | null, action: Action, target: AccessTarget,
): Promise<boolean> {
  if (actor === null) return false;
  try {
    return (await authority.allows(actor, action, target)) === true;
  } catch {
    return false;
  }
}

export async function owns(
  authority: AccessAuthority, actor: Principal | null, ownerId: string, action: 'read' | 'ask' | 'share-gap',
): Promise<boolean> {
  return actor?.kind === 'person' && actor.id === ownerId &&
    permitted(authority, actor, action, { kind: 'personal', ownerId });
}

/** Implementation validates issuer/audience/nonce, active person and Rock environment. */
export interface PersonSessions {
  resolve(session: string): Promise<Person | null>;
}

/** Separate issuer/audience + scoped, revocable machine credential; never accepts person sessions. */
export interface WorkerCredentials {
  resolve(credential: string): Promise<Worker | null>;
}
