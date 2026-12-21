#!/usr/bin/env node
// Applies db/migrations/*.sql in order, once each, recording them in idk_migrations.applied.
// Reads the migrator connection string from IDK_DATABASE_MIGRATOR_URL. Never prints it.
// Usage: node scripts/db-migrate.mjs [--dry-run]
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { acceptsApplied } from './migration-checksums.mjs';
import { inOneTransaction } from './migration-plan.mjs';

const dir = fileURLToPath(new URL('../db/migrations/', import.meta.url));
const url = process.env.IDK_DATABASE_MIGRATOR_URL;
if (!url) {
  console.error('IDK_DATABASE_MIGRATOR_URL is not set.');
  process.exit(2);
}
const dryRun = process.argv.includes('--dry-run');
// Verify the server fully against Supabase's pinned root CA (db/certs), never sslmode's defaults.
const ca = readFileSync(fileURLToPath(new URL('../db/certs/supabase-prod-ca-2021.crt', import.meta.url)), 'utf8');
const parsed = new URL(url);
for (const name of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']) parsed.searchParams.delete(name);
const client = new pg.Client({ connectionString: parsed.toString(), ssl: { ca, rejectUnauthorized: true }, application_name: 'idk-migrate' });
await client.connect();
try {
  // One run at a time: a second run waits here, then sees what the first applied.
  await client.query(`SELECT pg_advisory_lock(hashtextextended('idk-migrations', 0))`);
  // A dry run changes nothing, not even the record table: a database never migrated has none yet.
  const recorded = dryRun
    ? (await client.query(`SELECT to_regclass('idk_migrations.applied') IS NOT NULL AS present`)).rows[0].present
    : true;
  if (!dryRun) {
    await client.query(`CREATE SCHEMA IF NOT EXISTS idk_migrations;
      CREATE TABLE IF NOT EXISTS idk_migrations.applied (name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
  }
  const applied = new Map(recorded
    ? (await client.query('SELECT name, sha256 FROM idk_migrations.applied')).rows.map((r) => [r.name, r.sha256])
    : []);
  for (const name of readdirSync(dir).filter((n) => /^\d{4}_.+\.sql$/.test(n)).sort()) {
    const text = readFileSync(join(dir, name), 'utf8');
    const sha = createHash('sha256').update(text).digest('hex');
    if (applied.has(name)) {
      if (!acceptsApplied(name, applied.get(name), sha)) throw new Error(`${name} changed after it was applied. Write a new migration instead.`);
      continue;
    }
    console.log(`${dryRun ? 'would apply' : 'applying'} ${name}`);
    if (dryRun) continue;
    const body = inOneTransaction(text);
    if (body === null) {
      // Not one transaction (or cannot be in one): applied as written, then recorded.
      await client.query(text);
      await client.query('INSERT INTO idk_migrations.applied (name, sha256) VALUES ($1, $2)', [name, sha]);
      continue;
    }
    // The changes and their record commit together, so a run that stops halfway never applies a
    // migration it did not record.
    await client.query('BEGIN');
    try {
      await client.query(body);
      await client.query('INSERT INTO idk_migrations.applied (name, sha256) VALUES ($1, $2)', [name, sha]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }
  console.log(dryRun ? 'Dry run: nothing was changed.' : 'Migrations are current.');
} finally {
  await client.end();
}
