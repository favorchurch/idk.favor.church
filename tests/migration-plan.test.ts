import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain ES module script with no type declarations
import * as plan from '../scripts/migration-plan.mjs';

const { inOneTransaction } = plan as { inOneTransaction: (text: string) => string | null };
const dir = new URL('../db/migrations/', import.meta.url);
const files = readdirSync(dir).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();

describe('running a migration with its record in one transaction', () => {
  it('takes the file’s own BEGIN and COMMIT off, and leaves a function body’s BEGIN and END alone', () => {
    const fn = 'CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$\nBEGIN\n  NULL;\nEND;\n$$;';
    expect(inOneTransaction(`-- synthetic\nBEGIN;\nCREATE TABLE t (a int);\n${fn}\nCOMMIT;\n`))
      .toBe(`CREATE TABLE t (a int);\n${fn}`);
    expect(inOneTransaction('REVOKE SELECT ON t FROM someone;\n')).toBe('REVOKE SELECT ON t FROM someone;\n');
  });

  it('leaves alone a file it cannot put in one transaction with its record', () => {
    expect(inOneTransaction('BEGIN;\nCREATE TABLE a (x int);\nCOMMIT;\nBEGIN;\nCREATE TABLE b (x int);\nCOMMIT;\n')).toBeNull();
    expect(inOneTransaction('CREATE TABLE a (x int);\nBEGIN;\nCREATE TABLE b (x int);\nCOMMIT;\n')).toBeNull();
    expect(inOneTransaction('CREATE INDEX CONCURRENTLY i ON a (x);\n')).toBeNull();
    expect(inOneTransaction('BEGIN;\nCREATE FUNCTION f() RETURNS int LANGUAGE sql AS $$ SELECT 1;\nCOMMIT;\n')).toBeNull();
  });

  it('applies every migration in the repository this way, each recorded with its changes', async () => {
    const db = new PGlite();
    await db.exec(`
      CREATE ROLE idk_migrator NOSUPERUSER NOCREATEROLE BYPASSRLS;
      CREATE ROLE idk_app NOLOGIN NOINHERIT;
      CREATE ROLE idk_worker NOLOGIN NOINHERIT;
      CREATE ROLE idk_system NOLOGIN NOINHERIT;
      DO $$ BEGIN EXECUTE format('GRANT CREATE ON DATABASE %I TO idk_migrator', current_database()); END $$;
      SET ROLE idk_migrator;
      CREATE SCHEMA idk_migrations;
      CREATE TABLE idk_migrations.applied (name text PRIMARY KEY, sha256 text NOT NULL)`);
    for (const name of files) {
      const body = inOneTransaction(readFileSync(new URL(name, dir), 'utf8'));
      expect(body, name).not.toBeNull();
      await db.exec(`BEGIN;\n${body ?? ''}\n;INSERT INTO idk_migrations.applied (name, sha256) VALUES ('${name}', 'synthetic');\nCOMMIT;`);
    }
    const recorded = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM idk_migrations.applied');
    expect(recorded.rows[0]?.n).toBe(files.length);
    await db.close();
  });
});
