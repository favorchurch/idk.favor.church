import { randomUUID } from 'node:crypto';
import type { ActorScope, Database } from '../../../ports/idk/database.js';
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
}

/** One bounded batch of something scheduled. The internal cron route runs these by name. */
export type Batch = () => Promise<Readonly<Record<string, unknown>>>;

export interface JobRunnerOptions {
  readonly db: Database;
  readonly queue: JobQueue;
  /** The scope the runner leases and settles jobs under. Never a person's. */
  readonly scope: ActorScope;
  readonly batchSize?: number;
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
    const leases = await db.transaction(scope, (tx) => queue.lease(tx, { kinds: [kind], holder, limit }));
    let done = 0;
    let retried = 0;
    let dead = 0;
    let stale = 0;
    for (const lease of leases) {
      try {
        await handler(lease);
        const ok = await db.transaction(scope, (tx) => queue.complete(tx, lease));
        if (ok) done += 1; else stale += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'failed';
        const result = await db.transaction(scope, (tx) =>
          queue.fail(tx, lease, message, { retryable: !(error instanceof PermanentJobError) }));
        if (result === 'retry') retried += 1; else if (result === 'dead') dead += 1; else stale += 1;
      }
    }
    return { kind, leased: leases.length, done, retried, dead, stale };
  }

  /** The registered kinds as named batches, for the internal cron route. */
  batches(): Record<string, Batch> {
    return Object.fromEntries(this.kinds().map((kind) => [kind, async () => ({ ...(await this.runBatch(kind)) })]));
  }
}
