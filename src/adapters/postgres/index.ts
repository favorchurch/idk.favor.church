// The PGlite binding is imported by tests directly from './pglite-database.js'; it is a dev tool
// and is not exported here so the deployed bundle never loads it.
export { PgDatabase, type PgDatabaseOptions } from './pg-database.js';
export { PostgresCapabilityGrants } from './identity-grants.js';
