# Ask Rock: review follow-ups and the connected-preview build

Date: 2026-12-02. Follows `2026-12-02-ask-rock-preview-deploy.md`, after the
review verdict "PASS WITH FOLLOW-UPS". Status: **BLOCKED** on owner steps for a
connected preview. Everything that could be built and tested without them is
built and tested.

## Review follow-ups

| Finding | Outcome | Evidence |
|---|---|---|
| rock-pages #1233 non-mergeable | GitHub's transient `UNKNOWN`, not a conflict. Clean against `main`; no change made | `gh pr view 1233` |
| Both PR descriptions | Updated with deployment and validation evidence | PR #43, rock-pages #1233 |
| Quiet-hour hint | Changes on its own at the hour (timer, focus and visibility), still only a suggestion. Comment now says the hour matches the cache of the shared instructions, and that the conversation is kept separately | rock-pages `d331eeb1`, harness `quiet` with a fake clock |
| Unknown-call estimate | US$0.72 for `claude-sonnet-5-5`: 100,000 input tokens at the one-hour cache-write rate plus 32,000 output. A test keeps every default price at or above that floor | `7964dd1`, `tests/spend-guard.test.ts` |
| Concurrent overshoot | Documented as bounded, not zero: the calls in flight when the limit is reached, plus the one that crossed it | `spend-guard.ts`, `docs/architecture/model-gateway.md` |
| Durable usage accounting | Was **missing**: only an in-memory ledger existed. Built `UpstashUsageLedger`; the gateway now waits for the record to be stored before answering | `19db3ee`, `tests/upstash-usage-ledger.test.ts` |
| Inherited Rock authorization | Unauthorized: a synthetic signed-in non-staff person on rock-preview was **denied** both `/ask-rock` and `/page/1200`, and anonymous lands on login. Authorized: the founder's signed-in session, plus Page 1200's inheritance of staff anchor Page 1071. An ordinary staff persona cannot be impersonated, because Rock refuses tokens for members of security-role groups and every granting group is one. Synthetic person inactivated afterwards | rock-pages `CURRENT-STATE.md` |
| Real Rock mobile dark | Verified signed in on Rock Preview at 390 wide, dark: drawer, Escape, own-AI panel | screenshots in rock-pages `findings/` (gitignored: they show a real name) |

## Built since

| Piece | Where | State |
|---|---|---|
| Durable usage ledger | `src/adapters/upstash/usage-ledger.ts` | Tested on the fake transport. Not connected to a database (see blockers) |
| Wire-contract routes: readiness, turns, draft read, edit, submit | `src/service/ask-rock/routes.ts` | 28 behaviour tests. **Not mounted by any deployment** |
| Scope check (guardrail layers 2 to 4) | `prompts.ts`, `routes.ts`, contract `scope` event, rock-pages notice | Built and tested. The scope step runs before drafting; other-team and unrelated turns get one fixed line and no drafting call |
| Sign-in on the service host (5A) | `src/service/session.ts`, `src/adapters/auth0/code-flow.ts` | 9 tests: PKCE, one-use state, return only to the Rock origin, `__Host-` HttpOnly Secure SameSite=Lax cookie, wrong-instance tokens refused, staff asked on every request |
| Structural drift (D6) | `src/domain/template-structure.ts` | Wording edits no longer stop a draft; structure changes do |
| ADR renumber (H1) | `docs/adr/0016-ask-rock-wire-contract.md` | Done, with a "Since proposed" section |
| Auth0 host entry | [rock-auth0 #143](https://github.com/favorchurch/rock-auth0/pull/143) | Open, `rico-favor` requested, **not merged** |
| Page scope notice | rock-pages `85df48f6`, `4b152316` | Applied to Rock Preview, verify OK, second apply `Changes: 0` |

Not built: the Basecamp filer (7A), counts by scope kind (guardrail layer 6),
the download route, and the page's allow-list change to the new host. Each
waits on something below.

## Correction

The Gate 1 record says ticket 21 is wrong that the tenants are separate. That
was too strong. rock-auth0's `docs/sso/auth0-tenants.md` records two tenants:
production `favorchurch.au.auth0.com` and preview
`favorchurch-preview.au.auth0.com`, whose Actions are pushed by hand. What the
Gate 1 record read, that Rock Preview's own sign-in runs through the production
tenant's host table, may still hold. So which tenant the Ask Rock preview
application lives on is a choice for Rico:

- **Preview tenant:** keeps preview apart from production. Staff sign in once
  more, because their Rock sign-in session is on the other tenant.
- **Production tenant:** sign-in is near-silent for someone already in Rock.
  It adds a preview application to the tenant production runs on.

[rock-auth0 #143](https://github.com/favorchurch/rock-auth0/pull/143) works
for either.

## Blockers and owner steps

Each names who acts and where. No secret should be pasted into chat; each is
entered by its owner directly into the store named.

1. **State store: Redis, on Favor's own server; code ready, owner steps
   left.** See "Redis preflight" below. Owner (whoever runs
   `redis.favor.church`): create a scoped ACL user, turn on persistence, arm
   the ledger, and enter `REDIS_URL` in Vercel. Until then no live write to it
   has been made from here.
2. **Auth0 application (Rico).** Choose the tenant (above). Create a Regular
   Web Application there with callback
   `https://ask-preview.favor.church/v1/auth/callback`. Review and merge
   [rock-auth0 #143](https://github.com/favorchurch/rock-auth0/pull/143), and if
   the preview tenant is chosen, push the rebuilt Post-Login Action to it by
   hand. The client secret goes straight into Vercel as
   `AUTH0_CLIENT_SECRET`.
3. **DNS (whoever holds Cloudflare for favor.church).** CNAME
   `ask-preview.favor.church` to Vercel, then add the domain to the project.
4. **Who may use Ask Rock: decided.** The founder: anyone who can see the
   internal version of Rock, not "staff". The service asks Rock on every
   request (`InternalRockAccess`, `src/adapters/rock/internal-access.ts`),
   evaluating Rock's own View rules for Internal Homepage (Page 12) then the
   Rock RMS site (Site 1). It needs a read-only preview Rock key held by the
   service (`ROCK_API_URL`, `ROCK_API_KEY`), a secret its owner enters in
   Vercel. **Open (founder and Rico):** the page itself, Page 1200, sits under
   the Staff-Tier Root (Page 1071), which is narrower than internal Rock. It
   leaves out Staff Workers, Staff Like Workers and the Department Admin
   groups, so some people the service would allow cannot open the page. Either
   move the page under an anchor that inherits internal Rock, or widen 1071 in
   `rock-security`.
5. **Basecamp sandbox: found, already there.** The founder said "any, check
   where it can be". Read-only, 2026-12-02: project 49756851, "RI SANDBOX
   (test only, not the request pipeline)", invite-only, made on 2026-12-01
   and recorded in `docs/architecture/deployment-topology.md`. Filing in
   preview goes there and nowhere else. Still needed: the Launchpad
   integration, its secret in Vercel, and the filer itself. Until then the
   routes draft and never file. Nothing in Basecamp was created or changed.
6. **Spend alert: none in-app (founder). Rate-limit hits: shown.** Every usage
   record now carries `failure` (`rate_limited`, `overloaded`, and so on). A
   person who hits a limit is told "Ask Rock is busy right now. Try again in a
   minute." (`busy`, retryable). `GET /v1/admin/model-usage?days=N` gives calls,
   failures and rate-limit hits per day, counts only, to the Rock people
   listed in `RI_USAGE_VIEWERS` and to nobody else (a `404`). Who is on that
   list is the founder's call.

When 1 to 4 are done, the entrypoint can mount the routes and a connected
preview can be checked signed in with the Vercel CLI and ego-browser. Until
then the deployed service answers `/health` only, as `AGENTS.md` says.

## Redis preflight (2026-12-02)

The founder: Redis stays the state store, on infrastructure Favor already
has. The credential supplied for local work (in the main checkout's ignored
`.env.local`, names only: `REDIS_URL`, `REDIS_KEY_PREFIX`) is **not Upstash**.

**What it is** (read-only probe; no key read, nothing written):

| Check | Result |
|---|---|
| Provider, hosting | Self-hosted Redis 6.0.16, standalone, `redis.favor.church:6380`, a DigitalOcean droplet in Singapore, resolved directly (not proxied) |
| Transport | TLS 1.3, Let's Encrypt certificate valid to 2027-01-15, verified by hostname |
| Local connectivity | Yes. From this Mac: first command with TLS and AUTH 516 ms, then about 76 ms median |
| Vercel connectivity | **Verified 2026-12-03.** A branch preview in `sin1` read a key as `ri-preview` over TLS (below) |
| REST compatibility | None: no REST interface. Added a native client instead (below) |
| Credential | Password only, so it signs in as `default`, the **only** user, with every command on every key |
| Shared with | Other applications: 3,357 keys and 17 clients at the probe. Which ones was not looked into: that would mean reading their keys |
| Eviction | `noeviction`, no memory cap: nothing is dropped to make room |
| **Persistence** | **AOF off; no snapshot since the server started 10 days ago.** A crash or restart loses everything written since |
| Cost | No per-command charge; the droplet's cost is not this project's to see |
| `REDIS_KEY_PREFIX` | Set to a three-letter placeholder (`XXX`). It is Favor's namespace convention on this server (see "The key prefix" below); the service now honors it and refuses the placeholder |

The rock-mcp Upstash database is the other Redis Favor has, and it is not
suitable: Upstash's Free plan (one database per account, 500,000 commands a
month), shared by rock-mcp, fluro-mcp, vote-favor-church and merch-v2 in
production through one full-access token, with eviction on.

**Isolation.** The `ri:<environment>:` prefix keeps keys apart, but it is
not a security boundary: the supplied `default` credential could read, change
or delete every other application's keys. Redis 6 can enforce a boundary with
an ACL user. Owner step, on the server, not done from here:

```
ACL SETUSER ri-preview on >(a new password) ~ri:preview:* -@all +get +set +del +zadd +zrangebyscore +zremrangebyscore +ping +auth
```

Then `REDIS_URL=rediss://ri-preview:(password)@redis.favor.church:6380` goes
into Vercel by its owner. The client signs in with a user name when the URL
has one (tested). Make the ACL persistent on the server (`ACL SAVE` with an
`aclfile`, or the config file), or a restart loses the user as well.

**Durability, and the spend limit.** An empty ledger reads as "nothing spent",
so losing the ledger in a restart would reopen the whole US$120. Two fixes:

1. *Owner, on the server:* `appendonly yes` with `appendfsync everysec`
   (at most about a second lost), or at least a snapshot schedule.
2. *Built here:* live calls now need the ledger to be **armed**. An operator
   writes `SET ri:preview:model-usage:armed (marker)` after checking
   the period's spend at the vendor, and sets the same marker as
   `RI_USAGE_LEDGER_ARMED`. The marker never expires and lives with the
   records, so a wiped store loses it and every live call is refused until
   someone checks spend and arms again. A restore to an older snapshot keeps
   the marker but not later records; only persistence closes that, which is
   why fix 1 is still needed.

**Built and tested** (synthetic data, mock model, fake Redis in memory that
speaks the real protocol; no test reaches a network):

- `src/adapters/redis/resp-client.ts`: Redis's own protocol over verified
  TLS, no new dependency, `rediss://` only, password never in an error,
  reconnects after a dropped connection, answers concurrent callers in order.
- The state store and the usage ledger take either client unchanged;
  `chooseRedisBackend` refuses a deployment that sets both REST and
  `REDIS_URL`.
- Across two service instances on one Redis: sign-in on one, recognised on
  the other; conversation and draft continued on the other; every state
  write has an expiry; the same confirmed filing sent to both files once;
  usage records written by one, read by the other; a session from one
  environment is refused in another.
- Live, read-only, with the new client against `redis.favor.church`: `PING`
  and a `GET` of an absent `ri:` key. No write was made, because the only
  credential is the server-wide `default` one.
- `vercel.json` now pins functions to `sin1`, next to the Redis. A turn makes
  about 9 to 13 Redis round trips; from the default `iad1` that is roughly
  2 to 3 seconds of waiting.

**Commands per step, measured:** sign-in 4, readiness 1, turn 9 (13 live:
each of the turn's two model calls adds the spend read and the marker check),
draft read 2, field edit 3, filing 5.

**Cost projection.** On Favor's own server Redis costs nothing per command.
For scale against the US$120 Claude budget: if a turn costs about US$0.02 in
model spend (an assumption, not a measurement: two calls, a few thousand
input tokens with the shared instructions cached, a few hundred output), the
limit allows about 6,000 turns a month. That is about 6,000 × 13 + sign-ins
and reads, under 120,000 commands a month: within Upstash's free 500,000, or
about US$0.24 a month on its pay-as-you-go rate (US$0.20 per 100,000), if
Upstash were ever used instead. Data: drafts and conversations expire within
30 days; the ledger keeps 70 days, about 5 MB at that volume.

**Upstash nonprofit pricing.** No nonprofit programme found. Upstash has an
open-source credit programme and a startup programme listed by third
parties; neither clearly fits a church. Free: 500,000 commands a month,
one database per account (already used by rock-mcp's database). Not needed
while the self-hosted server is used. No account, card or plan was touched.

### The key prefix (researched 2026-12-02, at Rico's request)

`REDIS_KEY_PREFIX` is how every Favor app on `redis.favor.church` keeps to its own
namespace. Verified by reading the code of `connect.favor.church`
(`src/constants.server.ts`), `runsheet.favor.church` (`src/constants/server.ts`),
`bible.favor.church` (`lib/cache/redis.ts`) and `connectsignups.favor.church`
(`utils/rock/objectCache.ts`). `forms.favor.church` has it set in Vercel too. Each one uses
`REDIS_KEY_PREFIX` when it is set, and otherwise `<app>:prod:`,
`<app>:preview:<branch>:` or `<app>:local:`. `connect.favor.church` also writes
into Connect Signups' `csn:` namespace on purpose, to invalidate its cache, so
these names work like a registry other apps rely on.

A read-only `SCAN` of the server (key names counted by first segment only; no key
or value printed) found 3,375 keys:

| Namespace | Keys |
|---|---|
| `connect:prod` | 3,100 |
| `rsvp:prod` | 103 |
| `readmybible:prod` | 69 |
| `csn:prod` | 48 |
| `rsvp:preview` | 40 |
| `connect:preview` | 7 |
| `rsvp:local` | 5 |
| `staff:preview` | 2 |
| `csn:preview` | 1 |

So **this server holds production data** for Connect, RSVP, Read My Bible and
Connect Signups. No key starts with the supplied value, and no key starts with `ri:`.

What changed: `src/config/key-prefix.ts` resolves the prefix. If
`REDIS_KEY_PREFIX` is set, the service uses it, but only when it has the shape
`<app>:<environment>:` and one segment names the deployment's environment
(`preview`, or `prod` or `production`). Otherwise the service refuses to start (503,
logged without the password). That refuses the current placeholder, and it refuses a
preview deployment given a production prefix. Unset, the prefix is `ri:preview:` or `ri:prod:` (changed 2026-12-03 after independent review, so an unset value matches the ACL). The ACL
user's key pattern must be the same prefix followed by `*`.

**Decided (founder, 2026-12-02): `ri:preview`.** The service reads it as
`ri:preview:` (a missing trailing colon is added). It follows the convention, and
no key on the server uses it. Still to do: put it in Vercel as `REDIS_KEY_PREFIX`
next to the scoped `REDIS_URL`, and give the scoped ACL user the key pattern
`~ri:preview:*`.

### Scoped user created and set in Vercel (2026-12-02, founder-authorized)

- **Server ACL, before:** Redis 6.0.16, one user (`default`), no `aclfile`.
- **Created:** `ri-preview` with
  `ACL SETUSER ri-preview reset on #<sha256> ~ri:preview:* -@all +get +set +del +zadd +zrangebyscore +zremrangebyscore +ping`.
  The password was generated locally and never printed. The server got only its
  SHA-256, so the clear password never reached it or its logs.
- **Verified as `ri-preview`, live:**
  - Allowed: PING, the state store's set, get and set-if-absent, and the ledger's ZADD,
    ZRANGEBYSCORE and ZREMRANGEBYSCORE, all under `ri:preview:acl-check:<random>:`
    with a 60-second expiry, then deleted. Nothing was left behind.
  - Refused with `NOPERM`: GET on `connect:prod:…` and `ri:deployed-preview:…`, SET
    outside the namespace, KEYS, SCAN, CONFIG, ACL and EXPIRE.
- **Vercel** (`request-intelligence-preview`, Production and Preview, the targets
  of `RI_ENVIRONMENT`), entered through the signed-in dashboard by the founder's
  instruction:
  - `REDIS_URL`: sensitive (cannot be revealed), the scoped user's URL. It was
    pasted from a private file that was deleted afterwards.
  - `REDIS_KEY_PREFIX`: config, `ri:preview`.
  - Checked through the API (names, types and targets only).
- **Not done, still owner actions:**
  - **Persisting the user.** With no `aclfile`, `ACL SAVE` cannot work, and a
    server restart deletes `ri-preview`. Ask Rock then fails closed: its sign-in
    to Redis is refused. Fix it with an `aclfile` (then `ACL SAVE`), or with
    `CONFIG REWRITE`. The latter rewrites the shared server's `redis.conf`, so it is
    the Redis owner's call.
  - **AOF persistence.**
  - **Arming the ledger.** Only needed before live model calls; `RI_MODEL_CALLS`
    is `mock`.
- **Rotating the password:** run `ACL SETUSER ri-preview resetpass #<new sha256>`
  with the admin credential, then replace `REDIS_URL` in Vercel.

### First deployment with the Redis variables (2026-12-03, founder-authorized)

The push of `8f210e5` built `dpl_9XZviBAACDz8kfuji87VCdHuLE9u`
(`request-intelligence-preview-jmlg71p8s-favor-church.vercel.app`, behind Vercel
sign-in), READY.

- **Verified:** `GET /health` answered 200 with
  `{"status":"ok","environment":"deployed-preview","modelMode":"mock"}`, served
  from `sin1`. So the deployment read `REDIS_URL` and `REDIS_KEY_PREFIX=ri:preview`,
  accepted both and built the Redis store: a refused prefix or backend would have
  answered 503 and logged "Refusing to serve". Runtime logs for the deployment
  were empty.
- **Then verified: Vercel reaches the Redis.** With the founder's go, a
  temporary route, `GET /v1/diagnostics/state-store`, read one key
  (`ri:preview:diagnostics:reachability`, absent, nothing written) and answered
  only ok or failed. It was mounted only where `VERCEL_ENV` is `preview`, behind
  Vercel sign-in. Commit `59a5710` built `dpl_BGC93c5cM4mJd7ffmmS4tTrvRq11`
  (`request-intelligence-preview-le2lr6rs8-favor-church.vercel.app`), which
  answered `200 {"store":"ok"}` from `sin1` on 2026-12-03 12:24 UTC, with no
  runtime logs. That proves the network path from Vercel, TLS, the `ri-preview`
  sign-in and its key pattern together. The public address answered `404` for
  the same path.
- **The route is removed** in the next commit, a revert of `59a5710`, so the
  pull request adds no diagnostics path and `AGENTS.md` stays true. Run the
  check again after a Redis restart by reverting the revert on a branch.
- **Still open:** persisting the `ri-preview` user and AOF (Redis owner), so a
  restart does not undo this.

## Code review (2026-12-02, `/code-review`, before readiness)

Seven important findings, all fixed, each with a test that fails on the code
before the fix:

| Finding | Fix |
|---|---|
| A draft whose filing was `unknown` could be reworked by a later turn and filed again | A turn reworks a draft only if it was never sent |
| A status check during a slow filing reopened the draft, letting a second submit file again | Only `unknown` is reconciled; an in-flight `submitting` is left alone |
| Login CSRF: anyone's callback link could sign someone else in as the sender | `__Host-ri_signin` cookie holds a hash of the state; the callback must present it |
| A turn whose store failed mid-way stayed "still answering" for a day | The turn claim is released on any exception |
| A late `close` from a replaced Redis connection dropped the new one | Socket events act only for the current socket |
| `REDIS_URL` was documented but the entry point never used it | `api/index.ts` chooses the backend, refusing both at once |
| Rock rules naming one person were ignored | Matched through the person's aliases, read only when such a rule exists (none on rock-preview today) |

Nits: a retired template now answers 422 instead of 500; an unarmed ledger
answers `model_unavailable`, not retryable, pointing to Basecamp. **Not
fixed:** two edits to one draft at the same instant can lose one of them (no
duplicate filing results). It needs an atomic compare-and-set on Redis.

## Verified, read, not done

- **Verified:** `pnpm run check` (459 tests after the internal-Rock check and rate-limit visibility), rock-pages package tests (55),
  the `scope` harness section with axe at zero violations in desktop light and
  mobile dark, `pnpm test` in rock-auth0, the Rock Preview apply and verify,
  the Vercel deployments listed in PR #43.
- **Read, not verified:** that Upstash offers no free plan beyond the plans
  the marketplace API lists for this team's installation.
- **Not done:** anything signed in against the service, because no deployment
  can sign anyone in yet; any Basecamp write; any model call.
