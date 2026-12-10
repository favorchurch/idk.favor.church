# AGENTS.md

Canonical guidance for any agent or person working in this repository.
`CLAUDE.md` only points here.

## Deploy facts

- **Deploy target and branch:** the Vercel project `request-intelligence-preview`
  in Favor's team, connected to this repository. It is the **preview**
  environment only. There is no production project, no custom domain and no
  Rock page. `main` is the default branch and the only one pull requests
  target.
- **Design prototype:** `prototype/` is the idk.favor.church design prototype (mock data only). It
  deploys to its own Vercel project, `idk-design-preview`, by hand from inside `prototype/`
  (`vercel deploy`, never `--prod`). That project is **not** connected to this repository, so a push
  deploys nothing there, and every one of its deployments is behind Vercel sign-in. It has no
  environment variables and must never get the service's.
- **Merge to main auto-deploys prod:** no. There is no production. A merge does
  not deploy the preview either: Vercel blocks every deployment whose commit
  author is not on its team, including ones started by a deploy hook, and
  nobody who commits here is on it. The preview is deployed by hand, by someone
  on the Vercel team starting a deployment of the commit.
- **Required env vars (names only):** see `.env.example`. Set on the Vercel
  project today: `RI_ENVIRONMENT` and `RI_MODEL_CALLS` (`mock`). No secret is
  set anywhere. Local work, tests and CI need none of the secrets.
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
  preview holds no state yet.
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
- **Its image steps do not run here.** Impeccable can generate pictures with an
  image model: comps, plates and "visualize" mock-ups, through a harness image
  tool or an image API. That is a model call, and the hard limit above covers
  it. In this repository do not start the `impeccable-asset-producer` agent,
  do not generate a comp or a plate, and do not call an image API. Say that the
  capability is unavailable here, and build in code with drawn stand-ins. The
  vendored files still describe those steps because they are kept identical to
  upstream. This rule wins.
- The design hook is not installed. It is a per-machine choice
  (`impeccable hooks on`), so run `impeccable detect --json --changed` by hand
  once the changed UI is finished.

<!-- favor-review-policy:start -->
## Mandatory Favor PR review

Every pull request in this repository **MUST** be reviewed by Favor Review, the canonical PR review service, by posting the PR comment `/review` (default reviewer). Use `gh pr comment <n> --body "/review"`.

- **MUST NOT** replace it with self-review, a locally dispatched reviewer, a subagent, a direct model call or `@claude review`. These may supplement it only.
- **MUST** honor an explicit reviewer choice with the documented syntax: `/review codex`, `/review sonnet`, `/review opus`, `/review sonnet sub`, `/review opus sub` (default is `/review` or `/review shared`). Never switch reviewer silently.
- **MUST** confirm the published review is for the PR's current HEAD and base, and resolve blocking findings before merging. After any push, request the review again with the same command.
- **MUST** fail visibly: if the review fails, is unavailable, or the reviewer's subscription is exhausted, say so on the PR and stop. Do not merge on an acknowledgement alone. Only if the service is genuinely unavailable for this repository and repository policy permits another independent review may you use one, recorded on the PR as a **bootstrap exception** (never called a Favor Review).
- Reviews never authorize a merge by themselves; branch protection, required checks and deployment rules still apply.

Full instructions: the `favor-review` skill in https://github.com/favorchurch/favor-skills and https://github.com/favorchurch/favor-review/blob/main/docs/USAGE.md.
<!-- favor-review-policy:end -->
