#!/bin/sh
# idk logical backup and restore drill (issue #66). Disposable clusters on private Unix sockets,
# synthetic data only, no TCP, no hosted URL. Measures dump time and size, restore time (RTO for
# this data size) and verifies the restore: row counts, migrations ledger, row policies.
# Usage: sh db/restore-drill.sh [people] [messages-per-person]
set -eu
cd "$(dirname "$0")"
bin=${PG_BIN_DIR:-$(pg_config --bindir)}
people=${1:-500}
per=${2:-120}
temp=$(mktemp -d /tmp/idk-drill.XXXXXX)
stop() { for c in source target; do "$bin/pg_ctl" -D "$temp/$c" -m immediate stop >/dev/null 2>&1 || :; done; rm -rf "$temp"; }
trap stop EXIT
export LC_ALL=C
start() {
  "$bin/initdb" -D "$temp/$1" -U idk_drill_admin -A trust --no-instructions >/dev/null
  "$bin/pg_ctl" -D "$temp/$1" -l "$temp/$1.log" -o "-c listen_addresses='' -k $temp -p $2" -w start >/dev/null
}
psql_on() { port=$1; shift; env -i PATH="$PATH" "$bin/psql" -X -w -h "$temp" -p "$port" -U idk_drill_admin -d postgres -q -v ON_ERROR_STOP=1 "$@"; }
now_ms() { python3 -c 'import time; print(int(time.time()*1000))'; }

start source 55441
# Migrations as scripts/db-migrate.mjs applies them, with its ledger, so the restore can be checked
# against what a later migration run expects to find.
psql_on 55441 -c "CREATE SCHEMA idk_migrations; CREATE TABLE idk_migrations.applied (name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());"
migrations=0
for m in migrations/*.sql; do
  psql_on 55441 -f "$m"
  psql_on 55441 -c "INSERT INTO idk_migrations.applied (name, sha256) VALUES ('$(basename "$m")', '$(sha256sum "$m" | cut -d' ' -f1)')"
  migrations=$((migrations + 1))
done
psql_on 55441 -c "CREATE FUNCTION public.gen_random_bytes_drill(n int) RETURNS bytea LANGUAGE sql AS \$\$ SELECT decode(repeat(md5(random()::text), greatest(1, n / 16)), 'hex') \$\$;"
# Synthetic data at the planning model's scale: conversations with messages, articles with
# revisions, and questions sent to B3 (sealed parts are random bytes: nothing real is in them).
psql_on 55441 <<SQL
INSERT INTO idk.taxonomy_nodes (id, kind, name) VALUES ('drill', 'category', 'Drill');
INSERT INTO idk.articles (id, slug, category, section, node_id, audiences, campuses)
  SELECT gen_random_uuid(), 'drill-' || g, 'drill', 'drill', 'drill', ARRAY['staff'], ARRAY['MNL'] FROM generate_series(1, 2000) g;
INSERT INTO idk.revisions (article_id, id, title, schema_version, blocks, author_kind, author_id, created_at, version)
  SELECT a.id, gen_random_uuid(), 'Synthetic article', 1,
    jsonb_build_array(jsonb_build_object('t', 'p', 'text', repeat('synthetic text ', 600))), 'worker', 'b3', now(), v
  FROM idk.articles a, generate_series(1, 6) v;
INSERT INTO idk.conversations (owner_id, id, title_enc, key_id, updated_at)
  SELECT 'person:drill:' || p, gen_random_uuid(), gen_random_bytes_drill(48 + c), 'drill', now()
  FROM generate_series(1, $people) p, generate_series(0, 9) c;
INSERT INTO idk.messages (owner_id, conversation_id, id, role, body_enc, key_id, sent_at)
  SELECT c.owner_id, c.id, gen_random_uuid(), CASE WHEN m % 2 = 0 THEN 'person' ELSE 'assistant' END,
    gen_random_bytes_drill(1440), 'drill', now()
  FROM idk.conversations c, generate_series(1, $per / 10) m;
INSERT INTO idk.gap_receipts (id, owner_id, conversation_id, sent_at, shared, shared_description, question_enc, key_id, digest, updated_at)
  SELECT gen_random_uuid(), c.owner_id, c.id, now(), 'summary', 'A synthetic summary', gen_random_bytes_drill(200), 'drill',
    encode(sha256(c.id::text::bytea), 'hex'), now()
  FROM idk.conversations c WHERE octet_length(c.title_enc) = 48;
INSERT INTO idk.gap_cases (id, receipt_id, payload_enc, key_id, created_at, updated_at)
  SELECT gen_random_uuid(), r.id, gen_random_bytes_drill(2000), 'drill', now(), now() FROM idk.gap_receipts r;
SQL
psql_on 55441 -c "DROP FUNCTION public.gen_random_bytes_drill(int);"
counts() { psql_on "$1" -At -c "SELECT (SELECT count(*) FROM idk.messages) || ' ' || (SELECT count(*) FROM idk.revisions) || ' ' || (SELECT count(*) FROM idk.conversations) || ' ' || (SELECT count(*) FROM idk.gap_cases)"; }
before=$(counts 55441)
size=$(psql_on 55441 -At -c "SELECT pg_size_pretty(sum(pg_total_relation_size(c.oid))) FROM pg_class c WHERE c.relnamespace = 'idk'::regnamespace")

t0=$(now_ms)
# The migration ledger lives in its own schema: a dump of idk alone would leave the restored copy
# looking never migrated, and the next migration run would try to apply everything again.
"$bin/pg_dump" -h "$temp" -p 55441 -U idk_drill_admin -d postgres --schema=idk --schema=idk_migrations --format=custom --no-owner -f "$temp/idk.dump"
t1=$(now_ms)

start target 55442
# Roles are cluster-wide and not in a schema dump: the target gets them first, as provisioning does.
psql_on 55442 -c "CREATE ROLE idk_app NOLOGIN NOINHERIT; CREATE ROLE idk_worker NOLOGIN NOINHERIT; CREATE ROLE idk_system NOLOGIN NOINHERIT;"
t2=$(now_ms)
"$bin/pg_restore" -h "$temp" -p 55442 -U idk_drill_admin -d postgres --no-owner --exit-on-error "$temp/idk.dump"
t3=$(now_ms)
after=$(counts 55442)
[ "$before" = "$after" ] || { echo "Restore mismatch: before $before, after $after"; exit 1; }
# The restored schema is the migrated one: every table, column, constraint, index, policy, function,
# trigger and grant, by name and kind. Expression text is left out: restoring re-reads it, and
# PostgreSQL then prints the same condition with different brackets.
shape() {
  psql_on "$1" -At <<'SQL'
SELECT 'column ' || table_schema || '.' || table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '')
  FROM information_schema.columns WHERE table_schema IN ('idk', 'idk_migrations')
UNION ALL SELECT 'constraint ' || conrelid::regclass || ' ' || conname || ' ' || contype::text || ' ' || convalidated
  FROM pg_constraint WHERE connamespace IN ('idk'::regnamespace, 'idk_migrations'::regnamespace)
UNION ALL SELECT 'index ' || schemaname || '.' || indexname FROM pg_indexes WHERE schemaname IN ('idk', 'idk_migrations')
UNION ALL SELECT 'policy ' || schemaname || '.' || tablename || ' ' || policyname || ' ' || cmd || ' ' || array_to_string(roles, ',')
  FROM pg_policies WHERE schemaname = 'idk'
UNION ALL SELECT 'rls ' || oid::regclass || ' ' || relrowsecurity || ' ' || relforcerowsecurity
  FROM pg_class WHERE relnamespace = 'idk'::regnamespace AND relkind = 'r'
UNION ALL SELECT 'function ' || oid::regprocedure || ' ' || prosecdef FROM pg_proc WHERE pronamespace = 'idk'::regnamespace
UNION ALL SELECT 'trigger ' || tgrelid::regclass || ' ' || tgname FROM pg_trigger
  WHERE NOT tgisinternal AND tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'idk'::regnamespace)
UNION ALL SELECT 'grant ' || table_schema || '.' || table_name || ' ' || grantee || ' ' || privilege_type
  FROM information_schema.role_table_grants WHERE table_schema = 'idk' AND grantee LIKE 'idk%'
UNION ALL SELECT 'column grant ' || table_name || '.' || column_name || ' ' || grantee || ' ' || privilege_type
  FROM information_schema.column_privileges WHERE table_schema = 'idk' AND grantee LIKE 'idk%'
UNION ALL SELECT 'routine grant ' || routine_name || ' ' || grantee || ' ' || privilege_type
  FROM information_schema.routine_privileges WHERE routine_schema = 'idk' AND grantee LIKE 'idk%'
ORDER BY 1
SQL
}
shape 55441 > "$temp/migrated.shape"
shape 55442 > "$temp/restored.shape"
cmp -s "$temp/migrated.shape" "$temp/restored.shape" || { diff "$temp/migrated.shape" "$temp/restored.shape" | head -20; echo "Restored schema differs from the migrated one"; exit 1; }
objects=$(wc -l < "$temp/migrated.shape" | tr -d ' ')
# For the test suite: IDK_TEST_SCHEMA_SQL=<this file> runs every test on the restored schema.
if [ -n "${RESTORED_SCHEMA_OUT:-}" ]; then
  "$bin/pg_dump" -h "$temp" -p 55442 -U idk_drill_admin -d postgres --schema=idk --schema=idk_migrations --schema-only --no-owner \
    | grep -v '^\\\(un\)\?restrict ' > "$RESTORED_SCHEMA_OUT"
fi
ledger=$(psql_on 55442 -At -c "SELECT count(*) FROM idk_migrations.applied")
[ "$ledger" = "$migrations" ] || { echo "Migration ledger not restored: $ledger of $migrations"; exit 1; }

# The restored copy still enforces the policies: a person sees only their own rows.
seen=$(psql_on 55442 -At -c "BEGIN; SET LOCAL ROLE idk_app; SELECT set_config('idk.actor_id', 'person:drill:1', true); SELECT count(DISTINCT owner_id) FROM idk.conversations; COMMIT;" | sed -n 2p)
[ "$seen" = "1" ] || { echo "Row policy not enforced after restore (saw $seen owners)"; exit 1; }

# A deletion after the dump is not undone by it until the dump ages out: record that limitation.
psql_on 55441 -c "DELETE FROM idk.gap_cases WHERE receipt_id IN (SELECT id FROM idk.gap_receipts WHERE owner_id = 'person:drill:1'); DELETE FROM idk.gap_receipts WHERE owner_id = 'person:drill:1'; DELETE FROM idk.messages WHERE owner_id = 'person:drill:1'; DELETE FROM idk.conversations WHERE owner_id = 'person:drill:1';"
stale=$(psql_on 55442 -At -c "SELECT count(*) FROM idk.conversations WHERE owner_id = 'person:drill:1'")

printf 'messages revisions conversations questions: %s\n' "$after"
printf 'migrations recorded after restore: %s of %s; restored schema matches the migrated one (%s objects)\n' "$ledger" "$migrations" "$objects"
printf 'idk schema size: %s; dump file: %s bytes\n' "$size" "$(wc -c < "$temp/idk.dump" | tr -d ' ')"
printf 'dump: %s ms; restore: %s ms\n' "$((t1 - t0))" "$((t3 - t2))"
printf 'row policies after restore: enforced; a conversation deleted after the dump is still in it: %s rows\n' "$stale"
printf 'Restore drill passed.\n'
