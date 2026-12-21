import { z } from 'zod';
import { RUNTIME_ENVIRONMENTS } from '../../config/environment.js';
import { MODEL_PROVIDER_FAILURES, type UsageRecord } from '../../model-gateway/types.js';
import type { UsageLedger } from '../../model-gateway/usage-ledger.js';
import { connect, UpstashError, type RedisCommandClient, type RedisConnection } from './rest-client.js';

export type UpstashUsageLedgerOptions = RedisConnection & {
  /** Prepended to the ledger's one key, as for the state store. */
  readonly keyPrefix?: string;
  /** Records older than this are trimmed on each write. Defaults to 70 days, longer than any billing period. */
  readonly retentionDays?: number;
  /** A fresh unique ID per record. Defaults to `crypto.randomUUID`. */
  readonly newId?: () => string;
  readonly now?: () => number;
};

const LEDGER_KEY = 'model-usage';
const DEFAULT_RETENTION_DAYS = 70;
const DAY_MS = 86_400_000;

const nullableCount = z.number().int().nonnegative().nullable();

/** What is stored per call: a usage record plus an ID, and nothing else. No prompt, no reply, no person. */
const StoredRecordSchema = z
  .object({
    id: z.string().min(1),
    purpose: z.string(),
    model: z.string(),
    environment: z.enum(RUNTIME_ENVIRONMENTS),
    providerKind: z.enum(['mock', 'live']),
    outcome: z.enum(['completed', 'failed']),
    // Absent on records written before failures were kept.
    failure: z.enum(MODEL_PROVIDER_FAILURES).nullable().default(null),
    inputTokens: nullableCount,
    outputTokens: nullableCount,
    cacheReadInputTokens: nullableCount,
    cacheWriteInputTokens: nullableCount,
    latencyMs: z.number().nonnegative(),
    stopReason: z.enum(['end', 'max_tokens', 'refusal']).nullable(),
    at: z.iso.datetime(),
  })
  .strict();

/**
 * What is read back. A newer build (or an older one still serving during a deploy or a roll-back)
 * may write a failure kind, stop reason or field this build does not know. Those describe a call;
 * they do not price it. So they are read leniently, and only what spend depends on (the model, the
 * token counts, whether it was live, and when) must match. A record that fails that still stops
 * every call, because spend then cannot be counted.
 */
const ReadRecordSchema = StoredRecordSchema.extend({
  purpose: z.string().catch('unknown'),
  environment: z.string(),
  outcome: z.enum(['completed', 'failed']).catch('failed'),
  failure: z.enum(MODEL_PROVIDER_FAILURES).nullable().default(null).catch('unknown'),
  latencyMs: z.number().nonnegative().catch(0),
  stopReason: z.enum(['end', 'max_tokens', 'refusal']).nullable().catch(null),
}).strip();

/**
 * The durable usage ledger: every model call's `UsageRecord`, in one Redis
 * sorted set scored by the call's start time, shared by every instance of the
 * deployment. It is both the gateway's `recordUsage` sink (`record`) and the
 * spend guard's `UsageLedger` (`recordsBetween`).
 *
 * | Call             | Commands                                                        |
 * |------------------|-----------------------------------------------------------------|
 * | `record`         | `ZADD key <at ms> <record json>`, then `ZREMRANGEBYSCORE` to trim |
 * | `recordsBetween` | `ZRANGEBYSCORE key <from ms> (<to ms>`                          |
 *
 * Each record carries a random ID, so two calls with identical usage in the
 * same millisecond are two members, never one: a sorted set would otherwise
 * merge them and undercount. A stored record that does not parse makes
 * `recordsBetween` throw, which the spend guard turns into "no model call".
 */
export class UpstashUsageLedger implements UsageLedger {
  private readonly client: RedisCommandClient;
  private readonly key: string;
  private readonly markerKey: string;
  private readonly retentionMs: number;
  private readonly newId: () => string;
  private readonly now: () => number;

  constructor(options: UpstashUsageLedgerOptions) {
    this.client = connect(options);
    this.key = `${options.keyPrefix ?? ''}${LEDGER_KEY}`;
    this.markerKey = `${this.key}:armed`;
    const retentionDays = options.retentionDays ?? DEFAULT_RETENTION_DAYS;
    if (!Number.isSafeInteger(retentionDays) || retentionDays < 62) {
      throw new RangeError('retentionDays must be a whole number of at least 62, longer than any billing period.');
    }
    this.retentionMs = retentionDays * DAY_MS;
    this.newId = options.newId ?? (() => crypto.randomUUID());
    this.now = options.now ?? Date.now;
  }

  /** The gateway's `recordUsage`. Resolves once the record is stored; rejects if it was not. */
  readonly record = async (record: UsageRecord): Promise<void> => {
    const at = Date.parse(record.at);
    if (!Number.isFinite(at)) {
      throw new UpstashError('A usage record without a valid time cannot be stored.');
    }
    const member = JSON.stringify(StoredRecordSchema.parse({ id: this.newId(), ...record }));
    const added = await this.client.command(['ZADD', this.key, String(at), member]);
    if (added !== 1) {
      throw new UpstashError('Upstash did not confirm the usage record was added.');
    }
    // Trimming is housekeeping. A failed trim leaves old records, which the guard filters out anyway.
    try {
      await this.client.command(['ZREMRANGEBYSCORE', this.key, '-inf', `(${String(this.now() - this.retentionMs)}`]);
    } catch {
      // Deliberately ignored; see above.
    }
  };

  /** `GET <key>:armed`. Written only by `arm`, never by the gateway, and never expires. */
  async armedMarker(): Promise<string | null> {
    const result = await this.client.command(['GET', this.markerKey]);
    if (result !== null && typeof result !== 'string') {
      throw new UpstashError('The usage ledger marker is not a string.');
    }
    return result;
  }

  /**
   * An operator's step, after checking the period's spend at the vendor: mark
   * this ledger as trusted. `SET <key>:armed <marker>`, no expiry.
   */
  async arm(marker: string): Promise<void> {
    await this.client.command(['SET', this.markerKey, marker]);
  }

  async recordsBetween(from: Date, to: Date): Promise<readonly UsageRecord[]> {
    const result = await this.client.command([
      'ZRANGEBYSCORE',
      this.key,
      String(from.getTime()),
      `(${String(to.getTime())}`,
    ]);
    if (!Array.isArray(result)) {
      throw new UpstashError('Upstash answered ZRANGEBYSCORE with something other than a list.');
    }
    return result.map((member) => {
      if (typeof member !== 'string') {
        throw new UpstashError('The usage ledger holds a member that is not text.');
      }
      let json: unknown;
      try {
        json = JSON.parse(member);
      } catch {
        throw new UpstashError('The usage ledger holds a record that is not valid JSON.');
      }
      const parsed = ReadRecordSchema.safeParse(json);
      if (!parsed.success) {
        throw new UpstashError('The usage ledger holds a record that does not match the usage record shape.');
      }
      const stored: Partial<typeof parsed.data> = { ...parsed.data };
      delete stored.id;
      return stored as UsageRecord;
    });
  }
}
