import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { GrantEnvironment } from '../../../ports/idk/identity.js';

/**
 * Opaque credentials for the bridge. Each is 32 random bytes behind a prefix naming its kind and
 * environment, so a token from one environment is recognisably wrong in the other before any
 * lookup. Only the SHA-256 hash is ever stored.
 */
export type CredentialKind = 'request' | 'code' | 'access' | 'refresh';

const PREFIX: Record<CredentialKind, string> = { request: 'rq', code: 'ac', access: 'at', refresh: 'rt' };
const SHAPE = /^idk_(preview|production)_(rq|ac|at|rt)_[A-Za-z0-9_-]{43}$/;

export function newCredential(kind: CredentialKind, environment: GrantEnvironment,
  random: (bytes: number) => Buffer = randomBytes): string {
  return `idk_${environment}_${PREFIX[kind]}_${random(32).toString('base64url')}`;
}

/** True only for a well-formed credential of this kind minted for this environment. */
export function credentialFits(value: unknown, kind: CredentialKind, environment: GrantEnvironment): value is string {
  if (typeof value !== 'string') return false;
  const match = SHAPE.exec(value);
  return match !== null && match[1] === environment && match[2] === PREFIX[kind];
}

export const digest = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex');

const VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;
export const CODE_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

/** PKCE S256 (RFC 7636 section 4.6): BASE64URL(SHA256(verifier)) equals the stored challenge. */
export function pkceMatches(verifier: unknown, challenge: string): boolean {
  if (typeof verifier !== 'string' || !VERIFIER.test(verifier)) return false;
  const computed = Buffer.from(createHash('sha256').update(verifier, 'ascii').digest('base64url'));
  const expected = Buffer.from(challenge);
  return computed.length === expected.length && timingSafeEqual(computed, expected);
}
