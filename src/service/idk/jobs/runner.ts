import { randomUUID } from 'node:crypto';
import type { ActorScope, Database, Queryable } from '../../../ports/idk/database.js';
import type { JobQueue, Lease } from './queue.js';

/** Thrown by a handler for a failure that will not get better by trying again. */
export class PermanentJobError extends Error {
  override readonly name = 'PermanentJobError';
}

/**
 * Runs one leased job. It opens its own transactions, under the job owner's identity where the
 * job acts for a person. Returning means done; throwing means failed (retried unless permanent).
 */
export type JobHandler = (lease: Lease) => Promise<void>;

export interface BatchSummary {
  readonly kind: string;
  readonly leased: number;
  readonly done: number;
  readonly retried: number;
  readonly dead: number;
  /** Lost the lease before finishing: another runner holds the job now. Nothing was written. */
  readonly stale: number;
  /** Ran, but its outcome could not be written. The job runs again once its lease ends. */
  readonly unrecorded: number;
  /** Not started: the batch ran so long that too little of the lease was left. It runs again once its lease ends. */
  readonly deferred: number;
  /** Nothing was leased because the runner's work is switched off. The jobs wait, attempts unspent. */
  readonly paused: boolean;
}

/**
 * A job is started only with at least this much of its lease left. The batch shares one lease, so
 * a slow batch could otherwise start a job after its lease ran out, while the next run leases it too.
 */
const MIN_LEASE_LEFT_MS = 30_000;

/** One bounded batch of something scheduled. The internal cron route runs these by name. */
export type Batch = () => Promise<Readonly<Record<string, unknown>>>;

export interface JobRunnerOptions {
  readonly db: Database;
  readonly queue: JobQueue;
  /** The scope the runner leases and settles jobs under. Never a person's. */
  readonly scope: ActorScope;
  readonly batchSize?: number;
  /**
   * Whether this runner's work is switched off. Read in the transaction that would lease, so nothing
   * starts once the switch is engaged, and the queued jobs keep their attempts for when it is let go.
   */
  readonly paused?: (tx: Queryable) => Promise<boolean>;
}

/**
 * Leases a bounded batch of one job kind and runs each job. Work survives a restart: a job whose
 * runner died is leased again when its lease expires, with a new fence, so the old runner's late
 * completion writes nothing.
 */
export class JobRunner {
  readonly #handlers = new Map<string, JobHandler>();

  constructor(private readonly options: JobRunnerOptions) {}

  register(kind: string, handler: JobHandler): this {
    this.#handlers.set(kind, handler);
    return this;
  }

  kinds(): string[] {
    return [...this.#handlers.keys()];
  }

  async runBatch(kind: string, limit = this.options.batchSize ?? 10): Promise<BatchSummary> {
    const handler = this.#handlers.get(kind);
    if (handler === undefined) throw new Error(`No handler is registered for jobs of kind ${kind}.`);
    const holder = `runner:${randomUUID()}`;
    const { db, queue, scope } = this.options;
    const { paused } = this.options;
    const leases = await db.transaction(scope, async (tx) =>
      paused !== undefined && await paused(tx) ? null : queue.lease(tx, { kinds: [kind], holder, limit }));
    if (leases === null) return { kind, leased: 0, done: 0, retried: 0, dead: 0, stale: 0, unrecorded: 0, deferred: 0, paused: true };
    let done = 0;
    let retried = 0;
    let dead = 0;
    let stale = 0;
    let unrecorded = 0;
    let deferred = 0;
    for (const lease of leases) {
      if (lease.leaseUntil - queue.now() < MIN_LEASE_LEFT_MS) {
        deferred += 1;
        // Handed back unrun, so it does not wait out the lease or lose an attempt it never made.
        // If that cannot be written, the lease ends on its own as before.
        await db.transaction(scope, (tx) => queue.release(tx, lease)).catch(() => false);
        continue;
      }
      let failure: unknown = null;
      try {
        await handler(lease);
      } catch (error) {
        failure = error;
      }
      // Recording the outcome is apart from the work: a job that did its work is never marked failed
      // because the record of it could not be written, and one record that fails leaves the rest of the
      // batch to run. A lease whose outcome was not written runs again when its lease ends.
      try {
        if (failure === null) {
          const ok = await db.transaction(scope, (tx) => queue.complete(tx, lease));
          if (ok) done += 1; else stale += 1;
        } else {
          const message = failure instanceof Error ? failure.message : 'failed';
          const result = await db.transaction(scope, (tx) =>
            queue.fail(tx, lease, message, { retryable: !(failure instanceof PermanentJobError) }));
          if (result === 'retry') retried += 1; else if (result === 'dead') dead += 1; else stale += 1;
        }
      } catch {
        unrecorded += 1;
      }
    }
    return { kind, leased: leases.length, done, retried, dead, stale, unrecorded, deferred, paused: false };
  }

  /** The registered kinds as named batches, for the internal cron route. */
  batches(): Record<string, Batch> {
    return Object.fromEntries(this.kinds().map((kind) => [kind, async () => ({ ...(await this.runBatch(kind)) })]));
  }
}
