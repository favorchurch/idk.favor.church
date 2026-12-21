import pg from 'pg';
import { applyScope, type ActorScope, type Database, type Queryable } from '../../ports/idk/database.js';

/**
 * Postgres over Supabase's transaction pooler (ADR 0019): one pool per role, each logging in as
 * that role, no prepared statements, short idle time. Connection strings come from the secret
 * store by name and are never logged.
 */
export interface PgDatabaseOptions {
  readonly urls: Partial<Record<ActorScope['role'], string>>;
  readonly maxPerRole?: number;
  /** PEM of the CA the server certificate must chain to. Verification is always full. */
  readonly ca?: string;
  /** Told when a connection drops on its own. Gets a fixed sentence, never the error or the address. */
  readonly onConnectionLost?: (message: string) => void;
}

/** Drops `sslmode` and friends from a URL so the explicit, verifying TLS settings below win. */
export function withoutSslParameters(url: string): string {
  const parsed = new URL(url);
  for (const name of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']) parsed.searchParams.delete(name);
  return parsed.toString();
}

/** BEGIN failed on a pooled connection: it was dead before the transaction started. */
class StaleConnection extends Error {
  constructor() {
    super('A pooled database connection was closed before the transaction began.');
  }
}

export class PgDatabase implements Database {
  readonly #pools = new Map<ActorScope['role'], pg.Pool>();
  readonly #lost: (error: Error) => void;

  constructor(options: PgDatabaseOptions) {
    const told = options.onConnectionLost ?? (() => undefined);
    // A connection the server or the pooler closes raises 'error' on the pool (idle) or the client
    // (checked out). Unheard, that event ends the process and every request on it. The pool drops
    // the closed connection by itself; a request using it fails on its own query.
    this.#lost = () => told('A database connection closed unexpectedly.');
    for (const [role, url] of Object.entries(options.urls) as [ActorScope['role'], string | undefined][]) {
      if (url === undefined || url === '') continue;
      const pool = new pg.Pool({
        connectionString: options.ca === undefined ? url : withoutSslParameters(url),
        ...(options.ca === undefined ? {} : { ssl: { ca: options.ca, rejectUnauthorized: true } }),
        max: options.maxPerRole ?? 3,
        idleTimeoutMillis: 10_000,
        connectionTimeoutMillis: 5_000,
        statement_timeout: 15_000,
        // A connection kept in the pool while a serverless instance sleeps can be dead when it
        // wakes. Keep-alive lets the operating system notice a silent drop instead of waiting.
        keepAlive: true,
        application_name: `idk-${role}`,
      });
      pool.on('error', this.#lost);
      this.#pools.set(role, pool);
    }
  }

  async transaction<T>(scope: ActorScope, work: (tx: Queryable) => Promise<T>): Promise<T> {
    const pool = this.#pools.get(scope.role);
    if (pool === undefined) throw new Error(`No database connection is configured for the ${scope.role} role.`);
    try {
      return await this.#run(pool, scope, work, true);
    } catch (error) {
      // The pooled connection was dead before anything was sent: once more, on a fresh one.
      if (!(error instanceof StaleConnection)) throw error;
      return this.#run(pool, scope, work, false);
    }
  }

  async #run<T>(pool: pg.Pool, scope: ActorScope, work: (tx: Queryable) => Promise<T>, firstTry: boolean): Promise<T> {
    const client = await pool.connect();
    client.on('error', this.#lost);
    let broken: Error | undefined;
    const tx: Queryable = {
      async query(text, params) {
        const result = await client.query({ text, values: params === undefined ? [] : [...params] });
        return { rows: result.rows, rowCount: result.rowCount ?? 0 };
      },
    };
    try {
      await client.query('BEGIN');
    } catch (error) {
      // Nothing of the transaction reached the server, so trying again cannot do anything twice.
      // The connection is not given back to the pool.
      client.removeListener('error', this.#lost);
      client.release(error instanceof Error ? error : new Error('BEGIN failed.'));
      if (firstTry) throw new StaleConnection();
      throw error;
    }
    try {
      await applyScope(tx, scope);
      const value = await work(tx);
      await client.query('COMMIT');
      return value;
    } catch (error) {
      // A connection that cannot even roll back is not given to the next transaction.
      await client.query('ROLLBACK').catch((failure: unknown) => {
        broken = failure instanceof Error ? failure : new Error('The rollback failed.');
      });
      throw error;
    } finally {
      client.removeListener('error', this.#lost);
      client.release(broken);
    }
  }

  async close(): Promise<void> {
    await Promise.all([...this.#pools.values()].map((pool) => pool.end()));
  }
}
