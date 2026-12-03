/**
 * Small, keyed, expiring state: dedupe keys, checkpoints, drafts, receipts.
 *
 * The core depends on this interface only. Which product holds the data, and
 * how it is reached, lives in an adapter. Values are strings: the caller owns
 * serialization, so nothing here can quietly change what is stored.
 */
export interface StateStoreWriteOptions {
  /**
   * Seconds until the entry expires, as a positive whole number. Omitted means
   * the entry does not expire. A plain `set` replaces any earlier expiry.
   */
  readonly ttlSeconds?: number;
}

export interface StateStore {
  /** The stored value, or `null` if the key is absent or has expired. */
  get(key: string): Promise<string | null>;
  /** Store a value, replacing any existing one and any earlier expiry. */
  set(key: string, value: string, options?: StateStoreWriteOptions): Promise<void>;
  /**
   * Store a value only if the key is absent or expired. Resolves `true` when
   * this call stored it and `false` when a live value was already there, in
   * which case that value is left untouched. This is the dedupe primitive: of
   * any number of concurrent callers, exactly one gets `true`.
   */
  setIfAbsent(key: string, value: string, options?: StateStoreWriteOptions): Promise<boolean>;
  /** Remove a key. Removing an absent key is not an error. */
  delete(key: string): Promise<void>;
  /**
   * The fence. Check every `expect`, and only if all still hold apply every
   * `write`, as one atomic step on the server: no other writer can act between
   * the check and the writes. Resolves `true` when it wrote, `false` when an
   * expectation failed (nothing was written). An expected value of `null` means
   * "absent or expired"; a written value of `null` deletes the key.
   *
   * Every writer of a record that others may change at the same moment (a draft,
   * a conversation, a filing claim) reads it, decides, then writes through this
   * with the exact value it read. A writer working from a stale copy loses
   * instead of overwriting.
   */
  applyIfUnchanged(change: ConditionalChange): Promise<boolean>;
}

export interface ConditionalChange {
  readonly expect: readonly { readonly key: string; readonly value: string | null }[];
  readonly write: readonly { readonly key: string; readonly value: string | null; readonly ttlSeconds?: number }[];
}

/**
 * The store could not be reached or refused the request (network, timeout,
 * quota, permissions). Callers answer "try again" instead of crashing, and
 * never treat it as "absent".
 */
export class StateStoreUnavailableError extends Error {
  override readonly name: string = 'StateStoreUnavailableError';
}

/** Checked by every implementation, so a test double cannot accept what the real store refuses. */
export function assertValidChange(change: ConditionalChange): void {
  if (change.write.length === 0) throw new RangeError('A conditional change must write something.');
  for (const write of change.write) assertValidTtlSeconds(write.ttlSeconds);
}

/**
 * Every implementation rejects a bad expiry the same way, so a test double can
 * never accept what the real store would refuse.
 */
export function assertValidTtlSeconds(ttlSeconds: number | undefined): void {
  if (ttlSeconds === undefined) {
    return;
  }
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0) {
    throw new RangeError('ttlSeconds must be a positive whole number of seconds.');
  }
}
