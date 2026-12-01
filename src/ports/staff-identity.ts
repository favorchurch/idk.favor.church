/**
 * Who is calling. This port answers one question: given a bearer token, which
 * Rock person is behind it? It makes no authorization decision. Whether that
 * person is staff, owns a draft, or may do anything at all is decided
 * elsewhere, per request, against Rock.
 * See docs/adr/0003-identity-and-delegated-authorization.md.
 */

/** A caller proven to be a Rock person. Nothing here says what they may do. */
export interface StaffIdentity {
  /** The Rock person ID. A string, because identifiers are never numbers to the core. */
  readonly rockPersonId: string;
  /** The sign-in provider's stable identifier for this login (the token subject). */
  readonly subject: string;
  /** When the proof stops being valid. A session must never outlive it. */
  readonly expiresAt: Date;
}

/**
 * Why a caller was not identified. Codes are for logs and tests. A caller is
 * told only that they are not signed in, never which check failed.
 */
export type IdentityRefusalReason =
  /** Not a token at all: empty, garbage, oversized, or structurally broken. */
  | 'malformed-token'
  /** Signed with an algorithm this service does not accept, including "none". */
  | 'unsupported-algorithm'
  /** The signature does not match the key the token names. */
  | 'invalid-signature'
  /** The token names a signing key the tenant does not publish. */
  | 'unknown-signing-key'
  /** The signing keys could not be obtained. Fails closed, and is not the caller's fault. */
  | 'keys-unavailable'
  | 'wrong-issuer'
  | 'wrong-audience'
  | 'expired'
  | 'not-yet-valid'
  /** A required standard claim is missing or unusable (expiry, subject). */
  | 'invalid-claims'
  /** The token carries no Rock person. */
  | 'missing-rock-person'
  /** The token carries a Rock person claim that is not a usable identifier. */
  | 'invalid-rock-person'
  /** The Rock person exists but is not an active, verified account. */
  | 'account-not-active'
  /** The token resolved against a different Rock instance than this deployment's. */
  | 'rock-instance-mismatch'
  /** Any failure not listed above. Still a refusal. */
  | 'verification-failed';

/** A refusal carries a code and nothing else. In particular, never the token. */
export interface IdentityRefusal {
  readonly reason: IdentityRefusalReason;
}

export type StaffIdentityResult =
  | { readonly ok: true; readonly identity: StaffIdentity }
  | { readonly ok: false; readonly refusal: IdentityRefusal };

/**
 * Verifies a bearer token and says who it belongs to. An expected refusal is a
 * returned value, never an exception, and it never contains the token.
 */
export interface StaffIdentityVerifier {
  verify(bearerToken: string): Promise<StaffIdentityResult>;
}
