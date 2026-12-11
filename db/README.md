# The idk Postgres schema

Migrations, applied in order, once each. 0001 to 0003 are Sol's foundations; 0004 reconciles
them with the gold-stamped design; 0005 adds the runtime roles and row policies; 0009 adds what the
stewardship runtime needs (cancelled jobs, the asker cancelling their own jobs, the outbox's state,
the receipt's shared counts, the 30 s / 5 s activity cap); 0010 reconciles stewardship with the
founder's decisions #57 to #64 (resolutions, submissions kept until withdrawn, operator answers,
the chat outbox, the source registry's details); 0011 records the access policy's grants; 0013
seals private content (the expand step of application-level encryption: sealed columns, `key_id`,
and a guard that refuses plaintext while `idk.sealing_policy` requires sealing; the contract step
that drops the plaintext columns is a later migration); 0017 moves idk's person sessions into
Postgres (`idk.sessions`, reached only by exact key hash through SECURITY DEFINER functions, values
sealed, purged by `idk_system`) and adds the names directory (`idk.people`, each person writes their
own row; others' names only through `idk.people_named`); 0019 stores the operator's model key (`idk.model_credential`, sealed, forced row security: the operator path writes it as a person and cannot read it back, only the answering runtime reads it) and lets the operator path arm or disarm the `model-calls` switch, with audit rows by trigger. See
[ADR 0019](../docs/adr/0019-idk-application-runtime.md).

## Where they run

- **Tests:** every `pnpm run test` applies all of them to an in-process PGlite database
  (`src/adapters/postgres/pglite-database.ts`) and checks the policies under the real roles. No
  network. PGlite is a newer Postgres than Supabase's 17, so migrations use nothing newer than 17.
- **Optional local cluster:** `sh db/check-local.sh` with PostgreSQL 17 tools installed runs the
  same files plus `tests/schema.synthetic.sql` on a socket-only throwaway cluster.
- **Hosted:** the `idk` schema inside the Supabase project `shared-apps-favor-church` (the
  founder's decision, ADR 0019). `IDK_DATABASE_MIGRATOR_URL=... pnpm run db:migrate --dry-run`, then
  without `--dry-run`. The runner refuses a migration whose text changed after it was applied.

## Provisioning the shared project (owner of `shared-apps-favor-church`, once)

1. Read back first: region, Postgres version, disk used and free, connection limit, backup
   schedule, and that no schema named `idk`, `idk_migrations` or role named `idk_*` exists.
2. As the project administrator, create `idk_migrator` (LOGIN, `NOSUPERUSER NOCREATEROLE
   BYPASSRLS`, `CREATE` on the database, not a member of `postgres`, `service_role`,
   `authenticated` or `anon`) and the three runtime roles `idk_app`, `idk_worker`, `idk_system`
   (NOLOGIN, `NOINHERIT`, never `BYPASSRLS`). The migrator bypasses row security because forced
   RLS binds a table's owner too, and migrations insert configuration rows (0011) and check data
   (0013); the runtime roles never bypass it. Tests migrate the same way.
3. Run the migrations as `idk_migrator`. 0005 creates `idk_app` and `idk_worker` as NOLOGIN.
4. Give each a login password from the secret store: `ALTER ROLE idk_app LOGIN PASSWORD ...`.
   Set `IDK_DATABASE_APP_URL` and `IDK_DATABASE_WORKER_URL` (transaction pooler, port 6543) on the
   Vercel preview target only. Never set the migrator URL on Vercel.
5. Confirm from each login that it cannot read any other schema in the project.

## Rules

Forward-fix with a new migration. Never edit an applied one. Never restore the whole Supabase
project to recover idk: other apps live there. Recover the `idk` schema from its own logical dump
(see `docs/operations/idk-runbook.md`).
