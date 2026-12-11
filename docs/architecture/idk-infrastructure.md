# idk infrastructure assessment

**Recommendation, not provisioning:** one existing, suitable Supabase Pro
Postgres allocation for authoritative state and private object storage in the
same provider, if region, roles, isolation, plan headroom and purge semantics
are verified. Choose Neon *instead* if Favor's verified existing allocation
fits better; do not split the same state across Postgres services. Deploy the
web/API to the existing Vercel preview convention first, then separately decide
whether a bounded durable-job runner needs a different host. Keep Redis
optional: neither history nor the job/revision/filing audit belongs only
there. This branch uses no remote infrastructure and changes no deploy
configuration.

## Evidence and decision

| Service | Evidence (2026-12-10) | Decision / checks still owed |
|---|---|---|
| Supabase Pro | Founder confirmed access. [Public plan](https://supabase.com/pricing): 8 GB disk/project, 100 GB file storage, 250 GB egress allowances, with separate billable compute/add-ons/overages. [Backups](https://supabase.com/docs/guides/platform/backups): Pro seven daily backups; Storage API objects not included in DB backups. CLI available here, but project inventory returned **access token not provided**. | Best initial fit for plain Postgres + private buckets without a second vendor **only if** an appropriate project or allocation exists without extra charges. Ask owner for names-only metadata: plan meter/headroom, region/residency, Postgres version/pooling and supported auth roles, private API exposure, actual backup/restore guarantees and object purge/replication behavior. Do not attach to an unrelated app's live project to avoid compute fees. |
| Neon | Founder confirmed access; no authenticated inventory from this worktree. [Public plans](https://neon.com/docs/introduction/plans) show PostgreSQL, branches, storage/compute/egress metering and object storage. Published prices/features do not prove Favor's entitlements or region. | Credible alternative: verify actual plan, isolation, Singapore/equivalent latency, authorized pooled connections, restore window, Object Storage entitlements, and copy/deletion semantics. Real-data branches for preview (including file clones) are not authorized. No simultaneous Supabase and Neon primary. |
| Redis | [PR #43](https://github.com/favorchurch/idk.favor.church/pull/43) reported a shared Singapore Redis with no AOF/snapshot at inspection and a scoped-ACL proof. It subsequently used Upstash free in AWS Singapore for synthetic preview, with key-prefix fencing and a temporary health probe. Historical observations, not measurements here. | Avoid as durable history, source of spend records or sole filing fence. Introduce only where measured ephemeral work warrants it; tenant/scoped ACL, TTLs, limits and environment separation. Key prefix alone is not strong authorization. Verify present bindings, data encryption/persistence and quotas before reuse. Never point synthetic preview at primary namespaces. |
| Vercel Pro | Founder confirmed plan access. GitHub readback on Design #50 showed the Favor-team `request-intelligence-preview` check completed; no live application probe. Repo rules: health-only service, design preview separate (no Git integration), no production. PR #43 used `sin1` in its lane; baseline does not set a region. [Public Pro plan](https://vercel.com/docs/plans/pro) documents spend management. | Verify project protection and public alias exposure, Vercel integration, effective region, execution/egress/queues limits and current team headroom. Measure DB round-trip / pool pressure from candidate region. Don't use request lifetime as a durable lease. No cron/webhooks, paid provisioning, deployment or DNS change in this branch. |

Before any real records: owner readback of usage/budget/regions and security
boundaries; no addition to recurring charges without approval. Test with
synthetic-only isolated project/DB namespace and credentials demonstrably
unable to read live records. Compare recovery, credential scoping, connection
pooler behavior, object omission from snapshots and append-only audit grants
for the chosen existing allocation. Require backup restore and authorization
outage/revocation drills; report RTO/RPO as unknown until measured.

## Capacity model (planning scenario, not measured or guaranteed)

Assume 500 active people/month; 10 conversations with 12 total messages
per person, 2 KiB stored text+metadata per message and a 2× allowance for
indexes/overhead: ~235 MiB/month (2.75 GiB/year). Reading history at
40 entries/person/month and 0.5 KiB effective/entry is ~10 MiB/month.
2,000 articles × 6 retained revisions × 25 KiB effective/revision adds
~293 MiB. Example total for year one: **~3.2 GiB** before WAL, other
applications, audit/outbox growth, temp space and restore headroom.
At that rate 8 GB alone is not an indefinite capacity plan. Measure row
and index sizes, WAL and query I/O during a synthetic pilot.

500 × 6 files/month × 2 MiB average ≈ 5.9 GiB/month original bytes.
Thirty days with 1.5× reserve for temporary and derived copies is ~9 GiB
steady state; allow for spikes and cap pending/quarantine globally and per
user. Three downloads each ≈ 18 GiB/month original egress, before preview
downloads or model calls. Capacity should include purge lag and all copies.
A download limit is not a retention limit. Never silently change 30 days.

Illustrative Ask usage: 60,000 messages / 2 ≈ 30,000 turns/month; at the
branch #43 *unknown-call estimate* of US$0.72/call, one call per turn
would be **US$21,600/month stress exposure**, not expected spend, with
scope+draft or retries potentially more calls. Expected cost depends on
measured input/output/cache mix and active rate card (no live calls to
measure here). Even a 1% unknown-call fraction at that volume is $216
before known calls. A steward forecast of 1,000 jobs/month × 3 calls
× $0.10 illustrative effective/call = $300/month, not a selected provider,
approved budget or rate. Keep budgets and alerting independent. Model hard
limits, durable accounting and kill switches precede enabling any traffic.

Hosting envelope: ~30k streamed turns, 60k library/search calls,
3k uploads and 9k downloads/month before B3 polling. Polling every 15s for
20,000 reading sessions × 2 minutes adds up to 160k invocations (pause
background/expired sessions and stop on loss). Twenty seconds per turn
means ~167 request-hours/month (30,000 × 20s); billable active
CPU/memory and network must
be measured separately, not inferred from wall time. No cost estimate is
a commitment; price against verified regional meters and team headroom.

## Suggested alerts and response

| Meter | Notice / intervention |
|---|---|
| Postgres disk, index, backup and WAL grow | Alert at 60% confirmed usable headroom consumed or 90-day forecast to allocation; escalate at 80% or 30-day forecast. Track capacity daily; plan approved expansion/archival before depletion. Alert at sustained 70% pool utilization, investigate p95/query and error drift. |
| Object bytes, egress and scanner queue | Notify at 60% allocation or forecast; at 80% reduce **new upload** quota and alert; verified purge lag >1h pages operator, >24h is a retention incident. Fail closed on expiry regardless of storage availability. Any unknown copy is an incident to reconcile. |
| Ask spend and Bananabot spend | Separate owner-approved monthly cap and daily burst cap; alert at 50/75/90% of each monthly cap and stop new paid calls at approved cap. Stop on unarmed/failed durable ledger, unknown pricing or excess unknown-call growth. No numeric cap authorized here. |
| Hosting usage, failures and job lag | Alert at 60/80% approved project ceilings and on sustained 2% error rate in 15 min or missed steward heartbeat (two schedule windows). Degrade polling or admission, not retention. Review Vercel spend management and protect against platform-level throttling affecting other projects. |

Notify Marco before a capacity-driven change to retention, with observed
growth and choices. Any alert delivery, quota edits or infrastructure writes
require separate approval. Unknown usage is not healthy.
