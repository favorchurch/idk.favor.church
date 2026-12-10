import {
  assertValidChange,
  assertValidTtlSeconds,
  StateStoreUnavailableError,
  type ConditionalChange,
  type StateStore,
  type StateStoreWriteOptions,
} from '../../ports/state-store.js';
import { RedisError } from '../redis/resp-client.js';
import { connect, UpstashError, type RedisCommandClient, type RedisConnection } from './rest-client.js';

export { UpstashError, type UpstashTransport } from './rest-client.js';

export type UpstashStateStoreOptions = RedisConnection & {
  /** Prepended to every key, so environments that share a database cannot read each other's keys. */
  readonly keyPrefix?: string;
};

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
 * | `applyIfUnchanged`    | `EVAL` of `CONDITIONAL_WRITE_SCRIPT`        |
 *
 * `setIfAbsent` is a single `SET ... NX`, and `applyIfUnchanged` a single Lua
 * script, so both are atomic on the server. Any failure to reach the store, or
 * a refusal from it (quota, permissions), becomes `StateStoreUnavailableError`.
 */
export class UpstashStateStore implements StateStore {
  private readonly client: RedisCommandClient;
  private readonly keyPrefix: string;

  constructor(options: UpstashStateStoreOptions) {
    this.client = connect(options);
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
    const removed = await this.command(['DEL', this.key(key)]);
    if (removed !== 0 && removed !== 1) {
      throw new UpstashError('Upstash answered DEL with something other than 0 or 1.');
    }
  }

  async applyIfUnchanged(change: ConditionalChange): Promise<boolean> {
    assertValidChange(change);
    const keys = [...change.expect.map((e) => this.key(e.key)), ...change.write.map((w) => this.key(w.key))];
    const args = [String(change.expect.length), String(change.write.length)];
    for (const expected of change.expect) args.push(expected.value === null ? '0' : '1', expected.value ?? '');
    for (const write of change.write) {
      args.push(write.value === null ? 'D' : 'S', write.value ?? '', String(write.ttlSeconds ?? 0));
    }
    const result = await this.command(['EVAL', CONDITIONAL_WRITE_SCRIPT, String(keys.length), ...keys, ...args]);
    if (result === 1 || result === '1') return true;
    if (result === 0 || result === '0') return false;
    throw new StateStoreUnavailableError('The store answered a conditional write with something other than 1 or 0.');
  }

  private key(key: string): string {
    return `${this.keyPrefix}${key}`;
  }


  private async command(args: readonly string[]): Promise<unknown> {
    try {
      return await this.client.command(args);
    } catch (error) {
      // Only errors written by this repository's own clients, which never carry a credential or a
      // server's own words, keep their message. Anything else might quote a credential, in its
      // message or even its name, so nothing of it is kept.
      const reason =
        error instanceof UpstashError || error instanceof RedisError
          ? `${error.name}: ${error.message}`
          : 'The client failed (details withheld).';
      throw new StateStoreUnavailableError(`The state store did not answer ${String(args[0])}. ${reason}`);
    }
  }
}

/**
 * Check every expectation, then apply every write, atomically (Redis runs a
 * script without interleaving other commands). KEYS: the expected keys, then
 * the written keys. ARGV: the two counts; per expectation a flag ('0' absent,
 * '1' equal) and a value; per write an op ('S' set, 'D' delete), a value and a
 * TTL in seconds ('0' for none). Returns 1 when it wrote, 0 when it did not.
 * Only GET, SET and DEL run inside, on the keys passed in KEYS.
 */
export const CONDITIONAL_WRITE_SCRIPT = `local ne = tonumber(ARGV[1])
local nw = tonumber(ARGV[2])
local i = 3
for k = 1, ne do
  local current = redis.call('GET', KEYS[k])
  if ARGV[i] == '0' then
    if current then return 0 end
  elseif current ~= ARGV[i + 1] then
    return 0
  end
  i = i + 2
end
for k = 1, nw do
  local key = KEYS[ne + k]
  if ARGV[i] == 'D' then
    redis.call('DEL', key)
  else
    local ttl = tonumber(ARGV[i + 2])
    if ttl > 0 then
      redis.call('SET', key, ARGV[i + 1], 'EX', ttl)
    else
      redis.call('SET', key, ARGV[i + 1])
    end
  end
  i = i + 3
end
return 1`;

function expiry(options: StateStoreWriteOptions | undefined): string[] {
  const ttlSeconds = options?.ttlSeconds;
  assertValidTtlSeconds(ttlSeconds);
  return ttlSeconds === undefined ? [] : ['EX', String(ttlSeconds)];
}
