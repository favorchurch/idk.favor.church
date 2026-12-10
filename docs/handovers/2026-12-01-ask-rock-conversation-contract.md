# Handover: the Ask Rock conversation page and its wire contract

Date: 2026-12-01. Follows
[the founder's decisions](2026-12-01-founder-decisions.md).

## What happened

The Ask Rock page in `favorchurch/rock-pages` was redesigned from a static
shell into a conversation with a Basecamp request that takes shape beside it
(rock-pages pull request 1233). The page needed a statement of what this
service tells it. This session wrote that statement here, as a proposal, with
schemas, a presenter and tests. **No route was added. Nothing was deployed. No
model was called and no credential was read.**

## What is in this repository now

| Path | What it is |
|---|---|
| `docs/adr/0015-ask-rock-wire-contract.md` | The proposal and its reasons. Status: Proposed |
| `docs/architecture/ask-rock-wire-contract.md` | The contract, call by call |
| `src/service/ask-rock/contract.ts` | The contract as schemas, version 1 |
| `src/service/ask-rock/present-draft.ts` | `presentDraft`: a draft to the page's view of it, with the state taken from `evaluateSubmission` |
| `src/service/ask-rock/own-agent-prompt.ts` | The one text of the copy prompt |
| `examples/ask-rock-*.synthetic.json` | Four synthetic examples the tests validate |
| `tests/ask-rock-contract.test.ts` | 15 tests |

## What was verified, and how

- `pnpm run check` on the final commit: typecheck, lint, boundary check,
  tests, build. Output is in the pull request.
- The page, in rock-pages, against a scripted fixture of this contract in a
  real browser. Not against this service.

## What was not done, and why

- **No route.** A readiness route needs the sign-in to say who is asking, and
  no Auth0 application exists for Ask Rock. A route that answered without
  knowing who asked would be a second, weaker door.
- **No deployment.** Nothing a deployment would serve has changed.
- **No Rock write.** The preview REST key in the session's environment
  answered `401` on every read, so the redesigned page was not applied to
  Rock Preview. Preview still holds the earlier static shell.
- **No signed-in look at the page in Rock.** The harness has no signed-in
  browser, and Rock refuses a person token for a staff account.
- **No change to rock-mcp.** The own-agent tools are the Tech lead's to place.
- **No issue was filed or closed.** The record links the tickets that exist.

## Readings to confirm

1. **The page's interface lives in rock-pages, inline in the block,** and is
   no longer loaded from this service's origin as
   `deploy/rock/ask-rock-page/README.md` first sketched. That file now says
   so. If the founder or the Tech lead wants the interface served from here
   instead, ADR 0015 lists it as a considered option.
2. **A submission is the confirmation,** in one call, carrying only the
   fingerprint of the content.
3. **The prompt names `rock_usage` and no request tool.** When rock-mcp gains
   request tools, they are found through that guide and the text can stay.
4. **The proposal is ratified by the existing prototype ticket** (20). No new
   ticket was opened for it.

## Waiting on the founder

- Ratify, change or reject ADR 0015.
- A working Rock Preview key, so the page can be applied and looked at.
- How a Rock page proves who is signed in to this service (ticket 21), which
  decides whether the service needs a `favor.church` name.
- Whether the own-agent tools go into rock-mcp before Ask Rock has its own
  model (ticket 37).

## Next

In order, each small: the readiness route once sign-in exists; reading and
editing a draft; turns through the model gateway; submission once a Basecamp
integration is registered.
