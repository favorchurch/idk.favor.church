# Job kinds

All jobs live in `idk.jobs` (migrations 0004 and 0009): deduplicated per kind and key, leased with a
fence, retried with capped exponential backoff, dead-lettered after their attempts. Every job carries
its owner's identity (`owner_kind`, `owner_id`). Scheduled batches run through
`POST /internal/jobs/run?kind=` with the cron secret.

| Kind | Owner | Who runs it | What it does |
|---|---|---|---|
| `steward.gap` | the asker (person) | Bananabot's runtime, via `GET /v1/steward/work` | One question a person sent. Payload `{ caseId }` only. Cancelled when they take it back |
| `steward.freshness` | Bananabot (worker) | Bananabot's runtime | Re-check one published article. Payload `{ articleId, revisionId }` |
| `gap.follow-up` | the asker (person) | the scheduled runner (cron) | Writes Bananabot's outcome into the asker's conversation, as the asker, with their current access |
| `steward.outbox` | (batch, no rows) | the scheduled runner (cron) | Delivers notices and Bananabot's own work items, or holds them pending with a reason |
| `steward.freshness-scan` | (batch, no rows) | the scheduled runner (cron) | Queues `steward.freshness` for every article that is due |

The two `steward.*` tables from migration 0002 (`steward_jobs`, `job_audit`) are Sol's earlier
sketch and are not used; `idk.jobs` and `idk.audit_log` replace them.
