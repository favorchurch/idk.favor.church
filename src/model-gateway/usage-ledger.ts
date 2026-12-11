import type { UsageRecord } from './types.js';

/**
 * Read access to the usage records the gateway has written, for the spend
 * guard. Writing stays with `ModelGatewayOptions.recordUsage`; a durable
 * implementation is expected to serve both from the same store.
 *
 * A live gateway refuses to start without a ledger, and refuses to call a
 * model when the ledger cannot be read. A ledger held in one process's memory
 * is not enough for a deployment that runs many short-lived instances: each
 * would see only its own calls. See docs/architecture/model-gateway.md.
 */
export interface UsageLedger {
  /**
   * Every record whose `at` falls in `[from, to)`. Records outside the range
   * may be returned too; the caller filters again.
   */
  recordsBetween(from: Date, to: Date): Promise<readonly UsageRecord[]>;
  /**
   * The arming marker an operator set on this ledger, or `null`. It lives in
   * the same store as the records and never expires, so a store that lost its
   * data has lost the marker too. See `assertWithinSpendLimit`.
   */
  armedMarker?(): Promise<string | null>;
  /**
   * Store one record where `recordsBetween` will read it. A live gateway writes
   * every attempt here and nowhere else counts toward the limit, so the writer
   * and the reader cannot drift apart. Resolves once stored; rejects if not.
   */
  record?(record: UsageRecord): void | Promise<void>;
}
