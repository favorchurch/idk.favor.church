import {
  assertValidTtlSeconds,
  type StateStore,
  type StateStoreWriteOptions,
} from '../../ports/state-store.js';
import { UpstashError, UpstashRestClient, type UpstashConnectionOptions } from './rest-client.js';

export { UpstashError, type UpstashTransport } from './rest-client.js';

export interface UpstashStateStoreOptions extends UpstashConnectionOptions {
  /** Prepended to every key, so environments that share a database cannot read each other's keys. */
  readonly keyPrefix?: string;
}

/**
 * A `StateStore` over Upstash Redis's REST interface. Each operation is one
 * Redis command, sent as a JSON array in a POST body:
 *
 * | Port call             | Command                                     |
 * |-----------------------|---------------------------------------------|
 * | `get`                 | `GET key`                                   |
 * | `set`                 | `SET key value [EX seconds]`                |
 * | `setIfAbsent`         | `SET key value NX [EX seconds]`             |
 * | `delete`              | `DEL key`                                   |
 *
 * `setIfAbsent` is a single `SET ... NX`, so it is atomic on the server: of
 * any number of concurrent callers, one gets `OK`.
 */
export class UpstashStateStore implements StateStore {
  private readonly client: UpstashRestClient;
  private readonly keyPrefix: string;

  constructor(options: UpstashStateStoreOptions) {
    this.client = new UpstashRestClient(options);
    this.keyPrefix = options.keyPrefix ?? '';
  }

  async get(key: string): Promise<string | null> {
    const result = await this.command(['GET', this.key(key)]);
    if (result === null || typeof result === 'string') {
      return result;
    }
    throw new UpstashError('Upstash answered GET with something other than a string or null.');
  }

  async set(key: string, value: string, options?: StateStoreWriteOptions): Promise<void> {
    const result = await this.command(['SET', this.key(key), value, ...expiry(options)]);
    if (result !== 'OK') {
      throw new UpstashError('Upstash did not confirm SET.');
    }
  }

  async setIfAbsent(key: string, value: string, options?: StateStoreWriteOptions): Promise<boolean> {
    const result = await this.command(['SET', this.key(key), value, 'NX', ...expiry(options)]);
    if (result === 'OK') {
      return true;
    }
    if (result === null) {
      return false;
    }
    throw new UpstashError('Upstash answered SET NX with something other than OK or null.');
  }

  async delete(key: string): Promise<void> {
    await this.command(['DEL', this.key(key)]);
  }

  private key(key: string): string {
    return `${this.keyPrefix}${key}`;
  }


  private command(args: readonly string[]): Promise<unknown> {
    return this.client.command(args);
  }
}

function expiry(options: StateStoreWriteOptions | undefined): string[] {
  const ttlSeconds = options?.ttlSeconds;
  assertValidTtlSeconds(ttlSeconds);
  return ttlSeconds === undefined ? [] : ['EX', String(ttlSeconds)];
}
