import type { StaffIdentity, StaffIdentityResult } from './staff-identity.js';

/**
 * Signing a staff member in on this service's own host (decision 5A). The
 * service owns the session; the provider only proves who someone is. Which
 * provider, and every address it uses, lives in an adapter.
 */
export interface SignInProvider {
  /** Where to send the browser to sign in. `codeChallenge` is a PKCE S256 challenge. */
  /**
   * `fresh` asks the provider to ask for the person's credentials again rather than reuse a sign-in
   * it already holds: after someone signs out on a browser, the next person there must not be
   * signed in as them.
   */
  authorizeUrl(input: { readonly state: string; readonly codeChallenge: string; readonly redirectUri: string; readonly fresh?: boolean }): string;
  /**
   * Exchange the code the provider returned for a proven identity. A refusal is
   * a returned value; it never carries the code or a token.
   */
  exchange(input: {
    readonly code: string;
    readonly codeVerifier: string;
    readonly redirectUri: string;
  }): Promise<SignInResult>;
}

export type SignInResult =
  | { readonly ok: true; readonly identity: StaffIdentity; readonly displayName: string }
  | { readonly ok: false; readonly reason: Extract<StaffIdentityResult, { ok: false }>['refusal']['reason'] | 'exchange-failed' };

/**
 * Whether a Rock person may use Ask Rock: anyone who can see the internal
 * version of Rock (the founder's rule, 2026-12-02). Asked on every request,
 * never cached in the session, so a change in Rock takes effect at once.
 */
export interface InternalRockAccess {
  canSeeInternalRock(rockPersonId: string): Promise<boolean>;
}
