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
- **Design image generation is allowed** within the limits in `AGENTS.md`.
  It does not authorize calling an application model from this session or
  using the application's credentials.
- **Rock Preview** needs the four checks in `AGENTS.md` stated in your reply
  before the first call.
- **Do not start sub-agents or workflows** for work in this repository unless
  the founder asks for them in that session.
- **Handoffs** go in `idk/handovers/` in the private repository `favorchurch/b3-private`,
  named by date and topic. Never commit one to this public repository.
- **Finish honestly.** Report what was verified, what was only read, what was
  skipped and why, and every decision that is waiting on the founder.

<!-- favor-review-policy:start -->
## Recommended PR review

Favor Review (`/review`) is an optional, recommended code review service available to Favor Church contributors and agents. Use it when beneficial to improve code quality and identify potential issues.

Favor Review is not a merge gate. Neither requesting a review, receiving a completed review, nor obtaining an approval verdict is required to merge. Review verdicts are advisory.

Exercise engineering judgment, address genuine issues, and comply with existing repository safeguards and merge authorization.

To use it, post `/review` as the first line of a PR comment (`gh pr comment <n> --body "/review"`). It runs on any pull request, whatever its base branch, including a lane's pull request into an integration branch (see "Integration branches for long-running work" in `AGENTS.md`). Personal, local, subagent and other review mechanisms remain valid. Pending reviews, service failures and exhausted subscriptions do not by themselves block a merge. If someone explicitly asks for a particular review workflow for a task, follow that request for that task only.
<!-- favor-review-policy:end -->
