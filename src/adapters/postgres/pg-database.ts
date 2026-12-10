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
}

/** Drops `sslmode` and friends from a URL so the explicit, verifying TLS settings below win. */
export function withoutSslParameters(url: string): string {
  const parsed = new URL(url);
  for (const name of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']) parsed.searchParams.delete(name);
  return parsed.toString();
}

export class PgDatabase implements Database {
  readonly #pools = new Map<ActorScope['role'], pg.Pool>();

  constructor(options: PgDatabaseOptions) {
    for (const [role, url] of Object.entries(options.urls) as [ActorScope['role'], string | undefined][]) {
      if (url === undefined || url === '') continue;
      this.#pools.set(role, new pg.Pool({
        connectionString: options.ca === undefined ? url : withoutSslParameters(url),
        ...(options.ca === undefined ? {} : { ssl: { ca: options.ca, rejectUnauthorized: true } }),
        max: options.maxPerRole ?? 3,
        idleTimeoutMillis: 10_000,
        connectionTimeoutMillis: 5_000,
        statement_timeout: 15_000,
        application_name: `idk-${role}`,
      }));
    }
  }

  async transaction<T>(scope: ActorScope, work: (tx: Queryable) => Promise<T>): Promise<T> {
    const pool = this.#pools.get(scope.role);
    if (pool === undefined) throw new Error(`No database connection is configured for the ${scope.role} role.`);
    const client = await pool.connect();
    const tx: Queryable = {
      async query(text, params) {
        const result = await client.query({ text, values: params === undefined ? [] : [...params] });
        return { rows: result.rows, rowCount: result.rowCount ?? 0 };
      },
    };
    try {
      await client.query('BEGIN');
      await applyScope(tx, scope);
      const value = await work(tx);
      await client.query('COMMIT');
      return value;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await Promise.all([...this.#pools.values()].map((pool) => pool.end()));
  }
}
