# Ask Rock: infrastructure assessment and decision readiness

**Date:** 2026-12-03. **Mission:** read-only reconnaissance and decision
preparation (founder directive, 2026-12-03). **Branch:**
`ccr-25ac71d9-h4ry9y`, PR [#43](https://github.com/favorchurch/request-intelligence/pull/43).
Previous handoff: [2026-12-02-ask-rock-connected-preview-build.md](2026-12-02-ask-rock-connected-preview-build.md).

**Status: READY FOR INFRASTRUCTURE DECISIONS.** Nothing here needs another
round of discovery before the founder decides. The decision sheet is
[section 13](#13-decision-sheet).

Markers used below: **[V]** verified in this session, with how; **[R]** read
in a file, issue or doc, not checked live; **[I]** inferred; **[?]**
unresolved.

## 0. What this mission did and did not do

- **Read-only on all shared infrastructure.** Redis: `INFO`, `CONFIG GET`,
  `ACL USERS`, `LASTSAVE`, `DBSIZE`, and per-key `SCAN`/`TYPE`/`TTL`/`MEMORY
  USAGE`, grouped by namespace. No key value was read and nothing was
  written. Vercel: project, domains and deployments through the connector.
  DNS and the TLS certificate: public lookups only.
- **Not done:**
  - no `CONFIG SET` or `CONFIG REWRITE`, `ACL SAVE`, restart or AOF change;
  - no credential rotation;
  - no Auth0, Cloudflare, Rock or Basecamp change;
  - no model call;
  - no production deployment.
- **Code changes, preview branch only.** The fixes for the independent
  review's findings are pushed to the PR branch (section 10). The only
  deployments they created are sign-in-protected branch previews.
- **Helpers.** Two read-only subagents and three independent `pi-reviewer`
  passes (GPT-6.1 Terra, read-only, on clean exports of the branch with no
  credentials in reach).
- **Secrets.** No credential value appears in this document, the PR, the
  logs or chat.

## 1. Current-state architecture

```mermaid
flowchart LR
  subgraph Rock["Rock RMS"]
    RP["Rock Preview<br/>Page 1200 Ask Rock shell<br/>(applied, shows 'not connected')"]
    RPROD["Rock production<br/>(no Ask Rock page)"]
  end
  subgraph Vercel["Vercel team favor-church"]
    VP["Project request-intelligence-preview<br/>sin1, Node 26.x<br/>branch previews: Vercel SSO<br/>public alias: request-intelligence-preview.vercel.app"]
  end
  subgraph DO["DigitalOcean droplet, Singapore (139.59.193.136)"]
    R[("Redis 6.0.16 :6380 TLS<br/>no RDB, no AOF, no aclfile<br/>noeviction, no maxmemory")]
    WP["LiteSpeed / WordPress<br/>events + conference [R]"]
    CB["certbot renew hook<br/>restarts Redis [R]"]
  end
  subgraph Apps["Other Favor apps on Vercel"]
    C["connect.favor.church"]
    RS["rsvp.favor.church"]
    B["bible.favor.church"]
    CS["connectsignups"]
    RUN["runsheet"]
  end
  VP -- "ri-preview user<br/>~ri:preview:* 7 commands<br/>(only /health mounted)" --> R
  C & RS & B & CS & RUN -- "default user<br/>all keys, all commands" --> R
  CB -. restart .-> R
  RP -. "allow-list points at vercel.app,<br/>not connected" .-> VP
  A0["Auth0 tenants<br/>favorchurch / favorchurch-preview<br/>no Ask Rock app"] -.-> VP
  BC["Basecamp<br/>RI SANDBOX verified read-only<br/>no OAuth app, no filer"] -.-> VP
  CL["Claude API<br/>no workspace, key or limit provisioned"] -.-> VP
```

## 2. Infrastructure and authorization inventory

| Resource | What this session can reach | Identity | Read-only checks done | Gaps |
|---|---|---|---|---|
| Vercel team `favor-church` | Connector (MCP) and CLI | `rico-favor`, a team member **[V]** | Project, domains, deployments, env names | — |
| Vercel project `request-intelligence-preview` | Same | — | Region `sin1`, Node 26.x, SSO protection `all_except_custom_domains`, domains: 3 × `*.vercel.app`, env vars `RI_ENVIRONMENT`, `RI_MODEL_CALLS=mock`, `REDIS_URL` (sensitive), `REDIS_KEY_PREFIX` **[V]** | Node 26 vs docs' Node 22 (`engines >=22.12`, so allowed) |
| `redis.favor.church` | Redis protocol only, as `default` (admin, from the founder's `.env.local`) and `ri-preview` (in Vercel only) | — | Full metadata probe (section 3) **[V]** | **No SSH, no DigitalOcean API or CLI.** The config file, the systemd unit, the certbot hook, backups and disk can't be seen from here |
| Cloudflare `favor.church` zone | `cloudflared` binary only; no API token found | — | Public DNS: Cloudflare nameservers; `ask-preview` is NXDOMAIN **[V]** | DNS-edit access not available in this session |
| Auth0 | No CLI or Management API credential in this session | Tenants are administered through `app@favor.church` **[R]** (rock-auth0 `docs/sso/auth0-tenants.md`) | Read the repo and PR only | Tenant admin access |
| GitHub `favorchurch` | `gh` | `mbtiongson1` (reads); commits author as `rico-favor` | Issues, PRs, code search | `rsvp.favor.church` repo returns 404 for this login |
| Basecamp | claude.ai Basecamp connector (read) | Founder | Sandbox verified read-only on 2026-12-02 **[R]** | No Launchpad OAuth app for the service |
| Rock | `rock-favor` skills, Rock MCP | — | **Not used** in this mission (nothing needed a Rock read) | Read-only Rock Preview REST user for the service not created **[R]** |
| Claude Console | None from here (hard limit: no model calls) | Org owner: founder **[R]** | — | Workspace, key, spend limit not provisioned **[R]** |
| Upstash | Through the Vercel Marketplace integration | — | Plans and usage read on 2026-12-02 **[R]** | The free database belongs to rock-mcp |

The founder's 2026-12-03 directive authorizes using these accounts, whoever
they're registered to. Where an action below is assigned to someone, it's
because of **access this session doesn't have** (root on the droplet, DNS
edit, Auth0 tenant admin, Console owner), not because of whose name is on the
account.

## 3. Redis: what the server actually is

### 3.1 Facts (probe at 2026-12-03 14:24 UTC, as `default`) [V]

| Area | Finding |
|---|---|
| Version and host | Redis 6.0.16 standalone, `/usr/bin/redis-server`, Linux 5.15.0-161 (Ubuntu 22.04 package build, gcc 11.4) **[V]**; systemd unit `redis-public.service` **[R]** (connect#291) |
| Config source | `config_file=/etc/redis/redis-public.conf` **[V]**; password file `/etc/redis/redis-public.env` **[R]**. **No copy in any repository** **[R]** (searched across the org). The live file on the droplet is the only source |
| Network | TLS only (`port 0`, `tls-port 6380`), `bind 0.0.0.0`, `protected-mode yes`, no client certificates (`tls-auth-clients no`) **[V]** |
| Uptime | 12 days. Started **2026-11-21 12:43 UTC** (`LASTSAVE` equals the start time; no save has happened since) **[V]** |
| RDB snapshots | **Off**: `save ""`. `rdb_last_bgsave_time_sec -1` (never ran), 6.56 million changes since the last save **[V]** |
| AOF | **Off**: `appendonly no` (would use `appendfsync everysec` if turned on) **[V]** |
| Data directory | `dir /var/lib/redis-public`, `dbfilename public-dump.rdb` **[V]**. Whether an old dump file exists there can't be seen from here **[?]** |
| ACL | Users `default` and `ri-preview`; `aclfile ""` **[V]**. `ri-preview` lives in memory only |
| Memory | 4.86 MB used (peak 37.6 MB) of 7.75 GB system RAM; `maxmemory 0`, `noeviction`, 0 evictions **[V]** |
| Keys | 3,307 keys, 2,720 with an expiry; 804,237 expired since start; hit rate 75% **[V]** |
| Clients | 21 connected, **all as `default`** (one was this probe) **[V]**. No app other than Ask Rock uses a scoped user |
| Replication | Master, no replicas **[V]** |
| Logs | `/var/log/redis/redis-public.log` **[V]** (not readable from here) |
| TLS certificate | Let's Encrypt, valid 2026-10-17 to **2027-01-15** **[V]** |

### 3.2 What a restart does

AOF being off doesn't by itself prove data loss on restart. The full
picture does:
- RDB snapshots are off **[V]**;
- with no save points, a normal shutdown does not save either (Redis 6
  default) **[I]**;
- the start time shows no snapshot has been taken since **[V]**.

**So a restart loses every key on the server, and the `ri-preview` user with
them.**
- **Exception [?]:** if `/var/lib/redis-public/public-dump.rdb` survives from
  an earlier configuration, Redis would load that old snapshot at startup.
  That would bring back stale data, which is worse in some ways (an old
  usage ledger, for example).
- **Caveat [?]:** the config file could differ from the runtime settings,
  for example if `save ""` was set at runtime. Without SSH this can't be
  checked.

**Restart triggers:**
- **The certbot hook** `reload-redis-public.sh` restarts Redis on every
  certificate renewal **[R]** (connect#291).
- **Next renewal:** certbot renews about 30 days before expiry, so **around
  2026-12-16 [I]**.
- **Unattended kernel or package updates [I].** The 2026-11-21 start wasn't a
  renewal, since the certificate is from 10-17, so something else restarted
  it **[?]**.
- **Earlier incident:** on 2026-08-18 the certificate expired and Redis was
  down for about 13 hours with no alert **[R]** (connect#291).

### 3.3 Consumers (code read by a subagent, numbers from the probe)

| Namespace (keys now) | App | Use | Authoritative? | Restart / loss impact | Evidence |
|---|---|---|---|---|---|
| `connect:prod` (3,157; **487 never expire**) | connect.favor.church | Rock object cache, sessions, rate pool, check-in locks. **Connect Together:** calendar issues and retry queue, sync cursor, sync mode, provisioning pause, idempotency, room and weekly locks | **Mixed. Connect Together state is authoritative** ("not a cache… exist nowhere else") | Caches: slower, more Rock load (#291 saw Rock 500s). **Connect Together: permanent loss** of open calendar issues and retry history, sync mode falls back to `off`, missed changes | connect `CACHE-ARCHITECTURE.md:792-866`, `src/constants.server.ts:69-79` **[R]** |
| `rsvp:prod` (58; 46 never expire), `rsvp:preview` 40, `rsvp:local` 5 | rsvp.favor.church | Caches; **PIN-attempt counters** | Caches rebuildable; counters are a security control with a Supabase fallback | Cold caches; brute-force counters reset | Local checkout from 2026-10-10 only (repo 404 for this login) **[R, stale]** |
| `readmybible:prod` (18, all expire) | bible.favor.church | Rock caches, markers, throttles | Cache | Slower only | `lib/cache/redis.ts:9-37` **[R]** |
| `csn:prod` (36), `csn:preview` 1 | connectsignups | Rock cache, groups snapshot, intake lock | Cache + lock | 503s while Redis is down; data loss harmless | `utils/rock/objectCache.ts:53-54` **[R]** |
| shares `connect:` | runsheet | Rock cache, sessions | Cache | Slower; **shares connect's version key unless `REDIS_KEY_PREFIX` is set**, so each app's writes can empty the other's cache **[?]** | `src/constants/server.ts:39-49` **[R]** |
| `staff:preview` (2, ~352-day expiry) | unknown | — | — | — | No code found **[?]** |
| `ri:preview` (**0 keys**) | Ask Rock | Sessions, conversations, drafts, filing claims, usage ledger | Mixed (section 4) | Fails closed | This branch |

**Inferred [I]:** the 2026-11-21 restart probably erased Connect Together's
permanent state. The 487 non-expiring keys present now were written after
that date. Nobody appears to have noticed. **[?]** Whether anyone did is
unknown.

**Effect of turning on AOF (`everysec`):**
- It protects every authoritative key above.
- It's harmless for caches: restored entries still expire.
- Cost: write volume from connect's rate pool, about 1 s of loss on a crash,
  and a background rewrite fork, trivial at this 5 MB dataset.
- **Two cautions.** The setting must also be written into
  `redis-public.conf`, or the next restart quietly drops it. And bible's
  restore runbook says "Flush". On this shared server that must mean only
  `readmybible:*` keys, never `FLUSHALL`.

## 4. What Ask Rock actually needs to keep

| Record | Key family | Lifetime | Class | If lost |
|---|---|---|---|---|
| Sign-in session | `session:*`, sign-in state | Hours | Ephemeral | Person signs in again |
| Turn dedupe (replay of a retried turn) | `ask-rock:turn:*` | 24 h | Ephemeral, cost-relevant | A retried turn may call the model again: small extra spend |
| Conversation | `ask-rock:conversation:*` | 30 days | Working state | Person restarts the conversation; annoying, not harmful |
| Draft and its confirmation | `ask-rock:draft:*` | 30 days | Working state | Unfiled draft lost; person retells it |
| **Filing claim, `submitting` / `unknown`, receipt** | `ask-rock:filing:*`, draft `filing` | 30 days | **Authoritative for duplicate prevention**, until filing is reconciled against Basecamp | **Can cause a second Basecamp request** unless the filer can find the first one by its key (decision 5) |
| Draft lock | `ask-rock:draft-lock:*` | 30 s | Ephemeral | — |
| **Usage ledger + arming marker** | `model-usage:*`, `model-usage:armed` | 70 days | **Authoritative for the US$120 guard** | Fails closed: no live calls until someone checks spend at the vendor and re-arms. A restore from an **old** snapshot would keep the marker but drop later records and under-count spend; only continuous persistence, or the vendor-side limit, closes that |
| Usage viewers, caches | — | — | None yet | — |

**Conclusion.**
- Ask Rock needs **durable, conditionally-writable** storage for two record
  families: filing state and the usage ledger.
- Everything else is fine to lose.
- ADR 0001 already says Basecamp is the record. If the filer writes the
  idempotency key into the Basecamp item and `find` searches for it, filing
  state becomes reconstructable from Basecamp. The ledger then stays the
  only record that must survive, with the Console spend limit as its
  backstop.

### Isolation of `ri:preview:*` on the shared server

| Threat | Protected? |
|---|---|
| Ask Rock touching other apps' keys | **Yes.** ACL `~ri:preview:*`, 7 commands; verified live, `NOPERM` outside **[V]** |
| Other apps touching Ask Rock's keys | **No.** All 20 other connections use `default`, with every command on every key **[V]**; a `FLUSHALL` or a mistaken prefix wipes Ask Rock too |
| Eviction | Not today (`noeviction`) **[V]**, but if memory fills, **writes fail for every app** |
| Resource exhaustion | **No per-user limits** exist in Redis 6 ACLs; one app can fill memory or CPU for all. Headroom is large today (5 MB of 7.75 GB) **[V]** |
| Shared failure | **No.** One droplet, no replica, no persistence, shared with WordPress, restarted by certbot **[V/R]** |
| Credential blast radius | The `default` password is shared by every app; leaking it from any app exposes all **[V]** |

## 5. Options

| | A. Shared Redis as is | B. Shared Redis, persistence and config fixed | C. Separate Redis on the same droplet | D. Dedicated Upstash database per environment | E. Durable records elsewhere, Redis ephemeral |
|---|---|---|---|---|---|
| **Exists today** | Yes | Yes (needs root) | Droplet yes, instance no | Upstash in Favor's Vercel Marketplace, yes; free slot used by rock-mcp | Basecamp as filing record: yes (ADR 0001). A transactional DB: Supabase is used by rsvp **[R]**; access unknown **[?]** |
| **Who acts** | No one | Droplet root: AOF `everysec`, `aclfile` + `ACL SAVE`, write both into `redis-public.conf`, `maxmemory` + policy, certbot hook to reload TLS via `CONFIG SET tls-cert-file` instead of restarting, config into git, alerting | Droplet root: second unit, port, conf, cert hook, firewall | Founder approves billing; any Vercel team member installs a database; env swap | Code (filer embeds key); DB access if one is used |
| **Extra cost** | US$0 | US$0 | US$0 | ~US$0.25–1/month per database at projected volume (pay-as-you-go US$0.20 per 100k commands **[R, 2026-12-02]**); needs a card or Vercel billing | US$0 (Basecamp) |
| **Isolation** | Keyspace ACL only | Same | Process: own memory cap, persistence, restarts, credentials | Full: own database, credentials, limits | Strong for filing |
| **Persistence** | None | AOF ≤ 1 s loss | AOF, own | Managed, durable | Basecamp |
| **Conditional writes for fencing** | Needs `+eval` on `ri-preview` (ACL change) | Same | Free to configure | `EVAL` supported over REST **[R]** | Native in a DB |
| **Blast radius of the change** | — | Config change on a production server shared by 5 apps: low risk at 5 MB, but must be planned | New process on a production host | None on shared infra | None |
| **Maintenance** | Unowned config, no monitoring | Still hand-run, single host, single administrator | More hand-run surface | Managed | Low |
| **Migration** | — | None | Env swap | Env swap; the REST adapter already exists and is tested on a fake transport | Filer design (needed anyway) |
| **Preview** | Acceptable for mock only, until ~2026-12-16 | Good | Good | Good | — |
| **Production** | **No** | Acceptable | Acceptable | **Best** | Complement, not alternative |

## 6. Recommendation

1. **Production state store: D**, a dedicated Upstash database for
   production. The preview gets its own Upstash database or stays on the
   shared server until filing is enabled.
   - **Why:**
     - The two records that must survive (filing state, usage ledger) need
       persistence, conditional writes and an owner.
     - The shared server today has none of those.
     - Its config lives only on the droplet, its last outage went unalerted
       for 13 hours, and its renewal hook restarts it.
     - D is the founder-approved architecture of 2026-12-02 ("Upstash stays
       the approved state-store architecture"), the code already speaks it,
       and its cost is under a dollar a month.
   - **Not C:** it costs nothing but needs the same root access as B, adds
     hand-run surface, and keeps the single-host failure.
   - **Not A for production:** at any price.
2. **Also E, in code:** design the Basecamp filer so the idempotency key is
   stored on the Basecamp item and `find` searches for it. Duplicate
   prevention then survives a total store loss.
3. **Separately, raise B with the droplet's administrator now,** whatever
   Ask Rock does.
   - Connect Together's authoritative state and RSVP's security counters are
     exposed today.
   - The next renewal restart is about two weeks away.
   - This is the most valuable single finding of the mission, and it isn't
     Ask Rock's to fix.
4. **Fencing:** add a token-conditional write (a small `EVAL` script) to the
   store port before filing is switched on. On Upstash this needs nothing
   extra. On the shared server it needs `+eval` on `ri-preview`.

## 7. Recommended target state

```mermaid
flowchart LR
  subgraph Rock["Rock RMS"]
    RP["Rock Preview page 1200"]
    RPROD["Rock production page<br/>(separate, later)"]
  end
  subgraph VercelPrev["Vercel: request-intelligence-preview"]
    VP["ask-preview.favor.church<br/>(custom domain on a branch, Auth0 at the app)<br/>branch previews behind Vercel SSO"]
  end
  subgraph VercelProd["Vercel: request-intelligence (new project, later)"]
    VPR["ask.favor.church"]
  end
  UP1[("Upstash DB: ri preview<br/>persistent, EVAL fencing")]
  UP2[("Upstash DB: ri production")]
  A0P["Auth0 favorchurch-preview<br/>Ask Rock app + audience"]
  A0["Auth0 favorchurch<br/>Ask Rock app (later)"]
  BC["Basecamp: RI SANDBOX, then the request pipeline<br/>idempotency key stored on the item"]
  CL["Claude API: dedicated workspace<br/>Console limit US$120 + armed ledger"]
  RP --> VP --> UP1
  RPROD --> VPR --> UP2
  VP --> A0P
  VPR --> A0
  VP & VPR --> BC
  VP & VPR --> CL
  SR[("Shared Favor Redis<br/>B applied by its admin<br/>(other apps)")]
```

## 8. Risks, tradeoffs, rollback

| Change | Risk | Rollback |
|---|---|---|
| Move Ask Rock to Upstash (env swap) | Preview drafts and conversations not migrated (acceptable: nothing real in them, `ri:preview` holds 0 keys) | Restore the old `REDIS_URL` and `REDIS_KEY_PREFIX` in Vercel and redeploy the previous deployment |
| B on the shared server | A wrong config line stops Redis for 5 apps; AOF adds disk writes | `CONFIG SET appendonly no`; keep the previous `redis-public.conf` (#291 left backups in `/root`); schedule it outside Sunday services |
| Add `+eval` to `ri-preview` | Lua can touch only keys within `~ri:preview:*` | `ACL SETUSER ri-preview -eval` |
| Fencing code | A bug blocks writes (fails closed) | Revert the commit; filing stays off until verified |
| Custom domain `ask-preview` | Custom domains are **not** behind Vercel SSO (`all_except_custom_domains`), so the app's Auth0 must hold | Remove the domain in Vercel and the CNAME in Cloudflare |
| Live Claude key | Spend | Console limit; disarm the ledger (delete the marker) to refuse all live calls at once; `RI_MODEL_CALLS=mock` |

## 9. Remaining blockers and their actual owners

Classes: **1** technically unavailable · **2** available, not configured ·
**3** available and within delegated authority · **4** needs a separate
production change authorization · **5** needs an infrastructure
administrator (by access, not by name).

| # | Blocker | Class | Who can actually do it |
|---|---|---|---|
| 1 | Shared Redis persistence, `aclfile`, certbot hook (B) | 5 + 4 | Anyone with root on the droplet. Every server change on record was made through `rico-favor` **[R]**; who holds the DigitalOcean account is **[?]** |
| 2 | Ask Rock store decision (D) and billing | 2 | Founder approves; any Vercel team member installs |
| 3 | Fencing write, filer key design, stuck-`submitting` recovery, recorder bound to the ledger, concurrent-turn conversation pointer | 3 | This team, in code |
| 4 | Auth0 app, tenant, audience | 5 | Auth0 tenant admin (`app@favor.church` login or a tenant Admin) |
| 5 | rock-auth0#143 merge | 4 | Needs Rico's review (standing rule); merging deploys the Action to the **production** tenant |
| 6 | DNS `ask-preview` CNAME | 5 | Cloudflare DNS-edit for `favor.church` |
| 7 | Add `ask-preview.favor.church` to the Vercel project (assigned to a branch) | 3 | Any Vercel team member, after DNS |
| 8 | Rock Preview read-only REST user for the service | 3 (Preview) | Rock admin via `rock-security` (preview only) |
| 9 | Real template catalog (#19) | 3 | This team |
| 10 | Mounting the routes in `api/index.ts` | 3 | This team, after 4, 7, 8, 9 |
| 11 | Basecamp Launchpad OAuth app + filer adapter | 2 + 3 | Founder registers; team builds |
| 12 | Claude workspace, key, Console US$120 limit, ledger arming | 2 | Founder (Console owner); arming by the team after the vendor check |
| 13 | Page 1200 audience narrower than "internal Rock" (inherits Page 1071) | 4 | Founder decides; grants live in `rock-security` |
| 14 | Separate production Vercel project, production Rock page, production Auth0 app | 4 | Founder authorization at release time |

## 10. Independent review results

| Pass | Reviewed | Verdict | Outcome |
|---|---|---|---|
| 1 | Whole PR (`5c4503a`) | Don't merge | CRITICAL: a turn's stale write could reopen a submitted draft and file it twice; edits too. MAJOR: stuck `submitting`; live mode without a recorder; prefix default outside the ACL. Fixed in `14e05d2` (except stuck `submitting`) |
| 2 | `14e05d2` | Don't merge | CRITICAL: status check unlocked; lease isn't a fence; unconditional release. MAJOR: failed release blocked filing; **template switch regression (mine)**; recorder not bound to the ledger. Fixed in `026e4af`, except the fence (needs a store primitive) and the recorder binding |
| 3 | `026e4af` | **Safe to keep building in preview with filing off. Not safe to switch filing on** | Remaining, all class 3 and all before filing: true fencing (token-conditional writes via `EVAL` or `WATCH`/`MULTI`/`EXEC`), an atomic or recoverable filing claim, the stuck-`submitting` recovery, concurrent turns overwriting the conversation pointer, the recorder bound to the ledger |

Every fix arrived with tests that fail on the code before it. The suite has
499 tests, plus the boundary check on 70 files and gitleaks, run locally.
CI cannot run: Actions is disabled for the organization.

## 11. Proposed ADR amendments

- **ADR 0002 (runtime and deployment):**
  - Record the state store per environment: dedicated Upstash for
    production; the shared Favor Redis allowed for a mock preview only.
  - Record the custom-domain-on-branch arrangement and that custom domains
    bypass Vercel SSO.
  - Record that the public `*.vercel.app` alias serves Vercel's production
    target in this project.
- **ADR 0001 (source of truth):** add that the filer stores the idempotency
  key on the Basecamp item, so Basecamp, not Redis, decides whether a request
  was filed.
- **New ADR, "Draft writes are fenced":** token-conditional writes for every
  writer of an existing draft. Filing is switched on only after this ships
  and is reviewed.
- **ADR 0008 (model gateway):**
  - The live gateway takes one ledger object for both recording and
    reading.
  - Live use needs both the Console workspace limit and an armed ledger.
  - Use an API key for now: the planned federation rule matches only Vercel's
    preview target, but the public and custom domains here are served by the
    production target **[R]**.
- **Records to correct in the same PR:**
  - `AGENTS.md` deploy facts (done in this PR);
  - `docs/architecture/deployment-topology.md` ("Chosen, not connected");
  - the issue map ("Upstash Redis for state");
  - the guardrails handover claim that the US$120 limit exists.

## 12. Implementation and release sequence

Each step ends with evidence recorded in the PR.

1. **Infrastructure decisions:** the founder answers section 13.
2. **Approved configuration changes:**
   - (a) The droplet's administrator applies B, with a written change plan
     and rollback, outside service hours.
   - (b) An Upstash database for Ask Rock, preview first.
   - (c) Swap the Vercel env vars and verify with the same temporary,
     reverted check route used on 2026-12-03.
3. **Code before connection (class 3):**
   - fencing write;
   - filer with the idempotency key on the item;
   - stuck-`submitting` recovery;
   - recorder bound to the ledger;
   - conversation pointer under the lock;
   - real template catalog.
   A fourth independent review and `/code-review` follow.
4. **Connected Rock Preview:**
   - Auth0 preview app and audience; DNS; domain on a branch;
   - Rock Preview read-only REST user;
   - mount the routes;
   - point the page allow-list at `ask-preview.favor.church`.
5. **Authentication and authorization verification:**
   - signed-in, not-internal and anonymous cases;
   - cross-environment session refusal;
   - CSRF/Origin checks against the live preview.
6. **Controlled Claude provisioning:**
   - dedicated workspace with a Console limit of US$120;
   - API key into Vercel (sensitive);
   - arm the ledger after reading spend;
   - one supervised live turn on preview, then usage read back.
7. **End-to-end:** compile a request with synthetic content, file it into
   RI SANDBOX, then:
   - verify the receipt;
   - drop the connection mid-filing and confirm a single filing;
   - wipe-and-recover drill on the preview store.
8. **Production release authorization:**
   - separate project, production Auth0 app, production Rock page;
   - security-owner acceptance documented;
   - the founder's explicit sign-off.
9. **Production deployment and live testing together with the founder.**
10. **Monitoring and rollback verification:**
    - runtime-error alerts;
    - Console usage;
    - Redis or Upstash metrics;
    - a rehearsed rollback (redeploy previous, disarm the ledger, mock
      switch).

## 13. Decision sheet

1. **Where does Ask Rock keep durable state?**
   - Options: A shared as is · B shared, fixed · C separate on the droplet ·
     D dedicated Upstash · E Basecamp as filing record (complements any).
   - **Recommend D for production, plus E.** The preview may stay on the
     shared server, filing off, until D is provisioned.
   - Consequence: under US$1 a month and a billing approval; no change to
     shared infrastructure for Ask Rock.
2. **Raise the shared server's persistence (B) with its administrator now?**
   - Options: yes, before the ~2026-12-16 renewal · later · no.
   - **Recommend yes, now.** Connect Together's permanent state and RSVP's
     PIN counters are exposed regardless of Ask Rock.
   - Consequence: a planned change on a production server five apps use; it
     needs that administrator's time and a rollback plan.
3. **Approve adding a fencing primitive (`EVAL`) before filing is switched
   on?**
   - **Recommend yes.** It's needed on any backend. On the shared server it
     also means `+eval` on `ri-preview`.
   - Consequence: filing stays off until it ships and is reviewed.
4. **Auth0 for the preview:**
   - Options: `favorchurch-preview` with its own Ask Rock API audience, the
     Action pushed by hand from the branch (main lags) · `favorchurch` (near
     silent sign-in, touches production).
   - **Recommend `favorchurch-preview` with its own audience.**
   - Consequence: one more sign-in for staff; rock-auth0#143 still needs
     Rico's review before any merge, and its merge deploys to production.
5. **Basecamp filer design:**
   - **Recommend storing the idempotency key on the Basecamp item and
     searching for it in `find`.**
   - Consequence: a store loss can't cause a duplicate; it needs a field
     Basecamp keeps (to be confirmed in the sandbox).
6. **Stuck `submitting` drafts:**
   - Options: leave stuck until the 30-day expiry · treat as `unknown` after
     a threshold and reconcile.
   - **Recommend reconciling after 15 minutes**, longer than any function
     can run.
   - Consequence: safe only with decision 5.
7. **Claude credential:**
   - Options: API key in a dedicated workspace · federation.
   - **Recommend an API key now**, because the federation rule wouldn't match
     the production-target domains.
   - Consequence: a long-lived secret in Vercel (sensitive), rotated on a
     schedule.
8. **Public alias `request-intelligence-preview.vercel.app`:**
   - Options: keep (serves `/health` and 404s) · remove once
     `ask-preview` exists.
   - **Recommend removing it from service once `ask-preview` is live**, so
     the only public door is behind Auth0.
9. **Page 1200's audience:**
   - Options: move the page · widen Page 1071 (a production grant in
     `rock-security`).
   - **Recommend moving the page.** It keeps grants unchanged.

## 14. Contradictions found (to correct)

1. `AGENTS.md` deploy facts claimed:
   - no secrets set (there are now Redis variables);
   - no Rock page (Page 1200 exists on Rock Preview);
   - "the preview holds no state".
   Corrected in this PR.
2. The guardrails handover says the US$120 Console limit "exists".
   `founder-actions.md` and the evidence matrix say it isn't provisioned.
   **[?]** The Console decides which is true.
3. #21 says the tenants are separate and preview-only; an earlier handover
   said one tenant. The later handover's two-tenant reading is right **[R]**.
4. rock-pages #1233's title says "not yet applied"; its body says it's
   applied and verified.
5. The issue map and `deployment-topology.md` describe the Upstash state as
   "chosen, not connected"; the connected store is the shared server.
6. The 2026-12-02 handover's "17 clients" vs 21 today, and "10 days" uptime:
   both consistent with the 2026-11-21 start.

## 15. Handoff

- **PR:** [#43](https://github.com/favorchurch/request-intelligence/pull/43),
  branch `ccr-25ac71d9-h4ry9y`. Head at writing: the commit that adds this
  file (see the PR).
- **Code commits this session:**
  - `2437804`: prefix;
  - `59a5710`/`5c4503a`: reachability check, added then reverted;
  - `14e05d2`: review fixes;
  - `026e4af`: second review fixes.
- **Issues:**
  - [request-intelligence#21](https://github.com/favorchurch/request-intelligence/issues/21) (Auth0 and DNS asks, no reply);
  - [rock-auth0#143](https://github.com/favorchurch/rock-auth0/pull/143) (no review);
  - [connect.favor.church#291](https://github.com/favorchurch/connect.favor.church/issues/291) (the server's only operational record);
  - [rock-security#586](https://github.com/favorchurch/rock-security/issues/586) and [rock-automerge#270](https://github.com/favorchurch/rock-automerge/issues/270) (AutoMerge decisions: related in spirit only, authorize nothing here).
- **Verified this session:** Vercel reaches Redis as `ri-preview` (2026-12-03,
  `dpl_BGC93c5cM4mJd7ffmmS4tTrvRq11`); the Redis probe in section 3; the
  certificate dates; DNS; the Vercel project settings.
