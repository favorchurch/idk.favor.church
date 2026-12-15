# AGENTS.md

Canonical guidance for any agent or person working in this repository.
`CLAUDE.md` only points here.

This repository is `favorchurch/idk.favor.church`. Until 2026-12-09 it was
`favorchurch/request-intelligence`, and on 2026-12-11 it was briefly
`favorchurch/b3.favor.church` before the founder reverted the rename. GitHub
redirects both old names, so never create a repository with either. The product
is idk again, and B3 is once more only its banana character (see `PRODUCT.md`).
The Vercel project, the `RI_*` variables and the `ri:` key prefixes keep their
names on purpose.

**This repository is public from 2026-12-15 (founder).** The private ledger
(handovers, planning, preflight evidence, B3's memory, handover and procedures)
lives in the private repository `favorchurch/b3-private`. Nothing private, no
secret, no personal data and no real request content may be committed here.

## Deploy facts

- **Deploy target and branch:** the Vercel project `request-intelligence-preview`
  in Favor's team, connected to this repository. It is the **preview**
  environment only. There is no production project and no custom domain. The
  Ask Rock page exists on Rock Preview only (Page 1200), not connected. `main` is the default branch.
  Pull requests target `main`, or an integration branch during long-running work (see "Integration
  branches" under Working here).
- **Design prototype:** `prototype/` is the idk.favor.church design prototype (mock data only). It
  is **not deployed anywhere**: the Tech lead asked that the `idk-design-preview` Vercel project not
  be used, and the founder removed it on 2026-12-15. Run it locally (`pnpm --dir prototype dev`), and
  see the real client locally with `pnpm --dir web dev`. Never give it the service's variables.
- **idk application project:** `idk-favor-church` in Favor's Vercel team (created 2026-12-10,
  issue #60), **connected to this repository** since 2026-12-15 (founder). Settings: framework Vite,
  Node 26.x (the latest Vercel offers; founder 2026-12-15), functions in `sin1`; `vercel.json` gives the install, build and output. Its production
  branch is `production`, which nothing deploys from yet, and an Ignored Build Step skips every
  production build and every branch but `main`. So a push to `main` builds a **preview**, and
  `idk-preview.favor.church` is a project domain on branch `main` that follows it. Preview variables only (names in
  `.env.example`; database URLs, `IDK_DATA_KEYS`, `IDK_CRON_SECRET`, the Rock key and
  `BASECAMP_CLIENT_SECRET` are write-only). Model calls are live on Preview (`RI_MODEL_CALLS=enabled`,
  Sonnet 5.5 only, founder 2026-12-15). Basecamp uses the Launchpad integration "idk.favor.church
  (preview)", registered under the founder's Basecamp ID on 2026-12-15.
  **Vercel sign-in is off** (`ssoProtection: null`, founder 2026-12-15, so staff can reach the
  preview): every deployment address is public, and idk's own Auth0 sign-in is what guards it;
  signed-out `/v1/*` answers 401. It was `all` from 2026-12-10, after a three-minute public window
  (see the evidence matrix in `favorchurch/b3-private`, private). Standard Protection does not help here: it exempts production domains
  only, not an alias on a preview deployment. Its production slot holds one inert deployment with
  no variables (Vercel promoted the Git-less project's first deployment). A deploy by hand is still
  `vercel deploy --target preview`, never `--prod`.
  Its database is the `idk` schema in Supabase `shared-apps-favor-church` (preview, provisional per
  #56/#60), reached only through the `idk_app`, `idk_worker` and `idk_system` logins; the migrator
  login and the preview passwords live outside the repository. Production is not created.
- **Merge to main auto-deploys prod:** no. There is no production. For `idk-favor-church`, a
  merge to `main` builds the **preview** and moves `idk-preview.favor.church` to it. Vercel
  accepts any commit author because the repository is public.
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
  bypass. Long-running work reaches `main` through one integration pull request.
- **Rollback:** redeploy the previous deployment from the Vercel project. The
  preview holds no Ask Rock state yet (`ri:preview:` was empty on 2026-12-03).
- **Verify live:** `GET /health` returns `status`, `environment` and `modelMode`
  and nothing else. `/v1/*`, `/auth/*` and `/internal/*` reach the function, and
  a path it does not serve returns a 404 in JSON. Every other address returns the
  built web client (`web/dist`, see `vercel.json`), whose own router answers
  "idk that page"; no other file in this repository is served. Deployment URLs
  and the team's project address are behind Vercel sign-in. The short address `request-intelligence-preview.vercel.app`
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

- **No application model calls from here.** Not from a local run, an agent
  session, a script or CI. Organizational Claude credits are used only by the
  deployed application. Use the mock provider. The founder allows image
  generation for design assets and mockups only (see Impeccable below).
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
| What was verified, and how | `idk/preflight/evidence-matrix.md` in the private repository `favorchurch/b3-private` |
| A handoff | `idk/handovers/` in the private repository `favorchurch/b3-private` |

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
- **Say who pushed.** End the commit body with `Pushed-by:` and the account that
  actually did the work (ADR 0011). Commits no longer need the `rico-favor`
  author: the founder decided on 2026-12-15 that any author will do, because
  Vercel deploys a public repository's commits from any author.
- **Squash merge only.** Do not merge your own pull request unless the founder
  has told you to.
- **Integration branches for long-running work** (founder, 2026-12-10). A campaign
  that spans many lanes works on one integration branch (for example
  `engineering/idk-integration`), opened as a draft pull request into `main` early.
  Each lane works on its own branch and worktree from the integration head, and
  either merges into the integration branch or opens its own pull request with
  the integration branch as its base, so review sees only that lane's diff. The
  integration owner resolves conflicts, runs the full check after every merge,
  and keeps a ledger of what came from where (`idk/planning/` in the private repository
  `favorchurch/b3-private` for that campaign). Only the integration pull request is squash-merged into `main`.
  Remove a lane's worktree once it is merged.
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

- The map for this repository is in the private repository `favorchurch/b3-private`, linked from
  [idk/planning/issue-map.md (private)](https://github.com/favorchurch/b3-private/blob/main/idk/planning/issue-map.md).
- A ticket resolves a **decision**. It is not a slice of a build.
- Build issues are filed only when the decisions they rest on are made.
- Triage labels are inherited from rock-steward: `P0` to `P3` for priority,
  `XS` to `XXL` and `Epic` for size. Use existing labels only.
- Refer to a map or a ticket by its name, with the link inside the name.
- Staff requests are never filed here. They belong in Basecamp.

## Skills to load

| Before you | Load |
|---|---|
| Start a dev session, or hit a login or sign-in blocker | `idk-dev-setup` (in this repository) |
| Make any Rock call | `rock-favor` |
| Draft, preview or send anything to people out of Rock | `rock-communication` |
| Build or change a Rock form | `rock-workflow-forms` |
| Write wording staff will read | `speak-like-favor` |
| Touch the model gateway or anything about Claude | the Claude API reference skill |
| Design, change or review anything in `prototype/` | `impeccable` |

If a named skill is not available in your harness, say so. Do not claim to have
used it.

**Impeccable ships with this repository.** The design skill and its reviewer
agents are vendored at `.claude/skills/impeccable/` and `.claude/agents/`,
pinned to upstream release `skill-v4.13.2` of
[pbakaus/impeccable](https://github.com/pbakaus/impeccable) and kept
byte-identical to it. A copy in your home folder can be older and will lose to
this one, which is the point: every machine and cloud session gets the same
version.

- Check it before design work: `.claude/skills/impeccable/scripts/impeccable --version`
  prints `4.13.2`, and `.claude/skills/impeccable/scripts/impeccable doctor`
  reports what is out of date.
- The launcher downloads its engine (`0.1.36`) once, to `~/.impeccable/bin/`,
  and verifies it against `scripts/engine-checksums.txt`. That needs network
  access the first time.
- Do not edit the vendored files. To change version, reinstall with
  `npx impeccable@<version> install --yes --providers=claude --scope=project --no-hooks --force`
  and update this section in the same pull request.
- **Image generation is allowed for design work.** Impeccable may generate
  comps, plates, and raster assets for the prototype using synthetic inputs
  and an authorized design-tool account. Never send real staff, Rock, or
  request data to an image tool, or use the application's credentials or
  organizational Claude credits. This does not enable image generation in the
  prototype or application runtime, or change the model gateway's rules.
- The design hook is not installed. It is a per-machine choice
  (`impeccable hooks on`), so run `impeccable detect --json --changed` by hand
  once the changed UI is finished.

<!-- favor-review-policy:start -->
## Recommended PR review

Favor Review (`/review`) is an optional, recommended code review service available to Favor Church contributors and agents. Use it when beneficial to improve code quality and identify potential issues.

Favor Review is not a merge gate. Neither requesting a review, receiving a completed review, nor obtaining an approval verdict is required to merge. Review verdicts are advisory.

Exercise engineering judgment, address genuine issues, and comply with existing repository safeguards and merge authorization.

To use it, post `/review` as the first line of a PR comment (`gh pr comment <n> --body "/review"`). It runs on any pull request, whatever its base branch, so a lane's pull request into an integration branch can be reviewed on its own diff. Personal, local, subagent and other review mechanisms remain valid. Pending reviews, service failures and exhausted subscriptions do not by themselves block a merge. If someone explicitly asks for a particular review workflow for a task, follow that request for that task only.
<!-- favor-review-policy:end -->
