# Ask Rock: the Upstash preview store

**Date:** 2026-12-03. **Mission:** "Ask Rock — D1 Approved: Dedicated Upstash"
(founder directive, 2026-12-03). **Branch:** `ccr-25ac71d9-h4ry9y`, PR
[#43](https://github.com/favorchurch/request-intelligence/pull/43).
Previous handoff:
[2026-12-03-ask-rock-infrastructure-assessment.md](2026-12-03-ask-rock-infrastructure-assessment.md).
Decision record: [ADR 0017](../adr/0017-one-upstash-database-and-conditional-writes.md).

**Status: CODE READY. WAITING ON THE FOUNDER'S UPSTASH ACCOUNT.** It is not yet
"UPSTASH PREVIEW READY": no database exists and nothing has been verified
against Upstash. Section 4 lists what happens once the founder says "done".

Markers: **[V]** verified in this session, with how; **[R]** read in vendor
documentation, not checked live; **[?]** unresolved.

## 1. Decisions taken in this mission

| Decision | By | When |
|---|---|---|
| Ask Rock's store is a dedicated Upstash Redis database on the no-card free plan; `redis.favor.church` is no longer Ask Rock's store; shared-Redis remediation is a separate workstream | Founder (D1 directive) | 2026-12-03 |
| A **new Upstash account under a Favor organizational identity** holds it, because the existing account's one free database is taken (`upstash-kv-mcp-favor-church`) | Founder, choosing among options | 2026-12-03 |
| **Preview and production share that one database**: "lets have preview and prod share the database. No separate database." They are kept apart by key prefix only | Founder | 2026-12-03 |
| Fencing by atomic conditional writes, replacing the lease lock | This session, under the delegated technical authority | 2026-12-03 |

A guard that would have refused a database claimed by another environment was
designed. It was then dropped when the founder chose a shared database, because
it would refuse exactly that. The prefix rule was tightened instead
(section 3).

## 2. What the founder does (no card at any step)

1. Create the Upstash account with the Favor organizational identity. Do not
   add a payment method: per Upstash, adding the first payment method "moves
   every free resource on the account to its paid plan" [R].
2. Create a Redis database:
   - name `request-intelligence-preview`;
   - AWS `ap-southeast-1` (Singapore), next to the Vercel functions in `sin1`;
   - free plan;
   - eviction **off**.
3. In Vercel, project `request-intelligence-preview`, add
   `UPSTASH_KV_REST_API_URL` and `UPSTASH_KV_REST_API_TOKEN` from the
   database's REST section. Target: **Preview only**. Mark both Sensitive.
   Paste them straight into Vercel; never into chat.
4. Check that Billing in Upstash shows the free plan and no payment method.
   Then say "done".

Nothing else waits on the founder for this. The work below continues until
then.

## 3. What changed in the code [V]

Every point is covered by tests. `pnpm run check` passes: typecheck, lint,
boundaries (70 files), 531 tests and the build. Gitleaks found nothing.

- **One atomic primitive.** `StateStore.applyIfUnchanged`: check that every
  expected key still holds exactly the value read (or is absent), then apply
  every write, or none. Upstash runs it as one Lua `EVAL`. The same contract
  tests run on the in-memory double and on the Upstash adapter
  (`tests/state-store.test.ts`), including eight concurrent writers with
  exactly one winner. A test pins the argument layout the script and the
  fake both read.
- **Lua checked outside the fake.** The script was run under LuaJIT 2.1
  against a stub with Redis's semantics (a missing key reads as `false`).
  Every case matched: claim, lose, a partial expectation writes nothing,
  delete, TTL, no TTL, empty value. A real Upstash run is still to come
  (section 4).
- **Drafts and conversations.**
  - A turn commits its whole outcome in one conditional change at the end:
    the draft change, the conversation, and the record a retry replays.
    - It commits only while its run still holds the turn's claim. The claim
      carries an owner token and lapses after 5 minutes.
    - A turn that loses leaves nothing behind. The cases: another turn
      answered in the same conversation (`conversation_busy`), or a retry of
      the same turn took over (`turn_in_progress`).
    - Everything the page is told is prepared before the commit, so nothing
      can fail after it.
  - A template switch requires the old draft unchanged since the read the
    model saw. A draft edited or sent meanwhile is never replaced by a new
    one.
  - An edit expects the exact draft it read. A submission landing in between
    wins, and the edit is refused as stale (412).
- **Filing claim.** Checking the confirmation, writing the filing key and
  marking the draft `submitting` with `since` happen in one atomic step, only
  over the exact draft the person confirmed.
- **Stuck submissions.** A `submitting` draft older than 15 minutes, or an
  `unknown` one, is settled on read by asking the filer by idempotency key.
  Found means submitted. Not found reopens the draft and frees the claim in
  the same step. A younger `submitting` draft is left alone.
- **Storage outages.** Every store failure, including an unexpected reply
  from Upstash, is a `StateStoreUnavailableError`. It is answered 503
  `storage_unavailable`, or as a retryable `turn.failed`, telling the person
  to file in Basecamp the usual way.
  - A running turn's claim lapses after 5 minutes instead of a day, so an
    outage blocks a turn id for 5 minutes at most.
  - Errors from a client this adapter did not write keep only their name,
    so no credential can reach an error message.
  - Whether a turn shows the 503 or the retryable failure depends on which
    store call fails first.
- **Usage accounting.** A live gateway writes every attempt to the same
  ledger its spend limit reads (`UsageLedger.record`), and refuses to start
  without a writable one. After a ledger write fails, that instance makes no
  further live calls. Live calls remain unauthorized and off.
- **Shared database, separated by prefix.** `REDIS_KEY_PREFIX` must name its
  own environment and now must not name the other one. `ri:preview:prod:` is
  refused in both. The defaults `ri:preview:` and `ri:prod:` do not nest.

## 4. After the founder says "done" (not yet done)

1. Remove `REDIS_URL` from the **Preview** target. The service refuses to
   start with both stores set. Its `REDIS_KEY_PREFIX=ri:preview` stays.
2. Deploy a branch preview, which is sign-in protected. This is a preview
   deployment, not production.
3. Verify against the real database with a temporary diagnostics route that
   exists only for this check and is reverted right after (as on 2026-12-02).
   It uses synthetic keys under `ri:preview:diag:`. It checks:
   - persistence across requests;
   - TTL expiry;
   - `EVAL` conditional writes;
   - eight concurrent conditional writers with exactly one winner;
   - the outage mapping;
   - the commands actually billed, read from the Upstash console before and
     after.
4. Delete the synthetic keys, revert the route, and record the evidence here
   and in `docs/preflight/evidence-matrix.md`.

**The production target is not touched.** It still holds `REDIS_URL` and
`REDIS_KEY_PREFIX` for the droplet from 2026-12-02 and serves the public
address. No production deployment is made. Pointing it at Upstash under
`ri:prod:` is a production change for the founder to authorize.

## 5. Free plan: what to expect [R]

Read from Upstash's documentation on 2026-12-03 (pricing, billing, FAQ, REST
API and SLA pages):

| | Free plan |
|---|---|
| Databases per account | One |
| Commands | 500,000 a month, shared by preview and production. Past it, "the exceeding commands return an exception". The exact error and the reset mechanics are not stated |
| Data size | 250 MB (one table says 256 MB). What happens at the limit: not stated |
| Rate and bandwidth | 10,000 commands a second; 10 GB a month |
| Persistence | Always on (block storage). No replication on free |
| Inactivity | "Archived after a minimum of 30 days of inactivity", with warning emails first, and "no data is lost". Restoring means creating a new database, which brings a **new URL and token** to put in Vercel |
| Encryption at rest | No. It is a Prod Pack feature, +US$200 a month |
| TLS | Not confirmed from the docs. The adapter refuses any URL but https |
| SLA | None. Only Prod Pack or Enterprise |
| Scripting over REST | Supported. Billed as one command plus one for every `redis.call` the script runs |

**Data rule:** synthetic fixtures only until data protection, retention and
storage encryption requirements are verified (founder directive). Without
encryption at rest, this is a real constraint, not a formality.

## 6. Command consumption against the quota [V for the counts, I for the projection]

Measured by `tests/redis-state-integration.test.ts`, mock mode. Each step is
shown as requests, then commands as Upstash bills them; a script counts at its
most.

| Step | Requests | Billed |
|---|---|---|
| Sign-in | 4 | 4 |
| Readiness | 1 | 1 |
| Turn | 7 | 13 |
| Draft read | 2 | 2 |
| Edit | 3 | 5 |
| Filing | 4 | 10 |

Live mode adds about four commands per model call: two for the spend check and
two for the ledger record. That is eight per turn of two calls, so about 21 a
turn. Not measured live.

**Projection (inferred).** One request typically takes a sign-in, a readiness
check, 6 turns, 3 reads, 2 edits and a filing:

| Mode | Billed commands per request | Requests a month on 500,000 |
|---|---|---|
| Mock | about 109 | about 4,500 |
| Live | about 157 | about 3,200 (about 100 a day) |

That allowance covers preview and production together. It is comfortable for
a pilot. Volume beyond it needs a paid plan, which no one has authorized.

## 7. Independent review

Two `pi-reviewer` passes (GPT-6.1 Terra, read-only tools, on clean
`git archive` exports with no credential in reach).

**Pass 4, on `ff4b4e9`.** Verdict: "safe to keep building in preview with
filing off and live model calls off; not safe to switch filing on."

| Finding | Severity | Outcome |
|---|---|---|
| A template switch could create a new draft over one submitted meanwhile | Critical | **Fixed** in `d0fab57`, with a test |
| A losing turn's draft change stayed behind | Important | **Fixed** in `d0fab57` (one commit per turn), with a test |
| A turn claim could block a turn id for 24 hours after an outage | Important | **Fixed** (5-minute lease) |
| Unexpected Upstash replies became 500s | Important | **Fixed** (`UpstashError` is a `StateStoreUnavailableError`), with a test |
| A negative `filer.find` does not prove a timed-out filing cannot still arrive. After a reopen and an edit, the idempotency key (draft id plus content) changes, so both could be filed | Critical | **Open: blocks switching filing on.** Partly predates this change (the `unknown` recovery did the same). See section 8 |
| The ledger-failure latch is per instance, so new instances can make unrecorded paid calls while ledger writes fail | Important | **Open: blocks live calls** |
| A Lua script does not roll back if a later command in it errors | Important | **Open, bounded.** Only `SET` can fail (for lack of memory). Redis refuses a script's first write when memory is full, and after a successful write the script may continue, so a half-applied change needs a failure Redis does not produce. Upstash's behaviour here is unverified [?] |

No mismatch was found between the script, its argument building and the fake.
No collision between preview and production keys was found.

**Pass 5, on `d0fab57`, checking those fixes.** It confirmed the four fixes
work and raised five more important points and a nit. All are **fixed** in
`c6e926c`, with tests:

- a run that outlived its claim could still land, so claims now carry an
  owner token that the commit requires;
- a template switch was fenced from the latest read rather than the read the
  model saw;
- the artifact was built after the commit, so a failure there could make a
  saved turn look failed;
- a decline was shown before it was saved (the nit);
- `DEL` replies were not validated;
- an injected client's error text could carry a credential.

**Pass 6, on `c6e926c`.** It confirmed the fencing is correct:

- a stale run can neither commit nor settle a replacement run's claim;
- every successful commit includes its replay record;
- an unreleased claim lapses in 5 minutes;
- a template switch checks the draft the model saw;
- events come in the right order.

It raised three important error-hygiene points in the adapters. All are
**fixed**, with tests:

- Only errors written by this repository's own clients keep their text.
  Anything else, including its name, is withheld.
- Redis error replies keep only Redis's error code.
- A malformed `REDIS_URL` password, or a connector that throws, becomes a
  sanitized `RedisError`.
- An Upstash REST URL that carries a user name or password is refused.

The error-hygiene fixes were not re-reviewed. They are narrow, and each has a
test.

## 8. Gates that remain before filing or live calls

1. **Before filing is switched on:** the filer must make "not found" final.
   Either Basecamp filing is idempotent by a key that survives edits, so a
   late arrival and a refile are the same record, or the filer can say that a
   key will never arrive. Until then, a reopened draft keeps a small chance of
   being filed twice. No filer exists today, and no real Basecamp filing is
   authorized.
2. **Before live calls:** a deployment-wide fail-closed marker, or a
   reservation in the ledger, so that failed accounting stops every instance,
   not only the one that saw it. Live calls need separate authorization
   anyway.
3. **Before real data:** a decision on encryption at rest and retention. The
   free plan has no encryption at rest.

## 9. Waiting on the founder

1. The Upstash account and database, then "done" (section 2).
2. Whether and when the production target moves off the droplet to Upstash
   under `ri:prod:`. This is a production change.
3. The three gates in section 8, when filing, live calls or real data come
   up.
4. If preview sits idle for 30 days, the database is archived. Restoring it
   means a new database, URL and token. Production traffic would keep it
   active once production exists.
