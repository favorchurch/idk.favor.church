import { createRemoteJWKSet, errors } from 'jose';
import type { CompactJWSHeaderParameters, CryptoKey, FlattenedJWSInput } from 'jose';
import { auth0Issuer } from './config.js';

/**
 * Finds the public key a token claims to be signed with. This is the seam that
 * keeps the verifier off the network: production uses the tenant's published
 * key set, and tests hand it a key they generated themselves.
 *
 * Contract: resolve with the one matching public key, throw
 * `SigningKeyNotFoundError` when the tenant publishes no such key, and throw
 * anything else when keys cannot be obtained. The verifier fails closed on all
 * of them.
 */
export type SigningKeyResolver = (
  header: CompactJWSHeaderParameters,
  token: FlattenedJWSInput,
) => Promise<CryptoKey>;

/** The tenant publishes no key for this token. */
export class SigningKeyNotFoundError extends Error {
  override readonly name = 'SigningKeyNotFoundError';
  constructor() {
    super('No published signing key matches this token.');
  }
}

export interface RemoteSigningKeyOptions {
  /** `AUTH0_DOMAIN`: a host such as `tenant.example`, or an `https://` URL. */
  readonly domain: string;
}

/**
 * The real resolver: the tenant's published key set, fetched over HTTPS and
 * cached by the library. Constructing it makes no request. Nothing in the test
 * suite calls this.
 */
export function createRemoteSigningKeyResolver(options: RemoteSigningKeyOptions): SigningKeyResolver {
  const keySet = createRemoteJWKSet(new URL('.well-known/jwks.json', auth0Issuer(options.domain)));
  return async (header, token) => {
    try {
      return await keySet(header, token);
    } catch (error) {
      if (error instanceof errors.JWKSNoMatchingKey) {
        throw new SigningKeyNotFoundError();
      }
      throw error;
    }
  };
}
