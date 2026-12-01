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
- **Rock Preview** needs the four checks in `AGENTS.md` stated in your reply
  before the first call.
- **Do not start sub-agents or workflows** for work in this repository unless
  the founder asks for them in that session.
- **Handoffs** go in `docs/handovers/`, named by date and topic.
- **Finish honestly.** Report what was verified, what was only read, what was
  skipped and why, and every decision that is waiting on the founder.
