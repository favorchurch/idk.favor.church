# Handoff: founding initialization

**Date:** 2026-12-01 (Asia/Manila)
**Lead:** Claude Fable 5.2 at maximum effort, one session
**Status:** READY FOR REVIEW
**Pull request:** [#24](https://github.com/favorchurch/request-intelligence/pull/24), not merged
**Map:** [Wayfinder: Request Intelligence, from foundations to two pilots](https://github.com/favorchurch/request-intelligence/issues/1)

The exact commit this handoff describes is the head of pull request #24. Its
SHA and the final check output are in the pull request's closing comment,
because a file cannot contain the hash of the commit that adds it.

## What was asked

Take ownership of initializing and planning Favor Request Intelligence: discover
Favor's conventions, run preflights, establish architecture, decisions and
threat model, create and govern the repository, inherit rock-steward's triage,
distribute the issue fog, scaffold, initialize `CLAUDE.md`, prepare Rock
deployment foundations, and coordinate credentials and Claude credits with the
founder. Build the foundations properly before building the product.

## What exists now

| Thing | State |
|---|---|
| Repository | `favorchurch/request-intelligence`, private, default branch `main` |
| Merge policy | Squash only. Merge commits and rebase merges disabled |
| Branch protection | Ruleset `main` (ID `28455743`): pull request required, squash only, linear history, no deletion, no force push, no bypass |
| Triage | 42 labels inherited from rock-steward plus the wayfinder set; three issue forms; blank issues off |
| Milestones | `M0` to `M4`, no dates |
| Planning | One wayfinder map and 22 decision tickets, with sub-issue links and 15 native blocking relationships. No build issues, on purpose |
| Pull request | #24 against `main`, opened for review, not merged |
| Local clone | `/Users/marcotiongson/request-intelligence` |

## What is in the pull request

- **Founder intent**, verbatim, as the governing document.
- **The Basecamp SOP audit**, re-read live.
- **Architecture:** overview, glossary and eleven topic documents, including
  the threat model and the evaluation strategy.
- **Twelve decision records.** Three accepted because the founder decided them,
  four accepted in part, five proposed. Every proposed one links the ticket
  that ratifies it.
- **Preflight evidence** and the **founder action packet**.
- **Governance kit:** issue forms, pull request template, `CODEOWNERS`,
  pre-push hook, gitleaks configuration, budget-first CI workflow.
- **A tested core** that encodes the architecture's rules.
- **Deployment foundations:** the Ask Rock page shell contract and the
  non-production plan. No provisioner.
- **`AGENTS.md`, `CLAUDE.md`, `SECURITY.md`.**

## What did not change

- **Basecamp:** read only. Nothing created, edited, ticked or commented.
- **Rock:** read only, Rock Preview only, 25 GET requests. No production call.
  No write in either environment.
- **Google Workspace, Auth0, hosting accounts:** not touched.
- **Claude API:** no key read, requested or used. No call made for the project.
- **Other Favor repositories:** read only. Nothing pushed, no issue or comment
  filed in them.
- **People:** nobody was contacted, invited, assigned or mentioned.
- **GitHub accounts:** no account switch, no collaborator invitation, no
  organization setting changed.

## Preflight results in brief

Full detail in [the evidence matrix](../preflight/evidence-matrix.md).

| Area | Result |
|---|---|
| Harness | Model and effort as requested. Canonical `rock-favor` skill loaded |
| GitHub | Repository created and governed. **Actions is disabled by the organization** for it |
| Basecamp | Pipeline, lists and all seven templates read. Two templates were edited the same day. No integration is registered for Favor |
| Google Chat | No Chat app exists at Favor. Reach to a person who has not messaged the app is unverified |
| Rock Preview | Skill, key, environment and identity confirmed. The maintainer key is an administrator, so it must never be the application's key |
| Auth0 | The existing sign-in mechanism fits. A new application needs its owner |
| Hosting | Nothing provisioned. Two Favor precedents compared |
| Claude | Entitlement unverified. Nothing provisioned |

## Things found that were not in the brief

1. **Templates change under you.** The form and email templates were edited on
   the day of the audit. The registry therefore records the source version it
   was built from and refuses to file against a changed template.
2. **Lists mix two ideas.** Bracketed lists are workflow states; the others are
   request types. `[DRAFTS / INCOMPLETE]` is an existing signal for "awaiting
   the requester", which is the basis of the Awaiting Reply recommendation.
3. **Basecamp webhooks are unsigned**, and there is no mention event. Every
   fact has to come from a fresh read, and mentions from the rich text.
4. **Basecamp IDs can exceed what JavaScript can represent exactly.** A test
   caught plain JSON parsing changing an ID. Adapters parse losslessly.
5. **Basecamp now has an agent identity type.** It may be the right identity
   for the bridge and is a research ticket.
6. **A Rock page cannot hold a secret.** So "deployed on Rock" has to mean a
   thin page in Rock backed by a hosted service.
7. **Favor already has the sign-in this needs**, and a working precedent in
   `rock-mcp` for acting in Rock as the signed-in person.
8. **The founder's Favor GitHub identity is not an organization member**, which
   shaped how the repository was created.

## Validation

- `pnpm run check`: typecheck, lint, boundary check, 89 tests, build. All pass
  locally. Exact output is in the pull request's closing comment.
- `gitleaks dir`: no leaks.
- Repository settings and the ruleset: read back through the API.
- Issue wiring: sub-issues, labels, milestones and blocking edges read back.
- Every Mermaid diagram rendered and reviewed. Three were redrawn.
- The harness's code review was run on the branch at its medium level. It
  returned ten findings. Eight were fixed: seven with new tests, and one (the
  boundary check's import patterns) proven with a planted violation. Three of
  the eight had already been found in the lead's own pass. One is an inherited limit of the CI budget
  window and is documented in the workflow. One, a risk that a misconfigured
  deployment could serve mock answers, is closed for conflicting signals and
  needs the future deployed entrypoint to call `requireDeployedEnvironment`.
  Detail is in the pull request's closing comment.

Not validated, and why:

- **Cloud CI.** It cannot run. The workflow was checked structurally only and
  was not linted with actionlint.
- **Anything against a real integration.** None exists.
- **Rock Preview writes.** Deliberately skipped: nothing needed one, the key is
  an administrator, and Preview mirrors production data.

## Departures from the brief, stated plainly

- **Wayfinder's live steps did not run.** The skills are not installed in this
  harness. The map was charted by hand from the founder's written intent. The
  grilling conversation and the research sub-agents did not happen.
- **No build issues were filed.** Under wayfinder a build whose shape depends on
  an open decision is fog. The packet's eighteen candidate epics are mapped to
  tickets or fog in [the issue map](../planning/issue-map.md).
- **The CI workflow could not be linted locally.** A command that would have
  downloaded and run the linter was declined by the harness's permission
  checks, so the workflow was validated structurally instead.
- **One background reviewer ran.** The harness's code review executes as a
  forked reviewer on the same model. No other sub-agent, swarm or workflow was
  started.

## Decisions waiting on the founder

With recommendations in [founder actions](../preflight/founder-actions.md).

| # | Decision | Recommendation |
|---|---|---|
| 1 | Does founder intent say what you meant, and does the architecture follow from it? | Read those two first |
| 2 | Hosting for the service | Vercel, in the shape `rock-mcp` uses |
| 3 | Sign-in, and where the page shell's source lives | Auth0 sign-on; shell in `rock-pages` |
| 4 | Claude: entitlement, approved models, limit, retention | `claude-opus-5-5`; a small preview limit |
| 5 | Notification policy | Opt-in pilot; five kinds; title and link only |
| 6 | Awaiting Reply signal | The existing `[DRAFTS / INCOMPLETE]` list plus a mention |
| 7 | Review and access for this repository | Give your Favor identity access; decide on approvals and Actions |
| 8 | Which identity should the commit on `main` carry | See below |

**On identity.** Every commit is authored and committed as `marco-favor`. The
repository and pull request #24 were created with `mbtiongson1`, because
`marco-favor` is not an organization member and has no access here. GitHub
normally attributes a squash-merge commit to the account that opened the pull
request. If the commit on `main` should carry `marco-favor`, that account needs
access to this repository and should open the pull request.

## Risks to carry forward

- One account can open and merge with zero approvals and no cloud checks.
- Several design points rest on documentation, not tests. Each has a ticket.
- The first pilot depends on other people: the Tech lead, the Workspace
  administrator, the Basecamp account owner, the template owners.
- A template edit closes the Ask Rock path for that template until someone
  reviews it. That needs an owner before the pilot.

## Where to pick up

The frontier is in [the issue map](../planning/issue-map.md). Suggested first
three: hosting, the Claude entitlement facts, and a sandbox Basecamp project.
None of them needs code.
