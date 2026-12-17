#!/usr/bin/env node
// Applies db/migrations/*.sql in order, once each, recording them in idk_migrations.applied.
// Reads the migrator connection string from IDK_DATABASE_MIGRATOR_URL. Never prints it.
// Usage: node scripts/db-migrate.mjs [--dry-run]
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const dir = fileURLToPath(new URL('../db/migrations/', import.meta.url));
const url = process.env.IDK_DATABASE_MIGRATOR_URL;
if (!url) {
  console.error('IDK_DATABASE_MIGRATOR_URL is not set.');
  process.exit(2);
}
const dryRun = process.argv.includes('--dry-run');
// Migrations whose text was shortened after they were applied, with the checksum of the earlier text.
// Only for text with no effect on a current database. Everything else needs a new migration.
const EARLIER_TEXT = new Map([
  ['0011_capability_grants_proposed.sql', 'aa60f2c1cee8e6724845666f8d56836108322b7c9d5167739310635093f5d094'],
]);
// Verify the server fully against Supabase's pinned root CA (db/certs), never sslmode's defaults.
const ca = readFileSync(fileURLToPath(new URL('../db/certs/supabase-prod-ca-2021.crt', import.meta.url)), 'utf8');
const parsed = new URL(url);
for (const name of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']) parsed.searchParams.delete(name);
const client = new pg.Client({ connectionString: parsed.toString(), ssl: { ca, rejectUnauthorized: true }, application_name: 'idk-migrate' });
await client.connect();
try {
  await client.query(`CREATE SCHEMA IF NOT EXISTS idk_migrations;
    CREATE TABLE IF NOT EXISTS idk_migrations.applied (name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
  const applied = new Map((await client.query('SELECT name, sha256 FROM idk_migrations.applied')).rows.map((r) => [r.name, r.sha256]));
  for (const name of readdirSync(dir).filter((n) => /^\d{4}_.+\.sql$/.test(n)).sort()) {
    const text = readFileSync(join(dir, name), 'utf8');
    const sha = createHash('sha256').update(text).digest('hex');
    if (applied.has(name)) {
      if (applied.get(name) !== sha && applied.get(name) !== EARLIER_TEXT.get(name)) throw new Error(`${name} changed after it was applied. Write a new migration instead.`);
      continue;
    }
    console.log(`${dryRun ? 'would apply' : 'applying'} ${name}`);
    if (dryRun) continue;
    await client.query(text);
    await client.query('INSERT INTO idk_migrations.applied (name, sha256) VALUES ($1, $2)', [name, sha]);
  }
  console.log('Migrations are current.');
} finally {
  await client.end();
}
