@AGENTS.md

## Claude Code notes

`AGENTS.md` above is the authority. These lines only add what is specific to
running as Claude Code in this repository.

- **You are not the deployed application.** This session must never call the
  Claude API on the project's behalf, read or request a model credential, or
  run anything that would. The model gateway returns a mock here by design.
  Do not work around it.
- **Founder intent governs.** When a task conflicts with
  `docs/context/founder-intent.md`, stop and say so.
- **Load the skill before the work it covers**, as listed in `AGENTS.md`. The
  `wayfinder`, `grilling` and `domain-modeling` skills are not installed
  globally; read them from `favorchurch/rock-pages` when you need them and say
  that you did.
- **No image generation.** Impeccable's `impeccable-asset-producer` agent and
  its comp, plate and "visualize" steps make pictures with an image model. That
  is a model call. Do not start that agent or run those steps here, whatever the
  vendored files say. Say the capability is unavailable and build in code.
  Only the founder can change this limit.
- **Rock Preview** needs the four checks in `AGENTS.md` stated in your reply
  before the first call.
- **Do not start sub-agents or workflows** for work in this repository unless
  the founder asks for them in that session.
- **Handoffs** go in `docs/handovers/`, named by date and topic.
- **Finish honestly.** Report what was verified, what was only read, what was
  skipped and why, and every decision that is waiting on the founder.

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
