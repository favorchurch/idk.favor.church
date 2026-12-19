import { decodeJwt } from 'jose';
import { z } from 'zod';
import type { SignInProvider, SignInResult } from '../../ports/sign-in.js';
import type { StaffIdentityVerifier } from '../../ports/staff-identity.js';
import { auth0Issuer } from './config.js';

export type Auth0Transport = (url: string, init: RequestInit) => Promise<Response>;

export interface Auth0SignInOptions {
  /** `AUTH0_DOMAIN`. */
  readonly domain: string;
  readonly clientId: string;
  /** Held privately. Sent only in the token exchange, to the tenant's token endpoint. */
  readonly clientSecret: string;
  /** `AUTH0_AUDIENCE`: the API the access token must be for. */
  readonly audience: string;
  /** Proves the access token. The same verifier the service uses everywhere. */
  readonly verifier: StaffIdentityVerifier;
  readonly transport: Auth0Transport;
  readonly timeoutMs?: number;
}

const TokenResponse = z.object({ access_token: z.string().min(1), id_token: z.string().min(1).optional() });

/**
 * Auth0's authorization-code flow with PKCE, for signing staff in on this
 * service's host. The access token is proven by the verifier: signature,
 * issuer, audience, expiry, an active Rock person and the expected Rock
 * instance. The ID token is read only for a display name, and only when its
 * subject matches the proven one; it arrived straight from the token endpoint
 * over TLS, as OpenID Connect allows.
 */
export function createAuth0SignInProvider(options: Auth0SignInOptions): SignInProvider {
  const issuer = auth0Issuer(options.domain);
  if (options.clientId.trim() === '' || options.clientSecret.trim() === '') {
    throw new TypeError('The Auth0 client ID and secret are required for sign-in.');
  }

  return {
    authorizeUrl({ state, codeChallenge, redirectUri, fresh = false }) {
      const url = new URL('authorize', issuer);
      url.search = new URLSearchParams({
        ...(fresh ? { prompt: 'login' } : {}),
        response_type: 'code',
        client_id: options.clientId,
        redirect_uri: redirectUri,
        scope: 'openid profile',
        audience: options.audience,
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      }).toString();
      return url.toString();
    },

    async exchange({ code, codeVerifier, redirectUri }): Promise<SignInResult> {
      let body: z.infer<typeof TokenResponse>;
      try {
        // Never follow a redirect: a 307 or 308 would send the client secret on to the new address.
        const response = await options.transport(new URL('oauth/token', issuer).toString(), {
          method: 'POST',
          redirect: 'error',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            grant_type: 'authorization_code',
            client_id: options.clientId,
            client_secret: options.clientSecret,
            code,
            code_verifier: codeVerifier,
            redirect_uri: redirectUri,
          }),
          signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
        });
        if (!response.ok) return { ok: false, reason: 'exchange-failed' };
        body = TokenResponse.parse(await response.json());
      } catch {
        // The underlying error may quote the request, which holds the secret. Never pass it on.
        return { ok: false, reason: 'exchange-failed' };
      }

      const verified = await options.verifier.verify(body.access_token);
      if (!verified.ok) return { ok: false, reason: verified.refusal.reason };

      let displayName = 'Signed in';
      if (body.id_token !== undefined) {
        try {
          const claims = decodeJwt(body.id_token);
          if (claims.sub === verified.identity.subject && typeof claims['name'] === 'string' && claims['name'].trim() !== '') {
            displayName = claims['name'].trim();
          }
        } catch {
          // No usable name. The identity is still proven by the access token.
        }
      }
      return { ok: true, identity: verified.identity, displayName };
    },
  };
}
