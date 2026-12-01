import { errors, jwtVerify } from 'jose';
import type { JWTPayload } from 'jose';
import type {
  IdentityRefusalReason,
  StaffIdentityResult,
  StaffIdentityVerifier,
} from '../../ports/staff-identity.js';
import { auth0Issuer, ROCK_CLAIMS } from './config.js';
import type { RockSource } from './config.js';
import { SigningKeyNotFoundError } from './signing-keys.js';
import type { SigningKeyResolver } from './signing-keys.js';

/** Auth0 signs access tokens for an API with RS256 unless the tenant is changed. */
const PINNED_ALGORITHM = 'RS256';
/** A real access token is a couple of kilobytes. Refuse anything absurd before parsing it. */
const MAX_TOKEN_LENGTH = 16_384;
const DEFAULT_CLOCK_TOLERANCE_SECONDS = 30;
const MAX_CLOCK_TOLERANCE_SECONDS = 60;
const COMPACT_JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/;

export interface Auth0VerifierOptions {
  /** `AUTH0_DOMAIN`: the tenant host, or its `https://` URL. */
  readonly domain: string;
  /** `AUTH0_AUDIENCE`: the API identifier tokens must be issued for. Matched exactly. */
  readonly audience: string;
  /**
   * The Rock instance this deployment belongs to. The sign-in's host table
   * decides which Rock the person claim was resolved against, so a token for
   * another instance is refused (threat model I8).
   */
  readonly expectedRockSource: RockSource;
  /** Where signing keys come from. Production: the tenant's key set. Tests: a generated key. */
  readonly signingKeys: SigningKeyResolver;
  /** The clock. Injected so expiry and not-before are testable. */
  readonly now: () => Date;
  /** Allowed clock difference between Auth0 and this service. Default 30, at most 60. */
  readonly clockToleranceSeconds?: number;
}

function refuse(reason: IdentityRefusalReason): StaffIdentityResult {
  return { ok: false, refusal: { reason } };
}

/** Reads the unverified header only to reject an unacceptable algorithm before any key is fetched. */
function declaredAlgorithm(token: string): string | undefined {
  const encodedHeader = token.slice(0, token.indexOf('.'));
  try {
    const header: unknown = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8'));
    if (typeof header === 'object' && header !== null && 'alg' in header && typeof header.alg === 'string') {
      return header.alg;
    }
  } catch {
    // Falls through: a header that cannot be read is a malformed token.
  }
  return undefined;
}

function reasonForClaimFailure(error: errors.JWTClaimValidationFailed): IdentityRefusalReason {
  if (error.reason !== 'check_failed') {
    return 'invalid-claims';
  }
  switch (error.claim) {
    case 'iss':
      return 'wrong-issuer';
    case 'aud':
      return 'wrong-audience';
    case 'nbf':
      return 'not-yet-valid';
    case 'exp':
      return 'expired';
    default:
      return 'invalid-claims';
  }
}

function reasonForVerificationFailure(error: unknown): IdentityRefusalReason {
  if (error instanceof errors.JWTExpired) return 'expired';
  if (error instanceof errors.JWTClaimValidationFailed) return reasonForClaimFailure(error);
  if (error instanceof errors.JOSEAlgNotAllowed) return 'unsupported-algorithm';
  if (error instanceof errors.JWSSignatureVerificationFailed) return 'invalid-signature';
  if (error instanceof errors.JWSInvalid || error instanceof errors.JWTInvalid) return 'malformed-token';
  return 'verification-failed';
}

/** The Rock person ID is an integer claim. Anything else is refused, never coerced. */
function rockPersonIdFrom(payload: JWTPayload): { id: string } | { reason: IdentityRefusalReason } {
  const claim = payload[ROCK_CLAIMS.personId];
  if (claim === undefined || claim === null) {
    return { reason: 'missing-rock-person' };
  }
  if (typeof claim !== 'number' || !Number.isSafeInteger(claim) || claim <= 0) {
    return { reason: 'invalid-rock-person' };
  }
  return { id: String(claim) };
}

function checkRockClaims(payload: JWTPayload, expected: RockSource): IdentityRefusalReason | { rockPersonId: string } {
  const person = rockPersonIdFrom(payload);
  if ('reason' in person) {
    return person.reason;
  }
  if (payload[ROCK_CLAIMS.personFound] === false) {
    return 'missing-rock-person';
  }
  // A pending account is an unverified sign-up's own record, not a proven person.
  // an internal Rock repository says consumers beyond self-service must require "active".
  if (payload[ROCK_CLAIMS.accountStatus] !== 'active') {
    return 'account-not-active';
  }
  if (payload[ROCK_CLAIMS.source] !== expected) {
    return 'rock-instance-mismatch';
  }
  return { rockPersonId: person.id };
}

/**
 * Verifies an Auth0 access token and resolves it to a Rock person. It says who
 * the caller is and nothing about what they may do. Every failure, including
 * an unexpected one, is a refusal that carries a code and never the token.
 *
 * Throws only for a configuration that cannot work, at construction.
 */
export function createAuth0StaffIdentityVerifier(options: Auth0VerifierOptions): StaffIdentityVerifier {
  const issuer = auth0Issuer(options.domain);
  const audience = options.audience.trim();
  if (audience.length === 0) {
    throw new TypeError('The Auth0 audience is required.');
  }
  const tolerance = options.clockToleranceSeconds ?? DEFAULT_CLOCK_TOLERANCE_SECONDS;
  if (!Number.isInteger(tolerance) || tolerance < 0 || tolerance > MAX_CLOCK_TOLERANCE_SECONDS) {
    throw new RangeError(`The clock tolerance must be a whole number of seconds from 0 to ${MAX_CLOCK_TOLERANCE_SECONDS}.`);
  }

  return {
    async verify(bearerToken: string): Promise<StaffIdentityResult> {
      if (typeof bearerToken !== 'string' || bearerToken.length > MAX_TOKEN_LENGTH || !COMPACT_JWT.test(bearerToken)) {
        return refuse('malformed-token');
      }
      const algorithm = declaredAlgorithm(bearerToken);
      if (algorithm === undefined) {
        return refuse('malformed-token');
      }
      if (algorithm !== PINNED_ALGORITHM) {
        return refuse('unsupported-algorithm');
      }

      let keyFailure: IdentityRefusalReason | undefined;
      try {
        const { payload } = await jwtVerify(
          bearerToken,
          async (header, token) => {
            try {
              return await options.signingKeys(header, token);
            } catch (error) {
              keyFailure =
                error instanceof SigningKeyNotFoundError || error instanceof errors.JWKSNoMatchingKey
                  ? 'unknown-signing-key'
                  : 'keys-unavailable';
              throw error;
            }
          },
          {
            algorithms: [PINNED_ALGORITHM],
            issuer,
            audience,
            requiredClaims: ['exp', 'sub'],
            clockTolerance: tolerance,
            currentDate: options.now(),
          },
        );

        const subject = typeof payload.sub === 'string' ? payload.sub.trim() : '';
        if (subject.length === 0 || typeof payload.exp !== 'number') {
          return refuse('invalid-claims');
        }
        const rock = checkRockClaims(payload, options.expectedRockSource);
        if (typeof rock === 'string') {
          return refuse(rock);
        }
        return {
          ok: true,
          identity: { rockPersonId: rock.rockPersonId, subject, expiresAt: new Date(payload.exp * 1000) },
        };
      } catch (error) {
        return refuse(keyFailure ?? reasonForVerificationFailure(error));
      }
    },
  };
}
