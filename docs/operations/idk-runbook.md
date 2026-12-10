# idk runbook

How idk is deployed, switched off, rolled back, backed up and recovered. ADR 0019 is the
architecture; `AGENTS.md` deploy facts are the current truth and win over this file if they differ.
Every step names who may do it. Nothing here authorizes production activation, live model calls,
live filing or messaging: those are separate gates (see "Gates").

## Environments

| | Preview | Production |
|---|---|---|
| Address | `idk-preview.favor.church` (proposed; DNS at Cloudflare) | `idk.favor.church` (proposed) |
| Vercel | Protected (Vercel sign-in) until Rock sign-in is verified | Not created |
| Database | `idk` schema in `shared-apps-favor-church`, synthetic data only | Same project, separate schema `idk_prod` or a later decision; never shared rows with preview |
| Model | `RI_MODEL_CALLS=mock` | `mock` until the founder activates `live` |
| Filing | `IDK_FILING=disabled`, or the Basecamp sandbox project only | `disabled` until authorized |
| Steward delivery | `IDK_STEWARD_DELIVERY=disabled` | `disabled` until authorized |

Preview and production never share credentials, schemas, buckets, cron secrets or worker keys.

## Configuration (names only; values live in Vercel, never in git)

`RI_ENVIRONMENT`, `RI_MODEL_CALLS`, `IDK_DATABASE_APP_URL`, `IDK_DATABASE_WORKER_URL`,
`IDK_DATABASE_SYSTEM_URL`, `IDK_CRON_SECRET`, `IDK_WORKER_PUBLIC_KEY`, `IDK_FILING`,
`IDK_STEWARD_DELIVERY`, Auth0 client settings from PR 43 (see `.env.example`), and the object
store binding once chosen. `IDK_DATABASE_MIGRATOR_URL` is never set on Vercel.

## Deploy

1. `pnpm install --frozen-lockfile && pnpm run check` and the `web/` check, locally. Paste output
   in the pull request. Actions is disabled, so there is no CI.
2. Migrations first, forward only: `IDK_DATABASE_MIGRATOR_URL=... pnpm run db:migrate --dry-run`,
   read the list, then run it. A migration must be compatible with the code already deployed
   (expand, deploy, then contract in a later migration).
3. Vercel blocks deployments whose commit author is not on the team. A team member starts the
   deployment of the exact commit (`vercel deploy` from the repo root, never `--prod` for preview).
4. Verify: `GET /health` returns `status`, `environment`, `modelMode` only; `GET /v1/me` signed out
   is `401 signed_out` with no other data; one synthetic sign-in reaches `/v1/me`.

## Kill switches

Rows in `idk.kill_switches`, read by every instance on every decision. Engage with the migrator or
an operator login:

```sql
INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at)
VALUES ('model-calls', true, 'why', 'who', now())
ON CONFLICT (name) DO UPDATE SET engaged = excluded.engaged, reason = excluded.reason,
  set_by = excluded.set_by, set_at = excluded.set_at;
```

| Name | Stops |
|---|---|
| `model-calls` | Every paid model call (Ask and Bananabot). Also tripped automatically when the spend ledger cannot record |
| `filing` | Every Basecamp filing; drafts stay editable, nothing is sent |
| `knowledge-publish` | Every publication and rollback, by anyone |
| `steward` | Bananabot's control plane: no leases, no writes |
| `steward-delivery` | Outbox delivery to Google Chat and Basecamp |
| `gap-intake` | New questions to Bananabot (receipts and withdrawals still work) |

Release by setting `engaged = false` with a reason. Every change is visible in the row.

## Roll back

- **Code:** promote the previous Vercel deployment (Vercel dashboard, Deployments, Promote or
  Instant Rollback). Migrations are forward-compatible, so old code runs on the new schema.
- **A bad publication:** Bananabot or an operator publishes a rollback (a new version carrying the
  earlier text with a reason). History is never erased.
- **A bad migration:** write the fixing migration. Never edit an applied one. If data was damaged,
  restore the affected tables from the logical dump (below) into a scratch schema and copy back.

## Back up and restore

The Supabase project's daily backups cover every app in `shared-apps-favor-church`; restoring
them would roll back the other apps too. **Never** restore the project to recover idk.

- Nightly logical dump of the `idk` schema: `pg_dump --schema=idk --format=custom` from the system
  login, stored in idk's own private bucket for 14 days. Attachment bytes are not in it; they
  expire in 30 days and are not restored.
- Restore drill (before production, then quarterly): restore the latest dump into a scratch schema
  on a disposable database, run `tests/` against it, record the time taken (RTO) and the dump age
  (RPO) in `docs/preflight/evidence-matrix.md`. Unmeasured is reported as unknown.
- Deletion: a person's deleted conversation, cleared history or expired file stays in dumps for up
  to 14 days and in Supabase's own backups for their retention. This is a documented limitation.

## Retention jobs

Cron calls `POST /internal/jobs/run?kind=attachments.purge` every 10 minutes. Expiry is enforced at
every read regardless of the job. Purge lag over 1 hour pages the operator; over 24 hours is a
retention incident. Conversations and reading history are kept until the person removes them.

## Capacity and cost

Measure weekly, alert per Sol's thresholds (`docs/architecture/idk-infrastructure.md`): database
size of the whole shared project (8 GB plan disk), idk schema size, connections, attachment bytes,
Ask spend against US$120 a month resetting on the 23rd, Bananabot spend separately. Tell Marco
before any limit threatens retention or another app.

## Incidents

1. Engage the narrowest kill switch that stops harm.
2. Record what was seen, when, and by whom in the incident note under `docs/handovers/`.
3. Prompt injection or an unauthorized action by Bananabot: engage `steward`, roll back affected
   publications, revoke the worker key, read `idk.audit_log` and `idk.publication_audit` for the
   window.
4. Suspected data exposure: engage the relevant switch, preserve logs, tell Marco the same day.

## Gates (each needs the founder's recorded authorization)

Production project and DNS; `RI_MODEL_CALLS=live` in any environment; live Basecamp filing as
real people; Google Chat delivery; Bananabot's credentials and its production worker; new Rock
grants; any new recurring charge.
