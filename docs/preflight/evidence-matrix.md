# Preflight evidence matrix

What was checked during initialization on **2026-12-01** (Asia/Manila), by
which identity, against which environment, and what it showed. No secret value
appears here. Where something was not checked, it says so.

**Status words**

| Status | Meaning |
|---|---|
| **Verified** | Tested against the live system, or read from the primary source, on the date given |
| **Documented only** | Official documentation says so; not tested here |
| **Not tested** | Could have been tested with more access or a later step; was not |
| **Denied** | Tried and refused |
| **Inaccessible** | Could not be reached with the access available |

**What was written to external systems during initialization:** the GitHub
repository, its settings, ruleset, labels, milestones, issues and one pull
request. Nothing else. No write to Basecamp, Rock, Google, Auth0 or any hosting
account, and no call to the Claude API.

## Harness

| Check | Status | Evidence |
|---|---|---|
| Model and effort | Verified | Session set to Claude Fable 5.2 (`claude-fable-5-2`) at maximum effort. No substitution |
| Agent roster | Verified | One lead session. The harness's code review ran once as a forked background reviewer on the same model. No other sub-agent, swarm or workflow was started |
| Canonical `rock-favor` skill | Verified | Loaded from the `rock-favor` plugin, version 1.10.4 |
| `wayfinder`, `grilling`, `domain-modeling` skills | **Not installed in this harness** | They live in `favorchurch/rock-pages` under `.agents/skills/`. The wayfinder text was read from `origin/main` and its "chart the map" procedure followed by hand. Its live grilling step with the founder and its research sub-agents were **not** run |
| Review tooling | Verified | The harness's own code review command is available. The automated reviewer rock-steward refers to was not assumed |
| Basecamp connector | Verified, read only | Signed in as the founder, account `5049369` |
| Google Chat connector | Inaccessible | None exists in this harness |
| Working folder | Verified | `request-intelligence/` sat inside a git repository rooted at the home directory with an unrelated remote. A separate repository was initialized in the folder and its top level confirmed before any commit |

## GitHub

| Check | Status | Evidence |
|---|---|---|
| Acting account | Verified | `gh` active account `mbtiongson1`: active member of `favorchurch`, role member |
| Founder's Favor identity | Verified | `marco-favor`, created 2026-12-01. Git is configured to author commits as this identity for `favorchurch` remotes. It is **not** an organization member and can push only to `rock-steward` and `rock-dashboards` |
| Organization policy | Verified (member view) | Team plan. Members may create private repositories. Web commit sign-off required |
| Organization rulesets and Actions policy | Inaccessible | Needs organization admin scope |
| Repository availability | Verified | `favorchurch/request-intelligence` did not exist (404) before creation |
| Repository created | Verified | Private, default branch `main`, wiki off. Created by `mbtiongson1` |
| Squash only | Verified | Read-back: squash on, merge commit off, rebase off, delete branch on merge on, auto-merge off |
| Branch ruleset | Verified | Ruleset `main`, ID `28455743`, active, default branch, no bypass actors: no deletion, no force push, linear history, pull request required with squash as the only method and zero required approvals. Effective rules read back from the branch |
| Bootstrap order | Verified | Root commit pushed first, ruleset applied second. Everything after is by pull request |
| Triage labels | Verified | 42 labels: rock-steward's priority and size set, wayfinder labels, work-type and domain labels |
| Milestones | Verified | Five, `M0` to `M4` |
| GitHub Actions | **Denied by organization** | "GitHub Actions is disabled on this repository by the organization." The CI workflow cannot run. No required checks are configured |
| Secret scanning | Not available | Disabled on rock-steward as well. Gitleaks 8.30.1 is the control, run locally and in the CI workflow |
| Dependabot alerts | Not enabled | Matches rock-steward. Version-update configuration is committed |
| Repository access | Verified | Admin: the creating account and three organization owners. `marco-favor` has no access |

## rock-steward conventions inherited

| Convention | Status | Source |
|---|---|---|
| Ruleset shape | Verified | API read of ruleset `main` on rock-steward |
| Labels and their meanings | Verified | Label list; `.pi/skills/rock-triage.md` |
| Issue forms, blank issues off | Verified | `.github/ISSUE_TEMPLATE/` |
| Pull request template, `CODEOWNERS`, pre-push hook | Verified | `.github/`, `.githooks/` |
| Budget-first CI, no third-party actions, checksum-pinned tools | Verified | `.github/workflows/ci.yml`, `AGENTS.md` |
| Handoff location | Verified | `docs/handovers/` |
| Issue fog mechanism | Verified | `wayfinder` skill in rock-pages; maps and tickets in rock-steward, rock-pages and rock-dashboards |

## Basecamp

| Capability | Status | Scope | Evidence and gaps |
|---|---|---|---|
| Request pipeline project | Verified | Read | Project `47278003`, tools and nine lists read |
| Templates | Verified | Read | All seven GUIDE to-dos read in full, with update times |
| Real requests, comments, attachments | Not tested | | Deliberately not read |
| Structured mentions | Verified in templates | Read | `bc-attachment` with the mention content type. Not checked on real comments |
| QA step | Verified in one template | Read | "Content: QA Approved" on the form template. Use on real requests not sampled |
| OAuth 2 for integrations | Documented only | | Registration at Launchpad, two-week access tokens, refresh tokens. No Favor integration is registered: none found in organization code, and rock-automations records that none existed in October |
| Scoped or read-only tokens | Documented only | | Described for tokens Basecamp issues itself. Whether a registered integration can obtain one is unknown |
| Agent identity | Documented only | | An `Agent` person type with its own credential exists. Availability and cost on Favor's plan unknown |
| Webhooks | Documented only | | Per project, unsigned, ten retries then deactivated. The connector offers no webhook operation. Whether the founder's account may create one on this project was not tested |
| Event coverage for mentions, assignments, completion, steps, list moves | Documented only, partly unknown | | No mention event exists. Whether a list move is observable is unknown |
| Connector as an application credential | Not applicable | | The connector's access belongs to this harness and the founder. A deployed service cannot use it |

## Google Chat

| Capability | Status | Evidence and gaps |
|---|---|---|
| Existing Favor integration | Verified | One incoming webhook to a tech alerts space, in `favorchurch/rock-lifecycle`. It cannot send a private message. No Chat app exists |
| App authentication | Documented only | Service account with the `chat.bot` scope |
| Finding an existing direct message | Documented only | `spaces.findDirectMessage`, by numeric user ID |
| Creating a direct message as the app | Documented only | `spaces.setup` requires user authentication |
| Reaching a person who has never messaged the app | **Not verified** | Decides onboarding. Needs a live test |
| Workspace edition | **Not verified** | Chat apps need Business or Enterprise. Favor's edition is unknown |
| Other campuses' domains | **Not verified** | Requests for Global arrive in chat. Their Workspace domain is unknown |
| Idempotent send | Documented only | Client-assigned message ID. 32,000-byte limit |

## Rock RMS

All calls were read-only and went to **Rock Preview** (`rock-preview.favor.church`):
25 GET requests in total. No production call was made. No write was made in
either environment.

| Check | Status | Evidence |
|---|---|---|
| Credentials file | Verified | Present outside any repository, owner-only permissions. Production and preview key names both present |
| Preview key is not the production key | Verified | Compared by hash without printing either |
| Preview key is enabled | Verified | `People/GetCurrentPerson` returned 200 against the preview host. The script refuses to run against any other host |
| Key identity | Verified | A dedicated REST user (record type "RestUser"), not a person |
| Key permissions | Verified | Member of the Rock administration role and an API integrations role. **Administrator scope** |
| Read access | Verified | Pages, blocks, routes, HTML content, workflow types and forms, communications and templates, campuses, REST controllers: each returned one row with ID only |
| Rock as an OpenID provider | Verified | No clients configured |
| Lava application endpoints over REST v1 | Verified absent | 404 |
| Rock version | Not verified | The version endpoint tried returned 404. The rock-favor skill records 17.6.1 |
| Preview write experiments | **Skipped** | Nothing in initialization needs one, the key is an administrator, and Preview mirrors production data. A page shell cannot be provisioned until hosting and page ownership are decided |
| Email, SMS and form tooling | Exists, not exercised | The `rock-communication` and `rock-workflow-forms` skills and Rock's own tools. An inventory is a research ticket |
| Acting as a staff member through a forwarded sign-in token | Not tested | `rock-mcp` does this. Whether it covers the operations planned here is a research ticket |

**Conclusion for the Rock Preview gate.** The canonical skill is loaded, the
key is enabled, the environment is confirmed as preview, and the identity and
scope are known. The scope is wider than a deployed service should have, so
this key is suitable for a maintainer's read-only discovery and not for the
application.

## Auth0

| Check | Status | Evidence |
|---|---|---|
| Sign-in mechanism | Verified by reading | `favorchurch/rock-auth0`: a post-login Action sets Rock person claims; the redirect host selects the Rock instance |
| Preview and production tenants | Verified by reading | Two tenants, described in `docs/sso/` |
| A client for this application | Does not exist | Needs the system owner |
| Live sign-in | Not tested | No application to test with |

## Hosting and deployment

| Check | Status | Evidence |
|---|---|---|
| rock-pages deployment model | Verified by reading | `AGENTS.md` "Deploy facts": idempotent provisioners run by a person, preview by default, no automation |
| Page placement and access | Verified by reading | `create-rock-page` skill: staff-only page root, no authored access rows, fixed Guids |
| Vercel precedent | Verified by reading | `rock-mcp` README |
| Deno Deploy | Verified by reading | Named in rock-steward; that deployment was deferred |
| Any account, project, domain or secret store for this application | **Not provisioned** | |
| Keyless authentication from the host to Claude or Google | Not verified | Depends on the host |

## Claude API

| Check | Status | Evidence |
|---|---|---|
| Organizational entitlement | **Not verified** | The founder has organizational credits. Whether they are programmatic API credits is to be confirmed |
| Workspace, key, spend limit | Not provisioned | |
| Approved models | Not decided | A recommendation is in [model gateway](../architecture/model-gateway.md) |
| Retention terms | Not verified | |
| Calls made during initialization | None | No key was read, requested or used. Nothing in the scaffold can call a model |

## Existing systems checked for overlap

| System | Finding |
|---|---|
| `favorchurch/rock-automations` `experience/` | A read-only "safe capture" port for Basecamp project status. No API transport, different purpose. Its rule of refusing narrative fields is the same instinct as this system's minimal notices |
| `favorchurch/rock-lifecycle` tech alerts | A space webhook for operational alerts. Not a private message path |
| `favorchurch/rock-mcp` | The precedent for sign-in, per-caller Rock identity and guarded writes. Not a request system |
| `favorchurch/favor-skills` `speak-like-favor` | Favor's voice and QA guidance. To be used for notification wording and email help |
| `favorchurch/tech-toolkit` | The app development playbook. Names Basecamp as the place for requester collaboration and GitHub for engineering |

No existing Favor system does what Request Intelligence sets out to do, and
nothing here duplicates one.

## Added after the founder's decisions (2026-12-01)

| Claim | How it was checked | Result |
|---|---|---|
| Favor has a Vercel team this service can live in | Read through the founder's Vercel connector | **Verified.** One team; it hosts `rock-mcp` among 36 projects; none for this application |
| Favor's Vercel services use Upstash Redis for state | GitHub code search across the organization | **Verified** in six repositories, including `rock-mcp` |
| A Favor repository already has a Basecamp integration to reuse | GitHub code search; read `rock-automations` `experience/basecamp.py` and the `rock-dashboards` consumer | **No.** The events dashboard reads a hand-captured file. No OAuth client, API host or credential name exists anywhere |
| `marco-favor` can act on this repository | GitHub collaborator and membership endpoints | **No, not yet.** Write on `rock-steward` and `rock-dashboards`; none here; not visible as a member. Pending invitations cannot be read without owner rights |
| Vercel can prove a deployment's identity to another service | Vercel documentation | **Read, not exercised.** Functions receive an OIDC token |
| The Claude API accepts federated identities | Claude API reference | **Read, not exercised.** Federation issuers and rules exist |
| The current Sonnet model and its price | Claude API reference, cached 2026-11-03 | `claude-sonnet-5-5`, US$2 input and US$10 output per million tokens. Check current pricing before relying on it |

## Added with the live model provider (2026-12-01)

| Claim | How it was checked | Result |
|---|---|---|
| The live provider sends the request shape the SDK expects | `@anthropic-ai/sdk` 1.14.0 driven over a fake `fetch` in `tests/claude-client.test.ts` | **Verified offline.** No request left the process. The real API has never received one |
| Federation through the SDK: exchange, then bearer token, cached between calls | Same fake transport | **Verified offline** against the SDK's own exchange code. Never exercised against the real token endpoint |
| Sonnet 5.5 prices, including cache reads (US$0.10) and 5-minute cache writes (US$2.50) | Anthropic pricing page, read 2026-12-01 | Matches the default price table in `src/model-gateway/spend-guard.ts` |
| Vercel function OIDC tokens | Vercel OIDC documentation, read 2026-12-01 | **Read, not exercised.** In the `x-vercel-oidc-token` request header, RS256 with a `kid`, two-hour lifetime, `sub` ends in `environment:preview`, no `jti` in the documented example |
| Anthropic federation accepts a two-hour token | Anthropic WIF reference, read 2026-12-01 | **Not by default.** An issuer's maximum token lifetime is one hour unless raised in the Console |
| Calls made while building the provider | None | No key or token was read, requested or used. Every test injects a fake |

## Added after provisioning the preview (2026-12-01)

| Claim | How it was checked | Result |
|---|---|---|
| Vercel builds the service entrypoint as written | Deployed the service shell's branch to `request-intelligence-preview` | **Verified.** Built and ready in about ten seconds |
| The catch-all rewrite leaves the original path for the router | `GET /health` and `GET /nope` on the live deployment | **Verified.** 200 with three fields; 404 in JSON |
| A deployment serves no file from this repository | Requested ten repository paths on the live deployment, including documents, source, the lockfile and `.env.example` | **Verified.** Every one is a 404. Before the fix this would have failed: with no output directory Vercel serves the repository root |
| Deployments in Favor's Vercel team are behind sign-in | Read the new project's settings; later requested the deployment without signing in | **Not by default.** Off for a new project, and the connector's account may not turn it on. Turned on in the dashboard afterwards: requests now redirect to sign-in |
| A push to this repository reaches the deploy hook | GitHub's delivery log for the webhook | **Verified for the test delivery**, which Vercel accepted. No deployment of `main` has run yet |
| Vercel deploys a push by `marco-favor` | Pushed to the branch | **No.** Blocked: the commit author is not on the Vercel team. A deployment started by a team member runs |
| The founder's Vercel connector acts as the founder | Asked the connector who it is | **No.** It is signed in as the Tech lead's Vercel account |
| A Basecamp sandbox exists that is not the pipeline | Created through the founder's Basecamp connector, then listed its members | **Verified.** Invite-only, one member, nine empty lists |
| `marco-favor` has access to this repository | GitHub collaborator endpoint, after the founder added it | **Verified.** Admin |

## Added after merging and testing (2026-12-01)

| Claim | How it was checked | Result |
|---|---|---|
| The four builds work together | Clean clone of `main` at `3b0bcb5`: typecheck, lint, boundary check, tests, build, gitleaks | **Verified.** 363 tests in 18 files |
| `main` runs on the preview | Deployed `3b0bcb5` by hand; requested `/health` and a document path through the team's sign-in | **Verified.** Health answers; the document path is a JSON 404 |
| Sign-in protects every address of the preview | Requested three addresses without signing in | **No.** Two redirect to sign-in. `request-intelligence-preview.vercel.app` answers publicly, with the health path only |
| A deploy hook deploys `main` when it changes | Merged six pull requests with the webhook and hook in place | **No.** Every hook deployment was blocked, like the push deployments. The webhook and the hook were removed |
| A Google Chat app can be created under the founder's account | Created through a signed-in browser after the founder accepted Google Cloud's terms | **Verified.** Project `favor-request-intel-preview`; app live and visible to the founder only |
| The Chat app can reach the service, or message anyone | Not tried | **Unknown.** No route, no service account, and its endpoint is behind sign-in |

## Added with the Ask Rock wire contract (2026-12-01)

| Claim | How it was checked | Result |
|---|---|---|
| The preview service has no Ask Rock route | `GET /health` and `GET /v1/ask-rock/readiness` on `request-intelligence-preview.vercel.app`, unauthenticated | **Verified.** Health answers 200 with three fields. Nothing else is served, so the page shows "not connected" |
| The approved Rock MCP endpoint | rock-mcp's `AGENTS.md` and its public landing page, read 2026-12-01 | **Verified by reading.** `https://rock-mcp.favor.church/mcp` (and `/mcp/readonly`), sign-in through its OAuth proxy. Its landing page names production Rock as its target |
| rock-mcp has request tools | Searched rock-mcp's source and open pull requests for request, Basecamp and Ask Rock | **No.** None exist. `rock_usage` is the one tool every caller is given, so it is the only tool the prompt names |
| The page and this repository carry the same own-agent prompt | A sha256 of the text, asserted by a test in each repository | **Verified offline.** `fa22c2ed...e46a` on both sides |
| The page works against this contract | The page's harness in rock-pages: a scripted fixture of the contract, served over real HTTPS with real streaming and CORS, driven in Chromium | **Verified against the fixture only.** Never against this service, a model, Basecamp or a signed-in Rock |
| A browser may resend a submission whose connection was reset | Seen in that harness: one click produced two `POST`s when the first connection was destroyed | **Observed.** The fixture filed once because it keys on the confirmed content. The real route must do the same |
| The page's session reaches this origin from a Rock page | Not tried | **Unknown.** No sign-in exists for Ask Rock, and the two hosts are different sites |
| Model calls made for this work | None | No model was called, no key was read. The fixture's replies are written text |

## idk engineering foundations (2026-12-10)

| Claim | How it was checked | Result |
|---|---|---|
| The new contracts preserve the existing offline service behavior | Root pinned pnpm check: typecheck, ESLint, boundaries, Vitest, build | 373 tests in 19 files; 10 new synthetic foundation tests. Local only, not CI. |
| The proposed migrations enforce SQL-level constraints | PostgreSQL 17 on a disposable local Unix socket; `sh db/check-local.sh` | All three apply; tests cover no ungranted role access, RLS default deny, cross-article revision/owner FKs (including reply provenance), default-off preference and attachment expiry. No live application role/policy tested. |
| No secrets or formatting defects in the change | `gitleaks dir . --config .gitleaks.toml --redact`; Git diff check | No leaks; whitespace check passed. |
| The previous design review route recovered | GitHub published Design #50 review `fr-efdd3031`, exact baseline/base | Canonical service worked; design findings remain open here. Engineering review tracked on the draft PR. |
| Existing infrastructure is suitable for real data | Read repo history, public plan docs and verified GitHub metadata; account quotas, region and isolation unavailable | Recommendation only. No production readiness, external integration, vendor metrics or actual retention/delete guarantees verified. |

## idk integration (2026-12-10)

| Claim | How it was checked | Result |
|---|---|---|
| Migrations 0001 to 0009 apply on Supabase's major version | `sh db/check-local.sh` with Homebrew PostgreSQL 17.12, socket-only throwaway cluster, synthetic fixture | **Verified locally.** All apply; Sol's constraint checks pass; the one non-forced RLS table (`helpfulness`, for counts-only views) is named in the check |
| The `idk` schema can be backed up and restored on its own, without restoring a whole shared project | `sh db/restore-drill.sh 500 120`: 60,000 messages, 12,000 revisions, 5,000 conversations, synthetic; `pg_dump --schema=idk --format=custom`, `pg_restore` into a second cluster that had only the two runtime roles | **Verified locally, at this size.** Schema 143 MB, dump 4.5 MB, dump 2.4 s, restore 5.1 s. Row counts match; row policies still enforced after restore. Not measured on Supabase or over a network; hosted RTO and RPO are unknown |
| A deletion is undone by restoring an older dump | Same drill: a person's conversations deleted after the dump were still in it | **Verified.** A restore must replay deletions made after the dump (see the runbook); a dump keeps deleted data until it ages out |
| No idk route answers a signed-out visitor with data | `tests/idk-application.test.ts` sweeps every mounted route of the composed application | **Verified offline.** Every route answers 4xx with no title, count or metadata |

## Request Intelligence parity (2026-12-10, lane `engineering/idk-lane-parity`)

| Claim | How it was checked | Result |
|---|---|---|
| Nothing PR 43 built was deleted on the way to idk | `git diff --stat --diff-filter=D b6cd6d0 HEAD` | Empty. Missing pieces were never built in PR 43 (no template definitions in any commit; Ask Rock routes never mounted) |
| The Ask Rock page still carries PR 43's copy prompt | Read rock-pages `feat/ask-rock-page` `tests/core_checks.js` through `gh`; SHA-256 test here | Same pin `a15171...fc24` on both sides. Not applied or re-run on Rock |
| The proposed template catalog is structurally valid and the own-agent prompt, Ask Rock builder and native Ask settings behave as described | `pnpm run check`, `tests/idk-request-parity.test.ts` (32 tests, offline, every transport refuses calls) | Passed locally. Not CI. No Basecamp, Rock, Auth0, Chat or model call |
| The template wording matches Basecamp today | Not re-read; derived from the 2026-12-01 audit | **Not tested** |

## Private content sealed at rest (2026-12-10, lane `engineering/idk-lane-enc`)

| Claim | How it was checked | Result |
|---|---|---|
| A database administrator sees no plaintext for any private column after normal use | `tests/idk-sealed-storage.test.ts`: send a message with a file, open and edit a draft, stream a knowledge answer, send a question to B3, add an operator answer; then the PGlite superuser dumps every row of every `idk` table | **Verified offline.** None of the private words appear; every plaintext column is NULL; the object store holds ciphertext; the owner, operator and Bananabot read everything back through the service |
| A sealed value moved to another owner, record or case does not open, and the service does not crash | Same file: titles, messages, a gap payload and two files moved or swapped by the superuser | **Verified offline.** Withheld: lists answer 200 without them, reads answer 404 |
| The database refuses plaintext in private columns | `tests/idk-database.test.ts` (runtime role and superuser) and `db/check-local.sh` | **Verified offline and on local PostgreSQL 17.12.** The base commit's `check-local.sh` already failed on `gap_answers` (not forced RLS since 0010); the check now names it with `helpfulness` and `sealing_policy` |
| Rotation rewraps without decrypting content, and the old key can then be retired | `tests/idk-sealed-storage.test.ts`, "key rotation" | **Verified offline.** Bodies and stored objects byte-identical before and after; everything opens with the new key alone |
| idk refuses to mount without a valid `IDK_DATA_KEYS` and never logs key material | `tests/idk-application.test.ts` | **Verified offline** |
| Sealing works against Supabase, Vercel Secrets and a real object store | Nothing is provisioned | **Not tested** |

## Rock access-map change (2026-12-10, access lane)

The Rock-owned access-map adapter and principal membership reader are tested with synthetic fakes
only. Migration 0020 retains the old table but revokes runtime reads. The Defined Type, attribute
response shapes, extra least-privilege GET grants, hosted migration and real memberships remain
**unverified**; do not set `IDK_ROCK_ACCESS_MAP_GUID` until the rock-security lane and judge approve.

## idk preview database provisioned (2026-12-10, issue #61)

| Claim | How it was checked | Result |
|---|---|---|
| No collision in `shared-apps-favor-church` | Read-only readback as the project administrator (URL pulled once from a consuming project's Vercel settings with the founder's approval, used for provisioning only, deleted after) | **Verified.** PostgreSQL 17.6; database 69 MB; 19 of 60 connections; no `idk*` schema or role existed. Other schemas listed by name only; none opened |
| Roles are least-privilege | `pg_roles` after creation | **Verified.** `idk_migrator` (login, `BYPASSRLS`, no superuser, no `CREATEROLE`, `CREATE` on the database only); `idk_app`, `idk_worker`, `idk_system` (login, `NOINHERIT`, no `BYPASSRLS`); no idk role is a member of any role |
| Migrations 0001 to 0015 apply on the hosted project | `pnpm run db:migrate --dry-run`, then applied, as `idk_migrator` over the pooler with TLS verified against Supabase's pinned root CA | **Verified.** First run stopped at 0011 (forced RLS bound the owner); fixed by `BYPASSRLS` on the migrator only and reproduced in tests; second run applied 0011 to 0015 |
| Supabase's API roles cannot reach idk | `has_schema_privilege` for `anon`, `authenticated`, `service_role`, `authenticator` | **Verified.** None has `USAGE` on `idk` |
| Each runtime login is confined to `idk` | Logged in as `idk_app`, `idk_worker`, `idk_system` over the transaction pooler (`verify-full`) | **Verified.** Each has `USAGE` on no other application schema and can read 0 `public` tables; `hr` refused; with no actor set, `idk_app` sees 0 conversations |
| What isolation does not stop | Privacy audit | **By design, documented.** The project administrator, holders of the shared admin credentials and backups can read the `idk` schema's tables; private content in them is ciphertext (0013). Admin reads of content through idk itself are traced; a direct database read with the key is not |
| A dedicated Vercel project exists for idk | `vercel project add idk-favor-church` (no duplicate found) | **Verified.** Not connected to Git; preview variables only, all write-only; preview deployed |
| Sessions in Postgres work on Supabase behind the transaction pooler | 0017 applied to the preview schema; the real `PostgresSessionStore` as `idk_app` over port 6543 (`verify-full`), synthetic keys, a throwaway data key, rows deleted after | **Verified.** Write and read back; set-if-absent refuses an existing key; two concurrent set-if-absent calls, exactly one wins (transaction advisory locks hold under transaction pooling); delete; a direct `SELECT` on `idk.sessions` is refused for `idk_app` |
| 0016 and 0017 apply on Postgres 17 | `sh db/check-local.sh` (17.12) and the hosted preview schema (17.6) | **Verified** |
| The idk application builds and runs on Vercel | `vercel deploy --target preview` of the integration branch to `idk-favor-church`; `/health` and `/v1/me` read through Vercel's authenticated fetch; runtime log | **Verified.** Built in 33 s; `GET /health` 200 `deployed-preview`, `mock`, region `sin1`; `/v1/me` 404 because idk stays unmounted, and the log says why: missing `IDK_SERVICE_ORIGIN` and `AUTH0_*` (waiting on DNS and the Auth0 application) |
| **Incident, 2026-12-10 19:38 to about 19:41 (PHT): the new project was public for about three minutes** | The project's first deployment was made production by Vercel (a Git-less project's first deployment is promoted whatever the target) and the new project had no deployment protection, so `idk-favor-church.vercel.app` served the static web client to anyone | **Closed.** Exposed: the built client's static files (the signed-out shell; the bundle check proves no development data or secrets in it). Not exposed: any API data, since every API path answered 503 (no production variables). Fixed by Vercel Authentication on **all** deployments (`ssoProtection: all`), verified by a 302 to Vercel sign-in on every alias. The production slot keeps one inert, protected deployment with no variables, because removing it makes Vercel promote the next deployment again |
| Ask's two protection modes and the traced read (0018) | `tests/idk-privacy.test.ts` over PGlite with the real migrations; `web/tests/device.test.ts` with a fake PRF authenticator; `web/e2e/journeys.mjs` privacy journeys with Chrome's virtual authenticator (`hasPrf`) against the locally composed application | **Verified locally only.** Not applied to the hosted project; no real passkey, phone or Safari tried; Anthropic's retention terms taken from the founder's relay, not re-read |
| 0018 applies on the hosted preview schema | `node scripts/db-migrate.mjs --dry-run`, then apply, as `idk_migrator` over verify-full TLS (2026-12-10); read-back of `device_keys`, `device_challenges`, `privacy_access_log` and the Supabase API roles | **Verified.** 16 migrations in the ledger, last `0018`; the three new tables have row security enabled and forced; `anon`, `authenticated`, `service_role` and `authenticator` still have no USAGE on `idk`. Not verified: a traced read or a device turn against the hosted database (idk is not mounted until Auth0) |
| Model settings: sealed operator key, `operate` routes, live answers from the stored key (0019) | `pnpm run check` (1,011 tests, including stored-key routing with a fake HTTP transport); web check (74 tests); `db/check-local.sh` on PostgreSQL 17; localhost Chrome journeys (62/62, no axe violations in four Model scans) | **Verified locally only.** No real key or network model call. 0019 was not applied by this lane to the hosted database, and hosted activation, real API acceptance and the vendor cap were not verified |

## Organisation usage lane (local only)

| Claim | How checked | Result |
|---|---|---|
| Admin credential isolation, Ask-gated usage, shared cache and reason-specific exhaustion | Local checks at `d5f52a8`, the reviewed head: `pnpm run check` 62 files, 1,049 tests passed; `pnpm --dir web run check` 14 files, 87 tests passed; `sh db/check-local.sh` passed on PostgreSQL 17.12; synthetic browser journeys 66 passed, with axe finding no violations on the usage screens | Local verification only; no hosted migrations, actual admin key, provider response, or live model call. Vendor cost and limit availability remain unverified against Favor's account. Console Admin API keys are not read-only. |

## idk preview host and framing (2026-12-10, infra lane)

| Claim | How it was checked | Result |
|---|---|---|
| Preview hostname reaches a protected deployment | Cloudflare exact-name record readback; Vercel alias and project inspection; anonymous `curl -I` | **Verified.** DNS-only A record points to Vercel; alias targets a ready preview deployment; project `ssoProtection` is `all`; anonymous request returns 302 to Vercel sign-in. This does not verify app sign-in. |
| Rock can frame the static client | `tests/deployment-surface.test.ts` | **Verified locally only.** The configured CSP lists exactly `https://rock-preview.favor.church` and `https://rock.favor.church`. No iframe journey or hosted CSP verified; Auth0 setup is incomplete. Preview `IDK_EMBED_ORIGINS` is set for function responses, but a deployment using it has not been verified. |


## Access v2.1 lane

- Local Postgres 17 verifies the legacy migration, exact campus and audience View under runtime
  roles, malformed and missing scopes, and asset and revision policies.
- Synthetic Rock transport tests verify family campus, GroupRole membership scoped by campus Guid,
  global groups, and the map's explicit Operator grants.
- Local browser journeys run with a mock model and synthetic identities and cover variant
  selection, direct Edit, and the Basecamp account gate. See [browser evidence](../../web/E2E.md).
- The lane did not run hosted migrations or use Rock Preview, Basecamp, or deployment credentials.
