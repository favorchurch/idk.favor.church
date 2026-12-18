import { generateKeyPairSync, randomBytes, randomUUID, type KeyObject } from 'node:crypto';
import { SignJWT, type JWK } from 'jose';
import type { GrantEnvironment } from '../../../ports/idk/identity.js';
import { WORKER_SCOPES, type WorkerScope } from '../../../domain/idk/authorization.js';
import {
  createWorkerTokenVerifier,
  WORKER_TOKEN_TYPE,
  type WorkerTokenVerifier,
} from '../identity/worker-credentials.js';

/**
 * The bridge's internal worker credential. On every MCP tool call the bridge mints one
 * `idk-worker+jwt` for the linked subject and the scopes that call needs, and hands it to the
 * control plane in-process, so the call takes exactly the path a direct call takes: the identity
 * lane's verifier, the `steward` kill switch, the route's scope check, its body validation and its
 * audit. The credential never leaves the process.
 *
 * The signing key is generated in memory when the process starts and never written anywhere: there
 * is no private key to store, rotate or leak, and a cold start retires the old one. Its issuer and
 * audience are the bridge's own and name the environment, and its verifier accepts only the
 * configured worker subjects, so a credential minted here is useless to any other deployment.
 */
export const BRIDGE_TOKEN_SECONDS = 300;

export interface WorkerMinter {
  /** A signed credential for `subject`, one of the configured identities, holding exactly `scopes`. */
  mint(subject: string, scopes: readonly WorkerScope[]): Promise<string>;
  /** Accepts only what `mint` produced in this process. */
  readonly verifier: WorkerTokenVerifier;
}

export function createWorkerMinter(options: {
  readonly environment: GrantEnvironment;
  readonly issuer: string;
  readonly subjects: readonly string[];
  readonly now: () => number;
}): WorkerMinter {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const kid = `bridge-${randomBytes(8).toString('hex')}`;
  const jwk = { ...(publicKey.export({ format: 'jwk' }) as JWK), kid };
  const issuer = `${options.issuer}/oauth/bridge`;
  const audience = `idk-${options.environment}:steward`;
  const verifier = createWorkerTokenVerifier({
    issuer, audience, publicKeys: [jwk], subjects: options.subjects, now: options.now,
    maxLifetimeSeconds: BRIDGE_TOKEN_SECONDS,
  });
  const key: KeyObject = privateKey;
  const known = new Set<string>(WORKER_SCOPES);
  const subjects = new Set(options.subjects);
  return {
    verifier,
    async mint(subject, scopes) {
      if (!subjects.has(subject)) throw new RangeError('Not a configured bridge identity.');
      const granted = scopes.filter((scope) => known.has(scope));
      if (granted.length === 0) throw new RangeError('A bridge credential needs at least one scope.');
      const iat = Math.floor(options.now() / 1000);
      return new SignJWT({ scope: granted.join(' ') })
        .setProtectedHeader({ alg: 'EdDSA', typ: WORKER_TOKEN_TYPE, kid })
        .setIssuer(issuer)
        .setAudience(audience)
        .setSubject(subject)
        .setIssuedAt(iat)
        .setExpirationTime(iat + BRIDGE_TOKEN_SECONDS)
        .setJti(randomUUID())
        .sign(key);
    },
  };
}

/** Accepts a credential either verifier accepts: the configured worker keys, or the bridge's own. */
export function eitherWorkerVerifier(first: WorkerTokenVerifier, second: WorkerTokenVerifier | undefined): WorkerTokenVerifier {
  if (second === undefined) return first;
  return {
    async verify(token) {
      return (await first.verify(token)) ?? (await second.verify(token));
    },
  };
}
