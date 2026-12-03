# Ask Rock: the Upstash preview store

**Date:** 2026-12-03. **Mission:** "Ask Rock — D1 Approved: Dedicated Upstash"
(founder directive, 2026-12-03). **Branch:** `ccr-25ac71d9-h4ry9y`, PR
[#43](https://github.com/favorchurch/request-intelligence/pull/43).
Previous handoff:
[2026-12-03-ask-rock-infrastructure-assessment.md](2026-12-03-ask-rock-infrastructure-assessment.md).
Decision record: [ADR 0017](../adr/0017-one-upstash-database-and-conditional-writes.md).

**Status: UPSTASH PREVIEW READY (2026-12-04).** The free database exists, its
conditional writes were verified live, and the deployed branch preview reaches
it (section 4). Ask Rock's routes are still not mounted in any deployment until
sign-in exists; the preview answers `/health` and 404s everything else.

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

## 2. The database, and what the founder still does

**Created 2026-12-03 [V]**, through the Upstash plugin the founder enabled,
after the founder said: "We are using free until its been deployed
internally."

| | |
|---|---|
| Name | `request-intelligence-preview` |
| Database ID | `2722bf1e-0665-4201-8969-6fa9219055b7` |
| Endpoint | `comic-lamprey-214557.upstash.io` (TLS) |
| Region | AWS `ap-southeast-1` (Singapore), next to Vercel `sin1` |
| Plan | `free`, created with the plan set explicitly. Reserved price 0, auto-upgrade **off**, eviction **off** |
| Limits reported | 10,000 commands a second, 10 GB bandwidth a month, 250 MB disk, 64 MB memory threshold, 10 MB per request |
| Billing | `total_monthly_billing: 0` |

The plugin's account held no database before this one. These things could not
be read through the plugin, so the founder should confirm them in the Upstash
console:

- the account's owner (it should be the Favor organizational identity);
- that the account has no payment method.

**Done in Vercel on 2026-12-04** (project `request-intelligence-preview`,
target **Preview only**, all preview branches, both Sensitive):

- `UPSTASH_KV_REST_API_URL` = `https://comic-lamprey-214557.upstash.io` (not
  a secret);
- `UPSTASH_KV_REST_API_TOKEN`, from the database's REST section in the Upstash
  console. Paste it straight into Vercel, never into chat.

The founder entered the token with `vercel env add ... --sensitive` in their
own terminal, copied from the Upstash console; it never passed through the
agent session. The agent added the URL with the Vercel CLI. The founder has not
yet confirmed the account owner or the absence of a payment method (section 9).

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

## 4. Verified on the real database [V]

On 2026-12-03, through the plugin's server-side command runner, so no token
was handled. This was the exact `CONDITIONAL_WRITE_SCRIPT` from the source,
compared byte for byte, on synthetic keys under `ri:preview:diag:`:

| Check | Result |
|---|---|
| Claim: expect the draft `v1` and the claim absent; write both | `1`; draft `v2`, claim `held`, TTL 600; the draft has no TTL (`-1`) |
| The same claim again | `0`; nothing changed |
| One failed expectation among two | `0`; draft unchanged, the other write absent |
| Delete inside a change | `1`; the key is gone |
| TTL expiry | a 3-second key read back `null` afterwards |
| Persistence across requests | a key written in one request read back in a later one |
| Eight conditional writers sent as parallel calls, each expecting `start` | exactly one `1` (`w1`), seven `0`; the value is `w1` |

The eight calls were sent in parallel. That they overlapped at the server is
not proven, but Redis runs each script atomically either way. Every
diagnostic key was deleted afterwards; `DBSIZE` was 0. Billed commands from
this check show in the console a few minutes later; they had not been counted
at the time of writing.

**Wired to the deployed preview on 2026-12-04 [V]:**

1. `REDIS_URL` was removed from the **Preview** target only, by deleting its
   Preview record (`PT3gboLaD4p4hT1Y`) through the Vercel API. Its Production
   record (`yILkPkq2U8UpXjjX`) is untouched. Preview now holds
   `UPSTASH_KV_REST_API_URL`, `UPSTASH_KV_REST_API_TOKEN` (both Sensitive),
   `REDIS_KEY_PREFIX=ri:preview`, `RI_ENVIRONMENT` and `RI_MODEL_CALLS=mock`.
   Checked by listing the project's variables, names and targets only.
2. Branch preview `dpl_HBVWdSqRePwAPv3WNFe9JuoCUBA5`
   (`request-intelligence-preview-a7ftplik1-favor-church.vercel.app`, commit
   `1bf0778`, redeployed with the CLI) is READY behind Vercel sign-in.
   `GET /health` answered `200 {"status":"ok","environment":"deployed-preview","modelMode":"mock"}`
   from `sin1`, so the service accepted the Upstash variables and built the
   store (a bad value answers 503).
3. Reachability: the temporary read-only route from `59a5710`
   (`GET /v1/diagnostics/state-store`, one `GET` of
   `ri:preview:diagnostics:reachability`, branch previews only) was applied to
   a clean `git archive` of `1bf0778` in `/tmp` and deployed from there with
   the CLI, so no temporary code was committed or pushed. Its deployment
   `dpl_3HrvJyTcbXGyMF7mPHDys6rm58an` answered `200 {"store":"ok"}` from
   `sin1`, proving the network path, TLS and the token. The deployment was then
   removed and the local copy deleted. `DBSIZE` afterwards: 0, so nothing was
   written.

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

1. Confirm in the Upstash console that the account is the Favor
   organizational one and has no payment method. The plugin cannot show
   either.
2. Whether and when the production target moves off the droplet to Upstash
   under `ri:prod:`. This is a production change.
3. The three gates in section 8, when filing, live calls or real data come
   up.
4. If preview sits idle for 30 days, the database is archived. Restoring it
   means a new database, URL and token. Production traffic would keep it
   active once production exists.
