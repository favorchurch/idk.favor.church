# Proposed idk Postgres schema

Three additive migration drafts. Apply only to a disposable local cluster with
synthetic data. From the repository root, run `sh db/check-local.sh` with
PostgreSQL tools installed (set `PG_BIN_DIR` if needed). The script creates a
temporary socket-only cluster, applies the migrations and checks RLS,
authorization defaults, ownership joins, retention and revision integrity.
It removes the cluster on exit. It never reads a hosted connection URL.

No production migration runner, indexes tuned with real data, policies,
application roles, online restore or down migration are provided. Do not run
these in a linked project. Forward-fix with a versioned migration once the
schema has data; never use destructive rollback to recover a publication.
See [boundaries](../docs/architecture/idk-foundations.md) for role and adapter
work required before integration.
