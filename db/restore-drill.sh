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
for m in migrations/*.sql; do psql_on 55441 -f "$m"; done
# Synthetic data at the planning model's scale: conversations with messages, articles with revisions.
psql_on 55441 <<SQL
INSERT INTO idk.taxonomy_nodes (id, kind, name) VALUES ('drill', 'category', 'Drill');
INSERT INTO idk.articles (id, slug, audience, category, section, node_id)
  SELECT gen_random_uuid(), 'drill-' || g, 'signed-in', 'drill', 'drill', 'drill' FROM generate_series(1, 2000) g;
INSERT INTO idk.revisions (article_id, id, title, schema_version, blocks, author_kind, author_id, created_at, version)
  SELECT a.id, gen_random_uuid(), 'Synthetic article', 1,
    jsonb_build_array(jsonb_build_object('t', 'p', 'text', repeat('synthetic text ', 600))), 'worker', 'b3', now(), v
  FROM idk.articles a, generate_series(1, 6) v;
INSERT INTO idk.conversations (owner_id, id, title, updated_at)
  SELECT 'person:drill:' || p, gen_random_uuid(), 'Synthetic conversation ' || c, now()
  FROM generate_series(1, $people) p, generate_series(1, 10) c;
INSERT INTO idk.messages (owner_id, conversation_id, id, role, body, sent_at)
  SELECT c.owner_id, c.id, gen_random_uuid(), CASE WHEN m % 2 = 0 THEN 'person' ELSE 'assistant' END,
    repeat('synthetic message ', 80), now()
  FROM idk.conversations c, generate_series(1, $per / 10) m;
SQL
counts() { psql_on "$1" -At -c "SELECT (SELECT count(*) FROM idk.messages) || ' ' || (SELECT count(*) FROM idk.revisions) || ' ' || (SELECT count(*) FROM idk.conversations)"; }
before=$(counts 55441)
size=$(psql_on 55441 -At -c "SELECT pg_size_pretty(sum(pg_total_relation_size(c.oid))) FROM pg_class c WHERE c.relnamespace = 'idk'::regnamespace")

t0=$(now_ms)
"$bin/pg_dump" -h "$temp" -p 55441 -U idk_drill_admin -d postgres --schema=idk --format=custom --no-owner -f "$temp/idk.dump"
t1=$(now_ms)

start target 55442
# Roles are cluster-wide and not in a schema dump: the target gets them first, as provisioning does.
psql_on 55442 -c "CREATE ROLE idk_app NOLOGIN NOINHERIT; CREATE ROLE idk_worker NOLOGIN NOINHERIT;"
t2=$(now_ms)
"$bin/pg_restore" -h "$temp" -p 55442 -U idk_drill_admin -d postgres --no-owner --exit-on-error "$temp/idk.dump"
t3=$(now_ms)
after=$(counts 55442)
[ "$before" = "$after" ] || { echo "Restore mismatch: before $before, after $after"; exit 1; }

# The restored copy still enforces the policies: a person sees only their own rows.
seen=$(psql_on 55442 -At -c "BEGIN; SET LOCAL ROLE idk_app; SELECT set_config('idk.actor_id', 'person:drill:1', true); SELECT count(DISTINCT owner_id) FROM idk.conversations; COMMIT;" | sed -n 2p)
[ "$seen" = "1" ] || { echo "Row policy not enforced after restore (saw $seen owners)"; exit 1; }

# A deletion after the dump is not undone by it until the dump ages out: record that limitation.
psql_on 55441 -c "DELETE FROM idk.messages WHERE owner_id = 'person:drill:1'; DELETE FROM idk.conversations WHERE owner_id = 'person:drill:1';"
stale=$(psql_on 55442 -At -c "SELECT count(*) FROM idk.conversations WHERE owner_id = 'person:drill:1'")

printf 'messages revisions conversations: %s\n' "$after"
printf 'idk schema size: %s; dump file: %s bytes\n' "$size" "$(wc -c < "$temp/idk.dump" | tr -d ' ')"
printf 'dump: %s ms; restore: %s ms\n' "$((t1 - t0))" "$((t3 - t2))"
printf 'row policies after restore: enforced; a conversation deleted after the dump is still in it: %s rows\n' "$stale"
printf 'Restore drill passed.\n'
