import { randomUUID } from 'node:crypto';
import { backoffMs } from '../../../domain/idk/steward.js';
import type { Queryable } from '../../../ports/idk/database.js';

/**
 * Traceable, not recorded (founder, 2026-12-10): once a job is finished its free text (Bananabot's
 * wording) is replaced by a digest and a length, so idk keeps that something was said, not what.
 * Bananabot keeps its own logs, with its own PII guards.
 */
export const FORGET_TEXT = `CASE WHEN payload ? 'text' THEN (payload - 'text') || jsonb_build_object(
  'textDigest', encode(sha256(convert_to(payload->>'text', 'UTF8')), 'hex'),
  'textLength', length(payload->>'text')) ELSE payload END`;

/**
 * The durable job queue (ADR 0019, section 5): `idk.jobs` in Postgres. Every function takes the
 * caller's transaction, so enqueueing commits with the write that caused it, under the caller's
 * role. A lease is fenced: each lease increments the fence, and only the holder of the current,
 * unexpired lease may complete or fail the job. A stale fence writes nothing. A request lifetime
 * is never a lease.
 */

export interface JobOwner {
  readonly kind: 'person' | 'worker';
  readonly id: string;
}

export interface EnqueueInput {
  readonly kind: string;
  /** Unique per kind, for ever: enqueueing the same key twice gives the first job back. */
  readonly dedupeKey: string;
  readonly payload: Readonly<Record<string, unknown>>;
  /** Whose identity and access the job acts with. A job never reads "the current user". */
  readonly owner: JobOwner;
  readonly runAt?: number;
  readonly maxAttempts?: number;
}

export interface Lease {
  readonly id: string;
  readonly kind: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly owner: JobOwner | null;
  readonly holder: string;
  readonly fence: number;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly leaseUntil: number;
}

export type FailResult = 'retry' | 'dead' | 'stale';

export interface QueueOptions {
  readonly clock: () => number;
  /** How long a lease lasts. Longer than any one job's work. */
  readonly leaseMs?: number;
  readonly backoffBaseMs?: number;
  readonly backoffMaxMs?: number;
}

const KIND = /^[a-z0-9]+([.-][a-z0-9]+)*$/;

interface JobRow {
  id: string;
  kind: string;
  payload: Record<string, unknown>;
  owner_kind: 'person' | 'worker' | null;
  owner_id: string | null;
  lease_holder: string;
  fence: string | number;
  attempts: number;
  max_attempts: number;
  lease_until: string | Date;
}

const at = (ms: number) => new Date(ms).toISOString();
const ms = (value: string | Date) => (value instanceof Date ? value.getTime() : Date.parse(value));

export class JobQueue {
  readonly #clock: () => number;
  readonly #leaseMs: number;
  readonly #baseMs: number;
  readonly #maxMs: number;

  constructor(options: QueueOptions) {
    this.#clock = options.clock;
    this.#leaseMs = options.leaseMs ?? 5 * 60_000;
    this.#baseMs = options.backoffBaseMs ?? 30_000;
    this.#maxMs = options.backoffMaxMs ?? 3_600_000;
  }

  now(): number {
    return this.#clock();
  }

  /** Adds a job, or returns the one already queued under the same kind and key. */
  async enqueue(tx: Queryable, input: EnqueueInput): Promise<{ id: string; created: boolean }> {
    if (!KIND.test(input.kind)) throw new Error('A job kind is lower case words joined by dots or dashes.');
    if (input.dedupeKey === '' || input.dedupeKey.length > 300) throw new Error('A job needs a dedupe key.');
    const now = this.#clock();
    const inserted = await tx.query<{ id: string }>(
      `INSERT INTO idk.jobs (id, kind, dedupe_key, payload, run_at, max_attempts, owner_kind, owner_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, $5::timestamptz, $6, $7, $8, $9::timestamptz, $9::timestamptz)
       ON CONFLICT (kind, dedupe_key) DO NOTHING RETURNING id`,
      [randomUUID(), input.kind, input.dedupeKey, JSON.stringify(input.payload), at(input.runAt ?? now),
        input.maxAttempts ?? 8, input.owner.kind, input.owner.id, at(now)],
    );
    const id = inserted.rows[0]?.id;
    if (id !== undefined) return { id, created: true };
    const existing = await tx.query<{ id: string }>(
      'SELECT id FROM idk.jobs WHERE kind = $1 AND dedupe_key = $2', [input.kind, input.dedupeKey]);
    const found = existing.rows[0]?.id;
    if (found === undefined) throw new Error('A job with this key exists but is not visible to this caller.');
    return { id: found, created: false };
  }

  /**
   * Leases up to `limit` due jobs of the given kinds to `holder`. A job whose lease expired with
   * its attempts used up goes to the dead letters instead of running again.
   */
  async lease(tx: Queryable, input: { kinds: readonly string[]; holder: string; limit: number }): Promise<Lease[]> {
    const now = this.#clock();
    const limit = Math.max(1, Math.min(50, Math.floor(input.limit)));
    await tx.query(
      `UPDATE idk.jobs SET state = 'dead', lease_holder = NULL, lease_until = NULL,
         last_error = coalesce(last_error, 'lease expired with no attempts left'), payload = ${FORGET_TEXT},
         updated_at = $2::timestamptz
       WHERE kind = ANY ($1::text[]) AND state = 'running' AND lease_until < $2::timestamptz AND attempts >= max_attempts`,
      [input.kinds, at(now)],
    );
    const leased = await tx.query<JobRow & { run_at: string | Date; created_at: string | Date }>(
      `WITH due AS (
         SELECT id FROM idk.jobs
         WHERE kind = ANY ($1::text[])
           AND ((state = 'queued' AND run_at <= $2::timestamptz) OR (state = 'running' AND lease_until < $2::timestamptz))
         ORDER BY run_at, id
         LIMIT $3
         FOR UPDATE SKIP LOCKED)
       UPDATE idk.jobs j SET state = 'running', lease_holder = $4, lease_until = $5::timestamptz,
         fence = j.fence + 1, attempts = j.attempts + 1, updated_at = $2::timestamptz
       FROM due WHERE j.id = due.id
       RETURNING j.id, j.kind, j.payload, j.owner_kind, j.owner_id, j.lease_holder, j.fence, j.attempts,
         j.max_attempts, j.lease_until, j.run_at, j.created_at`,
      [input.kinds, at(now), limit, input.holder, at(now + this.#leaseMs)],
    );
    // Run in the order they were due, then made: a follow-up written after another is sent after it.
    const order = (row: { run_at: string | Date; created_at: string | Date; id: string }) => [ms(row.run_at), ms(row.created_at), row.id] as const;
    const rows = [...leased.rows].sort((a, b) => {
      const [x, y] = [order(a), order(b)];
      return x[0] - y[0] || x[1] - y[1] || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0);
    });
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      payload: row.payload,
      owner: row.owner_kind !== null && row.owner_id !== null ? { kind: row.owner_kind, id: row.owner_id } : null,
      holder: row.lease_holder,
      fence: Number(row.fence),
      attempts: row.attempts,
      maxAttempts: row.max_attempts,
      leaseUntil: ms(row.lease_until),
    }));
  }

  /**
   * Hands a leased job back unrun: due again at once, and the attempt its lease took given back,
   * so a job set aside is never dead-lettered for attempts it did not make. False, and nothing
   * written, unless this is the current lease.
   */
  async release(tx: Queryable, lease: { id: string; fence: number; holder: string }): Promise<boolean> {
    const now = this.#clock();
    const result = await tx.query(
      `UPDATE idk.jobs SET state = 'queued', lease_holder = NULL, lease_until = NULL,
         attempts = greatest(attempts - 1, 0), updated_at = $4::timestamptz
       WHERE id = $1 AND fence = $2 AND lease_holder = $3 AND state = 'running'`,
      [lease.id, lease.fence, lease.holder, at(now)],
    );
    return result.rowCount === 1;
  }

  /** Marks the job done. False, and nothing written, unless this is the current unexpired lease. */
  async complete(tx: Queryable, lease: { id: string; fence: number; holder: string }): Promise<boolean> {
    const now = this.#clock();
    const result = await tx.query(
      `UPDATE idk.jobs SET state = 'done', lease_holder = NULL, lease_until = NULL, last_error = NULL,
         payload = ${FORGET_TEXT}, updated_at = $4::timestamptz
       WHERE id = $1 AND fence = $2 AND lease_holder = $3 AND state = 'running' AND lease_until > $4::timestamptz`,
      [lease.id, lease.fence, lease.holder, at(now)],
    );
    return result.rowCount === 1;
  }

  /**
   * Records a failure. Retryable failures wait with capped exponential backoff until the attempts
   * are used up, then go to the dead letters. `stale` means this lease no longer holds the job.
   */
  async fail(tx: Queryable, lease: { id: string; fence: number; holder: string },
    error: string, options: { retryable: boolean } = { retryable: true }): Promise<FailResult> {
    const now = this.#clock();
    const current = await tx.query<{ attempts: number; max_attempts: number }>(
      `SELECT attempts, max_attempts FROM idk.jobs
       WHERE id = $1 AND fence = $2 AND lease_holder = $3 AND state = 'running' AND lease_until > $4::timestamptz
       FOR UPDATE`,
      [lease.id, lease.fence, lease.holder, at(now)],
    );
    const row = current.rows[0];
    if (row === undefined) return 'stale';
    const dead = !options.retryable || row.attempts >= row.max_attempts;
    await tx.query(
      `UPDATE idk.jobs SET state = $2, run_at = $3::timestamptz, lease_holder = NULL, lease_until = NULL,
         last_error = $4, updated_at = $5::timestamptz,
         payload = CASE WHEN $2 = 'dead' THEN ${FORGET_TEXT} ELSE payload END
       WHERE id = $1`,
      [lease.id, dead ? 'dead' : 'queued', at(now + backoffMs(row.attempts, this.#baseMs, this.#maxMs)),
        error.slice(0, 500), at(now)],
    );
    return dead ? 'dead' : 'retry';
  }

  /** Cancels every live job about one question. Run in the asker's transaction when they take it back. */
  async cancelForCase(tx: Queryable, caseId: string): Promise<number> {
    const result = await tx.query(
      `UPDATE idk.jobs SET state = 'cancelled', lease_holder = NULL, lease_until = NULL,
         last_error = 'the question was taken back', payload = ${FORGET_TEXT}, updated_at = $2::timestamptz
       WHERE payload->>'caseId' = $1 AND state IN ('queued', 'running')`,
      [caseId, at(this.#clock())],
    );
    return result.rowCount;
  }

  /** Queue depth, lag and dead letters, per kind. Counts only. */
  async health(tx: Queryable): Promise<{ kind: string; queued: number; running: number; dead: number; lagSeconds: number }[]> {
    const now = this.#clock();
    const rows = await tx.query<{ kind: string; queued: string; running: string; dead: string; oldest: string | Date | null }>(
      `SELECT kind,
         count(*) FILTER (WHERE state = 'queued') AS queued,
         count(*) FILTER (WHERE state = 'running') AS running,
         count(*) FILTER (WHERE state = 'dead') AS dead,
         min(run_at) FILTER (WHERE state = 'queued' AND run_at <= $1::timestamptz) AS oldest
       FROM idk.jobs GROUP BY kind ORDER BY kind`,
      [at(now)],
    );
    return rows.rows.map((row) => ({
      kind: row.kind,
      queued: Number(row.queued),
      running: Number(row.running),
      dead: Number(row.dead),
      lagSeconds: row.oldest === null ? 0 : Math.max(0, Math.round((now - ms(row.oldest)) / 1000)),
    }));
  }
}
