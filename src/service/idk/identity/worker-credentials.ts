import { importJWK, jwtVerify, type CryptoKey, type JWK } from 'jose';
import { workerScopesFrom, type WorkerScope } from '../../../domain/idk/authorization.js';

/**
 * Bananabot's credential: a short-lived JWT signed with Ed25519 by the steward runtime's private
 * key, verified here against public keys from configuration. It has its own issuer, audience,
 * header type and algorithm, none of which a person's Auth0 token (RS256) or session id can meet,
 * and it travels only as `Authorization: Bearer`. The person path never reads that header.
 */
export const WORKER_TOKEN_TYPE = 'idk-worker+jwt';
const ALGORITHM = 'EdDSA';
const MAX_TOKEN_LENGTH = 4_096;
const COMPACT_JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
/** The longest a single credential may live, issued to expiry. */
export const MAX_WORKER_TOKEN_SECONDS = 900;

export interface WorkerCredentialOptions {
  /** Exact `iss`, for example `https://steward.idk.example.test`. Never the Auth0 tenant. */
  readonly issuer: string;
  /** Exact `aud`, distinct per environment, for example `idk-preview:steward`. */
  readonly audience: string;
  /** Public keys only, as JWKs: `kty: OKP`, `crv: Ed25519`, a `kid`, and no private part. */
  readonly publicKeys: readonly JWK[];
  /** Subjects that may hold a credential, for example `bananabot`. */
  readonly subjects: readonly string[];
  readonly now: () => number;
  /** Default 300 seconds, at most 900. */
  readonly maxLifetimeSeconds?: number;
}

export interface VerifiedWorker {
  readonly subject: string;
  readonly scopes: ReadonlySet<WorkerScope>;
}

export interface WorkerTokenVerifier {
  /** The verified worker, or null. Never throws, never echoes the token. */
  verify(token: string): Promise<VerifiedWorker | null>;
}

function header(token: string): { alg?: unknown; typ?: unknown; kid?: unknown } | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(token.slice(0, token.indexOf('.')), 'base64url').toString('utf8'));
    return typeof parsed === 'object' && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}

/** Whether a token has the shape of a person's Auth0 sign-in: a signed RS256 JWT. Not a check of it. */
export function isSignInToken(token: string): boolean {
  if (token.length > MAX_TOKEN_LENGTH || !COMPACT_JWT.test(token)) return false;
  return header(token)?.alg === 'RS256';
}

export function createWorkerTokenVerifier(options: WorkerCredentialOptions): WorkerTokenVerifier {
  if (options.issuer.trim() === '' || options.audience.trim() === '') {
    throw new TypeError('The worker credential issuer and audience are required.');
  }
  if (options.subjects.length === 0) throw new TypeError('At least one worker subject is required.');
  const lifetime = options.maxLifetimeSeconds ?? 300;
  if (!Number.isInteger(lifetime) || lifetime <= 0 || lifetime > MAX_WORKER_TOKEN_SECONDS) {
    throw new RangeError(`The worker credential lifetime must be 1 to ${String(MAX_WORKER_TOKEN_SECONDS)} seconds.`);
  }
  const byKid = new Map<string, JWK>();
  for (const jwk of options.publicKeys) {
    if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || typeof jwk.x !== 'string' || 'd' in jwk) {
      throw new TypeError('Worker keys must be Ed25519 public keys, with no private part.');
    }
    if (typeof jwk.kid !== 'string' || jwk.kid === '' || byKid.has(jwk.kid)) {
      throw new TypeError('Every worker key needs its own kid.');
    }
    byKid.set(jwk.kid, jwk);
  }
  if (byKid.size === 0) throw new TypeError('At least one worker public key is required.');
  const imported = new Map<string, Promise<CryptoKey | Uint8Array>>();
  const subjects = new Set(options.subjects);

  return {
    async verify(token) {
      if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH || !COMPACT_JWT.test(token)) return null;
      const declared = header(token);
      if (declared === null || declared.alg !== ALGORITHM || declared.typ !== WORKER_TOKEN_TYPE ||
          typeof declared.kid !== 'string') {
        return null;
      }
      const jwk = byKid.get(declared.kid);
      if (jwk === undefined) return null;
      try {
        let key = imported.get(declared.kid);
        if (key === undefined) {
          key = importJWK({ ...jwk, alg: ALGORITHM }, ALGORITHM);
          imported.set(declared.kid, key);
        }
        const { payload } = await jwtVerify(token, await key, {
          algorithms: [ALGORITHM],
          typ: WORKER_TOKEN_TYPE,
          issuer: options.issuer,
          audience: options.audience,
          requiredClaims: ['exp', 'iat', 'sub', 'jti'],
          currentDate: new Date(options.now()),
          clockTolerance: 30,
        });
        if (typeof payload.exp !== 'number' || typeof payload.iat !== 'number' ||
            payload.exp - payload.iat > lifetime || payload.iat > options.now() / 1000 + 30) {
          return null;
        }
        const subject = typeof payload.sub === 'string' ? payload.sub : '';
        if (!subjects.has(subject)) return null;
        const scopes = workerScopesFrom(payload['scope']);
        return scopes.size === 0 ? null : { subject, scopes };
      } catch {
        // Bad signature, wrong issuer or audience, expired, unusable key: all the same refusal.
        return null;
      }
    },
  };
}

/** The bearer credential on a request, or null. Only `Authorization: Bearer <token>`, exactly once. */
export function bearerToken(request: Request): string | null {
  const value = request.headers.get('authorization');
  if (value === null) return null;
  const match = /^Bearer ([A-Za-z0-9._-]+)$/.exec(value);
  return match?.[1] ?? null;
}
