# Deployment topology

Where each part runs, in which environments, and how a change reaches them.

**Nothing is provisioned.** This document separates what was verified about
Favor's existing conventions from what is proposed. The host was **decided by
the founder with the Tech lead on 2026-12-01: Vercel**, with Upstash Redis for
state; see [ADR 0002](../adr/0002-runtime-and-deployment.md).

## What "deployed on Rock" has to mean

The founder asked for a chat page in Rock, for Rock deployments based on
`rock-pages`, and for Claude credits to be used only from the deployed Rock
application.

**Verified in rock-pages (2026-12-01).** That repository is the source of truth
for Rock pages, blocks, Lava and SQL. Changes reach Rock only when a person
runs an idempotent provisioner against a Rock host. Pages are placed under a
security-anchor root so they inherit access with no authored access rows. There
is no build and no automated deployment. Everything a Rock page serves is Lava,
SQL, HTML, CSS and JavaScript executed by Rock or by the visitor's browser.

That has a direct consequence. **A Rock page cannot hold a secret or run a
service.** Whatever is in a block is delivered to the browser or stored in
Rock's database where any administrator can read it. The Claude credential,
the Basecamp client secret, the Google credential and the encryption key for
grants must live somewhere else.

So the deployment has two parts:

| Part | Runs in | Holds secrets | Source lives in |
|---|---|---|---|
| **Ask Rock page shell** | Rock, under the staff-only page root | No | Open decision: rock-pages, or this repository under rock-pages' rules |
| **Request Intelligence service** | A hosted runtime outside Rock | Yes, in that host's secret store | This repository |

"Used only on Rock deployed" is honoured by the service being reachable only
as the backend of the Rock page, in an authorized deployed environment, and by
the [model gateway](model-gateway.md) refusing to call a model anywhere else.

## The service

Its responsibilities:

- Sign-in callbacks and session checks
- The Ask Rock conversation API
- Basecamp OAuth: connect, callback, disconnect
- Basecamp webhook intake
- The reconciliation sweep and the webhook liveness check (scheduled)
- Sending Google Chat messages
- The model gateway

What it needs from a host: HTTPS endpoints, scheduled jobs, a secret store,
separate preview and production environments, logs it can keep content out of,
and a small durable store for grants, mappings, drafts, dedupe keys, checkpoints
and receipts.

### Host options

Both are in use at Favor.

| | Vercel | Deno Deploy |
|---|---|---|
| **Precedent** | `rock-mcp` (TypeScript, Auth0 sign-in resolving to a Rock person, Upstash Redis for state) and the Connect portal | Named in rock-steward as "the new Deno Deploy platform under Favor's deployment organization" for its receiver. That deployment was deferred and not built |
| **Fit with this scaffold** | TypeScript on Node, as scaffolded | TypeScript; needs Deno-compatible entrypoints |
| **Preview environments** | Per-branch preview deployments | Available |
| **Scheduled jobs** | Supported | Supported |
| **Durable state** | External, for example Upstash Redis as in rock-mcp | Built-in key-value store, or external |
| **Keyless auth to Claude and Google** | Deployment identity tokens are available; needs verifying against each vendor | Needs verifying |
| **Ownership and cost** | Existing Favor account | Favor's deployment organization, owned by the Tech lead |

**Decided: Vercel.** The recommendation was Vercel with the `rock-mcp` shape, because it is the closest
working precedent for exactly this kind of service at Favor: TypeScript,
Auth0, a Rock person per caller, a small external state store. The founder and
the Tech lead agreed.

The service core in `src/` is host-neutral and uses no web framework: the
router is a function from a web-standard `Request` to a `Response`. The only
host-specific code is the thin entrypoint in `api/` and `vercel.json`, which
wire that function to Vercel. Moving to another host means rewriting those two.

One thing to check on whichever host is chosen: some hosts set `CI` while they
build. The environment resolver refuses a process that is on a CI runner and
also declares itself deployed, so `RI_ENVIRONMENT` must be a runtime variable
and not a build-time one.

## The page shell

`deploy/rock/ask-rock-page/` holds what a provisioner needs, following
rock-pages conventions, and **no script that can write to Rock**:

- Fixed Guids for the page, block and route, so every environment has the same
  identities
- The parent: the staff-only page root, so access is inherited
- A thin block that mounts the chat interface from the service, shows which
  environment it is talking to, and contains no secret, no model call and no
  business logic

How it is applied, when the time comes, follows rock-pages exactly: idempotent
by Guid, `preview` by default, production only with `--yes-prod` and separate
authorization, a backup of the previous state, a cache clear through the
"System: Clear Cache (API)" workflow resolved by Guid, and a route re-save for
a new route. A second run reports zero changes.

## Environments

| Environment | Rock | Auth0 | Basecamp | Google Chat | Model |
|---|---|---|---|---|---|
| **Local** | None, or fixtures | None | Fixtures | Fixtures | Mock, always |
| **CI** | None | None | Fixtures | Fixtures | Mock, always |
| **Deployed preview** | Rock Preview | Preview tenant | A sandbox project | A test space or the founder only | Mock until the founder authorizes; then live with a spend limit |
| **Deployed production** | Rock | Production tenant | The request pipeline | Staff | **Not authorized** |

Rules:

- A preview deployment never points at production Rock, production Basecamp
  content or real staff recipients.
- Each environment has its own Basecamp integration registration, its own Chat
  app configuration and its own model credential. The one exception is the
  state store: preview and production share one Upstash database, kept apart
  by key prefix (`ri:preview:`, `ri:prod:`), by the founder's decision of
  2026-12-03 ([ADR 0017](../adr/0017-one-upstash-database-and-conditional-writes.md)).
- Rock Preview mirrors production data. Reads there touch real records; treat
  them accordingly.

## Deploy facts

Favor repositories state these the same way. For this repository today:

- **Deploy target and branch:** the Vercel project `request-intelligence-preview`,
  connected to this repository. Preview environment only. No production
  project, custom domain or Rock page exists.
- **Merge to main auto-deploys:** no. Vercel blocks deployments of commits by
  anyone not on its team, and nobody who commits here is. The preview is
  deployed by hand.
- **Required environment variables:** names only, in `.env.example`. Set on the
  project: `RI_ENVIRONMENT` and `RI_MODEL_CALLS` (`mock`). No secret is set.
- **Build gate:** `pnpm run check`, run locally. GitHub Actions is disabled for
  this repository by the organization.
- **Rollback:** redeploy the previous deployment. The preview holds no state.
- **Verify live:** `GET /health` returns three fields; every other path is a
  JSON 404. One address is public; see the table below.

This section must be updated in the same pull request as any change that makes
one of these lines untrue.

## Promotion gates

1. **Docs and scaffold** (now): local checks only.
2. **Deployed preview with mocks:** needs the hosting decision and a preview
   environment. No real integrations.
3. **Deployed preview with real integrations:** needs each credential
   provisioned by its owner, a Basecamp sandbox project, and synthetic
   recipients.
4. **Live model calls in preview:** needs the founder's confirmation of
   entitlement, budget, model allowlist and retention terms.
5. **Pilot with real staff:** needs a named cohort, the notification policy
   decision and the data retention decision.
6. **Production:** needs separate, explicit authorization. Not part of this
   initialization.

## What exists, as of 2026-12-01

Created on the founder's go-ahead. Nothing here is production.

| Thing | State | Notes |
|---|---|---|
| Vercel project `request-intelligence-preview` | Created | In Favor's team, connected to this repository. Created through the founder's connector, which is signed in as the Tech lead's Vercel account, so Vercel records him as its creator |
| Runtime gate | Set | `RI_ENVIRONMENT=deployed-preview` and `RI_MODEL_CALLS=mock`, on both of Vercel's targets |
| First deployment | Verified | From the service shell's branch. Health answers; no repository file is served |
| State store | **Created and verified 2026-12-03; wired to Preview 2026-12-04** | One Upstash Redis database, `request-intelligence-preview` (ID `2722bf1e-0665-4201-8969-6fa9219055b7`), free plan with no payment method, AWS `ap-southeast-1`, shared by preview and production by key prefix ([ADR 0017](../adr/0017-one-upstash-database-and-conditional-writes.md)). Favor's shared Redis (`redis.favor.church`) is no longer Ask Rock's store; a scoped `ri-preview` user and `REDIS_URL` were set up there on 2026-12-02 and were removed from the Preview target on 2026-12-04; Production still holds `REDIS_URL`. See the [Upstash preview handoff (private)](https://github.com/favorchurch/b3-private/blob/main/idk/handovers/2026-12-03-ask-rock-upstash-preview.md) |
| Sign-in protection on deployments | **On, with one gap** | Vercel Authentication, standard protection. Checked after `main` was deployed: each deployment's own address and the team's project address redirect to sign-in. The short address `request-intelligence-preview.vercel.app` does **not**: Vercel treats it as a production domain, which standard protection leaves open. It serves only the health path today. Whether to keep it as the public address for inbound callbacks or to remove it is the founder's decision |
| Deployment when `main` changes | **By hand** | A deploy hook called by a GitHub webhook was tried on the founder's choice and does not work: Vercel blocks hook deployments for the same reason as pushes. Both the webhook and the hook were removed. `main` at `3b0bcb5` was deployed by hand and verified |
| Vercel's own deploy-on-push | Blocked by Vercel | The commit author `marco-favor` is not on the Vercel team; a seat costs US$20 a month. Feature branches are deployed by hand |
| Basecamp sandbox project | Created | "RI SANDBOX (test only, not the request pipeline)", invite-only, the founder as its only member, with the pipeline's nine list names and no to-dos |
| Basecamp webhook, integration, bridge identity | Not created | |
| Google Chat app, Cloud project | Created | Cloud project `favor-request-intel-preview` under the favor.church organization, Chat API enabled, app "Rock Requests (preview)", visible to the founder only, built as a Workspace add-on (the default; clearing it cannot be undone). Its endpoint points at an address that is behind sign-in and has no route yet, so the app cannot answer. No service account or key was created |
| Auth0 application, Rock key, Claude credential | Not created | |

### One project per environment

Proposed by this record, for the founder and the Tech lead to confirm: each
Request Intelligence environment is its own Vercel project. This project is
the preview and both of Vercel's targets in it, "production" and "preview",
run as `deployed-preview`. A real production release gets a separate project,
with its own variables and its own identity for keyless credentials, so a
federation rule written for this project can never be satisfied by a
production deployment. Its state store is the same Upstash database under
`ri:prod:`: the founder decided on 2026-12-03 that the two share one database
([ADR 0017](../adr/0017-one-upstash-database-and-conditional-writes.md)).
