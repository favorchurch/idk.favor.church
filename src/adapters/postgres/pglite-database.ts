import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { applyScope, type ActorScope, type Database, type Queryable } from '../../ports/idk/database.js';

const MIGRATIONS = fileURLToPath(new URL('../../../db/migrations/', import.meta.url));

export function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();
}

const ROLE: Record<ActorScope['role'], string | null> = { app: 'idk_app', worker: 'idk_worker', system: 'idk_system' };

/**
 * In-process PostgreSQL for tests and local runs: the real migrations, the real roles and row
 * policies, no network. A transaction switches to the scope's role with SET LOCAL ROLE, which is
 * how a test proves a policy holds. PGlite is newer than Supabase's Postgres 17; the migrations
 * stay within 17.
 */
export class PgliteDatabase implements Database {
  #queue: Promise<unknown> = Promise.resolve();

  private constructor(readonly pglite: PGlite) {}

  static async create(options: { readonly upTo?: string } = {}): Promise<PgliteDatabase> {
    const pglite = new PGlite();
    // Mirror provisioning (db/README.md): the administrator creates the roles, and the migrations
    // run as idk_migrator, a non-superuser owner that bypasses row security for trusted migration
    // data changes. A migration that only works as superuser fails here, as it would on Supabase.
    await pglite.exec(`
      CREATE ROLE idk_migrator NOSUPERUSER NOCREATEROLE BYPASSRLS;
      CREATE ROLE idk_app NOLOGIN NOINHERIT;
      CREATE ROLE idk_worker NOLOGIN NOINHERIT;
      CREATE ROLE idk_system NOLOGIN NOINHERIT;
      DO $$ BEGIN EXECUTE format('GRANT CREATE ON DATABASE %I TO idk_migrator', current_database()); END $$;
      SET ROLE idk_migrator;`);
    // The restore drill (db/restore-drill.sh) can hand the tests a schema restored from a dump in
    // place of the migrations, so the whole suite checks the restored copy. Tests and local runs only.
    const restored = options.upTo === undefined ? process.env['IDK_TEST_SCHEMA_SQL'] : undefined;
    if (restored !== undefined && restored !== '') {
      await pglite.exec(readFileSync(restored, 'utf8'));
      // A dump empties search_path for the session; the service expects the default back.
      await pglite.exec('RESET ALL; SET ROLE idk_migrator;');
    } else {
      for (const name of migrationFiles()) {
        if (options.upTo !== undefined && name > options.upTo) break;
        await pglite.exec(readFileSync(join(MIGRATIONS, name), 'utf8'));
      }
    }
    await pglite.exec('RESET ROLE;');
    return new PgliteDatabase(pglite);
  }

  /** Superuser access for fixtures. Never used by the service. */
  async admin<R = Record<string, unknown>>(text: string, params: readonly unknown[] = []): Promise<R[]> {
    const result = await this.pglite.query<R>(text, [...params]);
    return result.rows;
  }

  transaction<T>(scope: ActorScope, work: (tx: Queryable) => Promise<T>): Promise<T> {
    // PGlite is one connection; queue transactions so concurrent callers do not interleave.
    const run = this.#queue.then(() => this.pglite.transaction(async (raw) => {
      const tx: Queryable = {
        async query(text, params) {
          const result = await raw.query(text, params === undefined ? [] : [...params]);
          // PGlite reports affectedRows 0 for a SELECT; a statement that returns columns counts its rows.
          const rowCount = result.fields.length > 0 ? result.rows.length : (result.affectedRows ?? 0);
          return { rows: result.rows as never[], rowCount };
        },
      };
      const role = ROLE[scope.role];
      if (role !== null) await raw.query(`SET LOCAL ROLE ${role}`);
      await applyScope(tx, scope);
      return work(tx);
    }));
    this.#queue = run.catch(() => undefined);
    return run as Promise<T>;
  }

  async close(): Promise<void> {
    await this.pglite.close();
  }
}
