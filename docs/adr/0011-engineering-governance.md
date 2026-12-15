# ADR 0011: Squash-only, pull request required, rock-steward triage, wayfinder planning

Status: Accepted (founder instruction, 2026-12-01)

## Context

The founder: "it should do usual git initialization and branch protections.
This is a squash only repo, and it will inherit the usual triage setup of
rock-steward for example." Tech engineering stays in GitHub, with no duplicate
pipeline.

What rock-steward does, read from GitHub on 2026-12-01: a ruleset named `main`
on the default branch (no deletion, no force push, pull request required, zero
required approvals, no bypass, no required status checks); priority labels
`P0` to `P3`; size labels `XS` to `XXL`; `wayfinder:*` labels; issue forms with
blank issues disabled; a `CODEOWNERS` file; a pre-push hook; budget-first CI
that runs only on manual dispatch or during a budget window, uses no
third-party actions and pins every downloaded tool by checksum.

Favor plans large efforts with the `wayfinder` skill kept in `rock-pages`: one
map issue, child decision tickets, native blocking relationships, and the
undecided remainder written down as fog.

## Decision

1. **Squash is the only merge method.** Merge commits and rebase merges are
   disabled in the repository settings and in the ruleset. Linear history is
   required.
2. **`main` is protected by a ruleset** with the same rules as rock-steward,
   narrowed to squash. Nobody bypasses it.
3. **Triage is inherited:** rock-steward's priority and size labels and
   meanings, the wayfinder labels, and issue forms in the same style.
4. **Planning uses wayfinder.** Decisions are tickets on a map. Build work is
   filed only when the decisions it rests on are made.
5. **Validation is local by default**, matching the budget-first policy. The CI
   workflow is present and follows rock-steward's pattern.
6. **Staff requests are not filed here.** The issue chooser sends them to
   Basecamp.

## Deliberate differences from rock-steward

| Difference | Why |
|---|---|
| Squash only, with required linear history | The founder asked for it. rock-steward allows all three merge methods |
| A `wayfinder:prototype` label, plus `Epic` and `security` | The wayfinder skill defines four ticket types. All three labels exist in rock-pages |
| `domain:*` labels name this repository's bounded contexts | rock-steward's domain labels describe Rock data domains |
| The CI workflow cannot run | GitHub Actions is disabled for this repository by the organization |
| `CODEOWNERS` names the founder's organization-member account | The founder's Favor identity has no access to this repository yet |

## Consequences

- With zero required approvals, one person can open and merge a pull request.
  That matches rock-steward and is a risk to accept or change.
- Until Actions is enabled, local checks are the only gate, and their output is
  pasted into each pull request.
- Whether to require an approval, enable Actions, or add a second code owner
  are founder decisions and have a ticket.

## Evidence

GitHub API read-back of both repositories' settings and rulesets. See the
[evidence matrix (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/evidence-matrix.md).

## Founder decisions (2026-12-01)

Recorded in [founder actions (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/founder-actions.md):

- **No required approvals.** The `main` ruleset stays at zero.
- **Local checks are the merge evidence.** GitHub Actions stays off for this
  repository; the organization's monthly allowance is small.
- **Code owners** are both of the founder's accounts, `@mbtiongson1` and
  `@marco-favor`.
- **The founding pull request** is squash-merged as it stands, without being
  reopened by the other account.

Read from GitHub on 2026-12-01 after those decisions: `marco-favor` has write
access to `rock-steward` and `rock-dashboards` and **no access to this
repository**, and is not visible as an organization member. GitHub ignores a
code owner without write access, so that line takes effect once the account is
added here.

## Commit identity for deployable work (founder decision, 2026-12-01)

Vercel deploys only commits authored by a member of its team. The founder
decided against buying a seat. Instead:

- **Commits are authored as `rico-favor`,** the Tech team's account, which is
  on the Vercel team. The founder reported checking that such commits deploy.
- **The commit body names who actually did the work and pushed it:** a
  `Pushed-by: marco-favor` line.
- This replaces the earlier instruction to author as `marco-favor`.

One thing this does not settle. Under squash merging, GitHub writes the commit
on `main` itself, and has so far given it the identity of the account that
opened and merged the pull request, not of the commits inside it. Whether a
branch authored this way produces a deployable commit on `main` is recorded in
the evidence matrix once tried.
