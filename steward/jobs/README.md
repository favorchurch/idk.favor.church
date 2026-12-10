# idk's own jobs

These are idk's deterministic background jobs, not Bananabot's. **Bananabot's crons, schedules
and queues live in Dots** (founder decision #64); idk never leases work to it.

All jobs live in `idk.jobs` (migrations 0004 and 0009): deduplicated per kind and key, leased with a
fence, retried with capped exponential backoff, dead-lettered after their attempts. Every job carries
its owner's identity (`owner_kind`, `owner_id`). Batches run through `POST /internal/jobs/run?kind=`
with the cron secret.

| Kind | Owner | What it does |
|---|---|---|
| `gap.follow-up` | the asker (person) | Writes a follow-up Bananabot chose to send into the asker's conversation, as the asker, with their current access |
| `steward.outbox` | (batch, no rows) | Delivers the chat messages Bananabot chose to send, or holds them pending with a reason |
| `knowledge.contribution` | (registered by composition) | Publishes a person's correction through the knowledge publisher |

Retired: `steward.gap` and `steward.freshness` (work handed to Bananabot) and
`steward.freshness-scan`. Bananabot sees questions through `GET /v1/steward/gaps` and articles due
for review through `GET /v1/steward/signals`. Sol's `steward_jobs` and `job_audit` tables (0002)
remain unused.
