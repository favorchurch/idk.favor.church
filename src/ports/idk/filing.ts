/**
 * Filing a confirmed request into the request system, as the person, through their own delegated
 * grant (decision 7A, ADR 0003). Provider-neutral: the adapter for the request system implements
 * it, and the core never names that system.
 */

/** Where a template files to, in the request system's own ids. Resolved by the registry, never by a model. */
export interface FilingTarget {
  readonly account: string;
  readonly container: string;
  readonly list: string;
}

export interface FilingFile {
  readonly name: string;
  readonly mediaType: string;
  readonly bytes: Uint8Array;
}

export interface FilingRequest {
  /**
   * Stable across every attempt for the same confirmed content. The adapter writes it into the
   * record so a later search can find it, which is what reconciliation relies on.
   */
  readonly dedupeKey: string;
  readonly target: FilingTarget;
  readonly title: string;
  readonly fields: readonly { readonly label: string; readonly value: string }[];
  readonly files: readonly FilingFile[];
  /** The person's own delegated access, read from the secret store for this call only. */
  readonly accessToken: string;
}

export interface FiledRecord {
  /** The request system's id for the record, read back from it. */
  readonly reference: string;
  readonly url: string;
  readonly filedAt: string;
}

/**
 * - `filed`: the record exists, and was read back from the request system.
 * - `failed`: the request system answered that nothing was created. Safe to try again.
 * - `uncertain`: it may or may not have been created (a timeout or a server error after the
 *   request was sent, or a create that could not be read back). Blocks another filing until
 *   reconciled.
 */
export type FilingOutcome =
  | ({ readonly kind: 'filed' } & FiledRecord)
  | { readonly kind: 'failed'; readonly code: 'unauthorized' | 'rejected' | 'rate_limited' | 'not_sent' }
  | { readonly kind: 'uncertain'; readonly code: string };

/**
 * - `found`: a record with this dedupe key exists, read back.
 * - `absent`: a complete search found none. On its own this is not proof that an earlier send
 *   will not still land; the service decides what it means.
 * - `unknown`: the search could not be completed.
 */
export type FilingLookup =
  | ({ readonly kind: 'found' } & FiledRecord)
  | { readonly kind: 'absent' }
  | { readonly kind: 'unknown' };

export interface FilingProvider {
  /** Never throws: every outcome, including a broken connection, is one of `FilingOutcome`. */
  file(request: FilingRequest): Promise<FilingOutcome>;
  /** Never throws. */
  find(input: { readonly dedupeKey: string; readonly target: FilingTarget; readonly accessToken: string }): Promise<FilingLookup>;
}

/** Token material. Lives only in the secret store; the database holds a reference. */
export interface DelegatedTokens {
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly expiresAt: string | null;
}

export interface DelegatedAccount {
  /** The account id in the request system. */
  readonly ref: string;
  /** How the person would recognise themselves there. Shown as "filing as". */
  readonly displayName: string;
}

/** The authorization-code flow of the request system's OAuth provider. */
export interface DelegatedAuthorizer {
  /** Where to send the person's browser. */
  authorizationUrl(input: { readonly state: string; readonly codeChallenge: string; readonly redirectUri: string }): string;
  /** Recheck membership of the configured account using this person's delegated token. */
  member?(accessToken: string): Promise<boolean>;
  /** Exchange the code. Rejects on any failure; the caller treats a rejection as not connected. */
  exchange(input: { readonly code: string; readonly codeVerifier: string; readonly redirectUri: string }):
    Promise<{ readonly tokens: DelegatedTokens; readonly account: DelegatedAccount; readonly scopes: readonly string[] }>;
}

/**
 * Secret material by reference. The grants table holds only the reference. Each secret is bound
 * to its owner and expires independent of any grant row.
 */
export interface SecretStore {
  /** Store a value; returns its new reference. */
  put(value: string, ownerId: string, expiresAt: number): Promise<string>;
  get(ref: string, ownerId: string): Promise<string | null>;
  /** Idempotent. */
  remove(ref: string, ownerId: string): Promise<void>;
}
