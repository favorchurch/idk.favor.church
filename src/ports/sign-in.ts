import type { StaffIdentity, StaffIdentityResult } from './staff-identity.js';

/**
 * Signing a staff member in on this service's own host (decision 5A). The
 * service owns the session; the provider only proves who someone is. Which
 * provider, and every address it uses, lives in an adapter.
 */
export interface SignInProvider {
  /** Where to send the browser to sign in. `codeChallenge` is a PKCE S256 challenge. */
  authorizeUrl(input: { readonly state: string; readonly codeChallenge: string; readonly redirectUri: string }): string;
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
 * Whether a Rock person is staff for Ask Rock. Asked on every request, never
 * cached in the session, so removing someone takes effect at once. Which Rock
 * check defines staff is the deployment's to supply.
 */
export interface StaffDirectory {
  isStaff(rockPersonId: string): Promise<boolean>;
}
