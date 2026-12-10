#!/bin/sh
# Disposable synthetic Postgres cluster on a private local Unix socket. No TCP or remote URL.
set -eu
cd "$(dirname "$0")"
bin=${PG_BIN_DIR:-$(pg_config --bindir)}
temp=$(mktemp -d /tmp/idk-db.XXXXXX)
trap '"$bin/pg_ctl" -D "$temp/data" -m immediate stop >/dev/null 2>&1 || :; rm -rf "$temp"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
export LC_ALL=C
"$bin/initdb" -D "$temp/data" -U idk_fixture_admin -A trust --no-instructions >/dev/null
"$bin/pg_ctl" -D "$temp/data" -l "$temp/postgres.log" \
  -o "-c listen_addresses='' -k $temp -p 55432" -w start >/dev/null
apply() {
  # Do not inherit profile files, service definitions, or remote connection settings.
  env -i PATH="$PATH" "$bin/psql" -X -w -h "$temp" -p 55432 -U idk_fixture_admin \
    -d postgres -q -v ON_ERROR_STOP=1 -f "$1"
}
for migration in migrations/*.sql; do
  case "$migration" in migrations/0021_*) apply tests/access-v2-before.synthetic.sql;; esac
  apply "$migration"
done
apply tests/access-v2-after.synthetic.sql
apply tests/schema.synthetic.sql
printf 'Local PostgreSQL migration and constraint checks passed.\n'
