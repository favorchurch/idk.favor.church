import {
  assertValidChange,
  assertValidTtlSeconds,
  type ConditionalChange,
  type StateStore,
  type StateStoreWriteOptions,
} from '../ports/state-store.js';

interface Entry {
  readonly value: string;
  /** Epoch milliseconds, or `null` for an entry that never expires. */
  readonly expiresAt: number | null;
}

/**
 * A state store that lives in memory, for tests. The clock is injected so
 * expiry can be tested without waiting. An entry is gone at the instant its
 * expiry is reached, as in Redis.
 */
export class InMemoryStateStore implements StateStore {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly now: () => number = Date.now) {}

  get size(): number {
    for (const key of [...this.entries.keys()]) {
      this.live(key);
    }
    return this.entries.size;
  }

  // The methods are async so a bad argument rejects, as it does on a real store, instead of throwing.
  async get(key: string): Promise<string | null> {
    return this.live(key)?.value ?? null;
  }

  async set(key: string, value: string, options?: StateStoreWriteOptions): Promise<void> {
    assertValidTtlSeconds(options?.ttlSeconds);
    this.entries.set(key, this.entry(value, options));
  }

  async setIfAbsent(key: string, value: string, options?: StateStoreWriteOptions): Promise<boolean> {
    assertValidTtlSeconds(options?.ttlSeconds);
    if (this.live(key) !== undefined) {
      return false;
    }
    this.entries.set(key, this.entry(value, options));
    return true;
  }

  async delete(key: string): Promise<void> {
    this.entries.delete(key);
  }

  // Runs without an await between the checks and the writes, so it is atomic, as the Lua script is on Redis.
  async applyIfUnchanged(change: ConditionalChange): Promise<boolean> {
    assertValidChange(change);
    for (const expected of change.expect) {
      if ((this.live(expected.key)?.value ?? null) !== expected.value) return false;
    }
    for (const write of change.write) {
      if (write.value === null) this.entries.delete(write.key);
      else this.entries.set(write.key, this.entry(write.value, write.ttlSeconds === undefined ? undefined : { ttlSeconds: write.ttlSeconds }));
    }
    return true;
  }

  private entry(value: string, options: StateStoreWriteOptions | undefined): Entry {
    const ttlSeconds = options?.ttlSeconds;
    return { value, expiresAt: ttlSeconds === undefined ? null : this.now() + ttlSeconds * 1000 };
  }

  private live(key: string): Entry | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) {
      return undefined;
    }
    if (entry.expiresAt !== null && this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    return entry;
  }
}
