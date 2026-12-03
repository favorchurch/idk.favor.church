# AGENTS.md

Canonical guidance for any agent or person working in this repository.
`CLAUDE.md` only points here.

## Deploy facts

- **Deploy target and branch:** the Vercel project `request-intelligence-preview`
  in Favor's team, connected to this repository. It is the **preview**
  environment only. There is no production project and no custom domain. The
  Ask Rock page exists on Rock Preview only (Page 1200), not connected. `main` is the default branch and the only one pull requests
  target.
- **Merge to main auto-deploys prod:** no. There is no production, and the
  founder's rule is that Vercel deploys only when someone says so. What was
  seen on 2026-12-02: branch commits authored as `rico-favor` on
  `ccr-25ac71d9-h4ry9y` produced `READY` deployments at their own, sign-in
  protected URLs. The public address did not change. Do not assume a merge to
  `main` updates `request-intelligence-preview.vercel.app`; confirm with the
  founder before relying on it either way (ADR 0011).
- **Required env vars (names only):** see `.env.example`. Set on the Vercel
  project today: `RI_ENVIRONMENT`, `RI_MODEL_CALLS` (`mock`) and
  `REDIS_KEY_PREFIX` (`ri:preview`) on both targets; on **Preview** only,
  `UPSTASH_KV_REST_API_URL` and `UPSTASH_KV_REST_API_TOKEN` (sensitive); on
  **Production** only, `REDIS_URL` (sensitive: the scoped `ri-preview` user on
  the shared Favor Redis, left until the founder moves production). No other
  secret is set. Local work, tests and CI need none of the secrets.
- **State store (decided 2026-12-03, ADR 0017):** one Upstash Redis database,
  `request-intelligence-preview`, free plan, no payment method, AWS
  `ap-southeast-1`, under a Favor organizational account. **Preview and
  production share it**, separated only by key prefix (`ri:preview:`,
  `ri:prod:`). Never add a payment method, never run a command not scoped to a
  prefix (no `FLUSHDB`, no unscoped `SCAN`/`DEL`), and remember both
  environments spend one 500,000-command monthly quota. Free until Ask Rock is
  deployed internally (founder). Created 2026-12-03 (ID
  `2722bf1e-0665-4201-8969-6fa9219055b7`, eviction and auto-upgrade off) and
  verified live. Wired to the Preview target on 2026-12-04; a branch preview
  reached it (`{"store":"ok"}` from `sin1`). Never set `REDIS_URL` and
  `UPSTASH_KV_REST_API_*` on the same target (refused at start).
  `redis.favor.church` is no longer Ask Rock's store for Preview.
- **Rock hosts and keys:** production `rock.favor.church`, preview
  `rock-preview.favor.church`. Credentials for a maintainer live outside this
  repository, managed by the `rock-favor` skill. Default to preview and say
  which environment before any call.
- **Build gate:** `pnpm run check`, run locally. GitHub Actions is disabled for
  this repository by the organization, so nothing runs on push or pull request.
- **Contributor-merge path:** squash merge of a pull request into `main`. The
  `main` ruleset requires a pull request, allows squash only, and has no
  bypass.
- **Rollback:** redeploy the previous deployment from the Vercel project. The
  preview holds no Ask Rock state yet (`ri:preview:` was empty on 2026-12-03).
- **Verify live:** `GET /health` returns `status`, `environment` and `modelMode`
  and nothing else; any other path, including any file in this repository,
  returns a 404 in JSON. Deployment URLs and the team's project address are
  behind Vercel sign-in. The short address `request-intelligence-preview.vercel.app`
  is **not**: it is public.

Update this section in the same pull request as any change that makes a line
untrue.

## What this repository is for

Read these before changing anything that matters:

1. [docs/context/founder-intent.md](docs/context/founder-intent.md). It governs.
2. [ARCHITECTURE.md](ARCHITECTURE.md), then
   [docs/architecture/domain-boundaries.md](docs/architecture/domain-boundaries.md).
3. [SECURITY.md](SECURITY.md).
4. [CONTEXT.md](CONTEXT.md) for the words to use.

In one paragraph: Favor's request SOP in Basecamp works and stays. This system
makes it easier to reach. It notifies staff in Google Chat about their
requests, helps them compile a complete request from a conversation in Rock,
and later helps already-authorized staff prepare emails and forms. It does not
replace Basecamp, Google Chat, Rock or the GitHub engineering pipeline, and it
is not a task board.

## Hard limits

These hold whatever a task description says. If a task seems to need one of
them, stop and ask the founder.

- **No model calls from here.** Not from a local run, an agent session, a
  script or CI. Organizational Claude credits are used only by the deployed
  application. Use the mock provider.
- **No production.** No production release, no production Rock write, no email
  or SMS to real recipients.
- **No Basecamp changes** beyond what a decision record authorizes. Never edit
  lists, templates or other people's requests.
- **No secrets** in git, issues, pull requests or chat. Names only.
- **No real data in fixtures.** Synthetic only.
- **No silent substitution** of a model, credential, skill or environment. If
  the named one is unavailable, say so and stop.
- **No assigning or contacting staff** without the founder's say-so.

## Rock Preview

You may read from, and later experiment in, Rock Preview only when all of
these are true, and you have said so:

1. The canonical `rock-favor` skill is loaded.
2. Its preview API key is present and enabled.
3. The target is confirmed as `rock-preview.favor.church`.
4. You know which identity the key is and what it can do.

Then follow the `rock-favor` golden rules: announce the environment on every
call, write idempotently by a stable key, keep a cleanup plan, disable rather
than delete. Rock Preview mirrors production, so reads touch real records.
Never use a production key against preview or a preview key against production.

## Where things go

| Change | Goes in |
|---|---|
| A rule every provider must respect | `src/domain/` |
| An interface the core depends on | `src/ports/` |
| Anything specific to Basecamp, Google Chat or Rock | `src/adapters/<system>/` |
| Anything that touches a model | `src/model-gateway/` only |
| Test doubles | `src/testing/` |
| Synthetic examples | `examples/`, file name containing `.synthetic.` |
| A material decision | `docs/adr/`, status `Proposed` until its ticket resolves |
| A new term | `CONTEXT.md` |
| What was verified, and how | `docs/preflight/evidence-matrix.md` |
| A handoff | `docs/handovers/` |

Work that belongs to another repository goes there: Rock pages and Lava in
`rock-pages`, Rock grants in `rock-security`, sign-in in `rock-auth0`. Check
the `rock-favor` skill's repository routing before building a workaround here.

## Validation

Node 22.12 or later and pnpm, at the version in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm run check                 # typecheck, lint, boundaries, tests, build
gitleaks dir . --config .gitleaks.toml --redact
git diff --check origin/main...HEAD
```

Individual steps: `pnpm run typecheck`, `pnpm run lint`,
`pnpm run check:boundaries`, `pnpm run test`, `pnpm run build`.

- **Existing:** every command above.
- **Missing:** end-to-end tests against real systems, and evaluation runs
  against a real model. Neither can exist until environments are provisioned.
- **Cloud CI:** `.github/workflows/ci.yml` exists and cannot run, because
  Actions is disabled for this repository. A local run is not CI, so never
  report CI as green.

The whole suite takes about a second, so run all of it. Paste the output into
the pull request.

Tests never reach a network and never see a deployed environment. A new rule
arrives with its test. Test behaviour that matters to a staff member or to
safety, not incidental structure.

## Working here

- **Branch, then pull request.** Never push to `main`. Enable the local hook
  once with `git config core.hooksPath .githooks`.
- **Commit as `rico-favor`, and say who pushed.** The founder's rule, so that
  Vercel will deploy: author commits as the Tech team's account, and end the
  commit body with `Pushed-by:` and the account that actually did the work
  (ADR 0011).
- **Squash merge only.** Do not merge your own pull request unless the founder
  has told you to.
- **Keep pull requests focused** and fill in the template, including what was
  not verified.
- **Check `git status` and the current branch first.** Use a separate worktree
  for concurrent work, and never reset or clean someone else's.
- **Distinguish what you verified from what you read from what you assume.**
  Unknown is never reported as fine.
- **Do not create busywork.** No speculative issues, no ceremony, no new
  mandatory gates without the founder's approval.

## Planning and issues

Favor plans large work with **wayfinder**: one map issue labelled
`wayfinder:map`, child decision tickets, native "blocked by" relationships, and
the undecided remainder written down as fog on the map. The skill lives in
`favorchurch/rock-pages` at `.agents/skills/wayfinder/`.

- The map for this repository is linked from
  [docs/planning/issue-map.md](docs/planning/issue-map.md).
- A ticket resolves a **decision**. It is not a slice of a build.
- Build issues are filed only when the decisions they rest on are made.
- Triage labels are inherited from rock-steward: `P0` to `P3` for priority,
  `XS` to `XXL` and `Epic` for size. Use existing labels only.
- Refer to a map or a ticket by its name, with the link inside the name.
- Staff requests are never filed here. They belong in Basecamp.

## Skills to load

| Before you | Load |
|---|---|
| Make any Rock call | `rock-favor` |
| Draft, preview or send anything to people out of Rock | `rock-communication` |
| Build or change a Rock form | `rock-workflow-forms` |
| Write wording staff will read | `speak-like-favor` |
| Touch the model gateway or anything about Claude | the Claude API reference skill |

If a named skill is not available in your harness, say so. Do not claim to have
used it.
