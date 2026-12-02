import type { EnvSource } from '../../config/environment.js';
import { UpstashError, UpstashStateStore, type UpstashTransport } from './state-store.js';
import { UpstashUsageLedger } from './usage-ledger.js';

export interface UpstashFromEnvOptions {
  readonly transport: UpstashTransport;
  readonly keyPrefix?: string;
}

/**
 * Build the store from the variable names `an internal repository` already uses.
 *
 * - Neither set: no store (`undefined`). The shell can still serve its health path.
 * - Both set: the store.
 * - Only one set: an error naming the missing variable. A half-configured
 *   deployment must not look like an unconfigured one.
 */
export function createUpstashStateStoreFromEnv(
  env: EnvSource,
  options: UpstashFromEnvOptions,
): UpstashStateStore | undefined {
  const connection = readConnection(env);
  if (connection === undefined) {
    return undefined;
  }
  return new UpstashStateStore({
    ...connection,
    transport: options.transport,
    ...(options.keyPrefix === undefined ? {} : { keyPrefix: options.keyPrefix }),
  });
}

/** The durable usage ledger, on the same database and under the same rules as the store. */
export function createUpstashUsageLedgerFromEnv(
  env: EnvSource,
  options: UpstashFromEnvOptions,
): UpstashUsageLedger | undefined {
  const connection = readConnection(env);
  if (connection === undefined) {
    return undefined;
  }
  return new UpstashUsageLedger({
    ...connection,
    transport: options.transport,
    ...(options.keyPrefix === undefined ? {} : { keyPrefix: options.keyPrefix }),
  });
}

function readConnection(env: EnvSource): { url: string; token: string } | undefined {
  const url = env['UPSTASH_KV_REST_API_URL']?.trim() ?? '';
  const token = env['UPSTASH_KV_REST_API_TOKEN']?.trim() ?? '';
  if (url === '' && token === '') {
    return undefined;
  }
  if (url === '') {
    throw new UpstashError('UPSTASH_KV_REST_API_URL is not set, but UPSTASH_KV_REST_API_TOKEN is.');
  }
  if (token === '') {
    throw new UpstashError('UPSTASH_KV_REST_API_TOKEN is not set, but UPSTASH_KV_REST_API_URL is.');
  }
  return { url, token };
}
