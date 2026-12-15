# ADR 0017: One free Upstash database for preview and production, fenced by conditional writes

Status: Accepted in part (founder, 2026-12-03). Fencing design: Proposed, pending the independent review recorded in the handoff.

Ratified by: the founder's "D1 Approved: Dedicated Upstash" directive and the
founder's answers in the session of 2026-12-03, recorded in
[the Upstash preview handoff (private)](https://github.com/favorchurch/b3-private/blob/main/idk/handovers/2026-12-03-ask-rock-upstash-preview.md).

## Context

Ask Rock keeps conversations, drafts, filing claims and the model spend ledger
in Redis. The 2026-12-03 infrastructure assessment found Favor's shared Redis
(`redis.favor.church`) unsuitable for this: no persistence, a certificate
renewal restart expected, and other applications' authoritative state on the
same server. The founder approved a dedicated Upstash database instead.

Three independent reviews of the connected-preview build left four findings
open: no true fencing (a lease could lapse mid-write), a filing claim that was
not atomic with the draft change, `submitting` drafts that could stay stuck
forever, and usage records that need not land in the ledger the spend limit
reads.

## Decision

1. **Store.** One Upstash Redis database, `request-intelligence-preview`, on the
   **free plan with no payment method**, in AWS `ap-southeast-1` (Singapore),
   next to the Vercel functions in `sin1`, in an Upstash account under a
   Favor organizational identity. No second account, no paid plan. The founder:
   "We are using free until its been deployed internally." Moving to a paid plan
   is a decision for that point. Created 2026-12-03 through the Upstash plugin,
   with the plan set explicitly to `free`.
2. **One database for both environments.** The founder decided on 2026-12-03:
   "lets have preview and prod share the database. No separate database."
   This replaces the earlier rule in `deployment-topology.md` that a
   production project gets its own state store. Preview and production are
   kept apart by key prefix only: `ri:preview:` and `ri:prod:`. The service
   refuses to start when `REDIS_KEY_PREFIX` names another environment, or
   both. A planned guard that would have refused a database already claimed by
   another environment was dropped, because it would refuse exactly this.
3. **`redis.favor.church` is no longer Ask Rock's store.** Its remediation is a
   separate infrastructure workstream. Nothing here changes it.
4. **Fencing by atomic conditional writes.** The lease lock is removed. Every
   write to a draft or a conversation goes through
   `StateStore.applyIfUnchanged`: one Lua script that checks that each key
   still holds exactly the value the request read (or is still absent), then
   applies every write, or applies none. A request holding a stale copy loses
   rather than overwriting.
   - **Filing claim:** the filing key and the `submitting` draft are written
     in one step, only over the exact draft the person confirmed.
   - **Stuck submissions:** a `submitting` filing records `since`. After 15
     minutes, longer than any function runs, reading the draft asks the filer
     by idempotency key: found means submitted; not found reopens the draft
     and frees the claim in the same step.
   - **Concurrent turns:** the slower turn in one conversation is refused as
     retryable (`conversation_busy`) instead of silently dropping the other
     turn's message.
   - **Storage outages:** any store failure becomes
     `StateStoreUnavailableError`, answered as 503 `storage_unavailable`, or a
     retryable `turn.failed`, pointing the person to Basecamp.
5. **Usage accounting bound to the ledger.** A live gateway writes every
   attempt to the same ledger its spend limit reads, refuses to start without
   a writable ledger, and makes no further live calls in that instance once a
   ledger write fails. Live calls stay unauthorized; this only closes the gap
   before they are.

## Consequences

- **Shared quota and size.** The free plan's 500,000 commands a month,
  250 MB, 10,000 commands a second and 10 GB of bandwidth are shared by
  preview and production. Preview testing spends production's allowance.
  Exceeding the monthly commands makes further commands fail; the service
  then answers `storage_unavailable` and staff file in Basecamp as usual.
- **Shared blast radius.** A preview bug cannot reach production keys while the
  prefix rule holds, but a preview bug that floods commands or storage can
  take production's store down with it. Flushing the database, or any
  operation not scoped by prefix, destroys both environments' state. Nothing
  in this repository issues one.
- **Free-plan limits, as Upstash states them (read 2026-12-03):**
  - No SLA. One is offered only with Prod Pack or Enterprise.
  - No encryption at rest. It is a Prod Pack feature, +US$200 a month.
  - TLS: not confirmed from Upstash's docs. The adapter refuses anything but
    https, so traffic is encrypted either way.
  - Inactivity: "Free tier databases are archived after a minimum of 30 days
    of inactivity", with warning emails first and "no data … lost".
    Restoring means creating a new database, which means a new URL and token
    in Vercel.
  - Billing starts only when a payment method is added, and then moves every
    free resource on the account to a paid plan. Do not add a payment method
    to this account without the founder's approval.
- **Data protection.** With no encryption at rest, the database holds
  synthetic fixtures only until data protection, retention and storage
  encryption requirements are verified (founder directive).
- **Commands per step**, measured by `tests/redis-state-integration.test.ts`
  and counted as Upstash bills scripts: sign-in 4, readiness 1, turn 13, draft
  read 2, edit 5, filing 10. Projection in the handoff.

## Considered options

- **Keep `redis.favor.church`.** Rejected by the founder on 2026-12-03 (see the
  infrastructure assessment).
- **A second free database for production.** Not possible without a second
  Upstash account, which the founder ruled out.
- **A paid database for production.** No recurring expense is authorized.
- **Keep the lease lock and fix its edges.** A lease can always lapse between
  the check and the write; a conditional write cannot.

## Evidence

- Code: `src/ports/state-store.ts`, `src/adapters/upstash/state-store.ts`
  (`CONDITIONAL_WRITE_SCRIPT`), `src/service/ask-rock/routes.ts`,
  `src/model-gateway/gateway.ts`, `src/config/key-prefix.ts`.
- Tests: the store contract runs the same conditional-write rules on the
  in-memory double and on the Upstash adapter
  (`tests/state-store.test.ts`). The route tests cover stale edits,
  submissions, stuck filings, concurrent turns and outages
  (`tests/ask-rock-routes.test.ts`). The spend-guard tests cover the ledger
  binding (`tests/spend-guard.test.ts`).
- The Lua script was run under LuaJIT against a Redis stub on 2026-12-03.
  Every case matched. Against the real database on 2026-12-03, through
  Upstash's server-side command runner, every case matched as well: eight
  parallel conditional writers, exactly one winner. Details are in the
  handoff.
