# Ask Rock: Gate 2 approved and applied to Rock Preview

Date: 2026-12-02. Status of the mission "Ask Rock: Decision-to-Preview": the
UI is approved and on Rock Preview in its honest "not connected" state. The
connected preview is still blocked on work outside this session (below).

## Where things stand

| Item | State | Evidence |
|---|---|---|
| Gate 1 decisions | Approved with changes | `2026-12-02-ask-rock-decisions-for-approval.md` |
| Gate 2 UI | Approved by the founder, including round 2 (text levels, requests-only scope line, request-type starters) | Gate 2 doc, claude.ai artifact `MQMFpMDUCYSEui8AxPhXtd` |
| Scope guardrails | Decided; only the page layer is built | `2026-12-02-ask-rock-scope-guardrails.md` |
| Prompt cache | One-hour lifetime, priced at the one-hour rate (US$4.00/MTok for `claude-sonnet-5-5`) | commit `13ed70f` |
| Quiet-hour suggestion | After an hour with no turn, the composer hint suggests a new request. Suggestion only | rock-pages `e7a9af92`, harness section `quiet` |
| Rock Preview | Page 1200 / Block 2028 hold rock-pages `e7a9af92`; verify OK; own Auth rows 0; anonymous `/ask-rock` goes to login | rock-pages `CURRENT-STATE.md` |
| Signed-in check | Seen in ego-browser at 1440 light and dark, 390 light, drawer and Escape, own-AI panel, guidelines link | screenshots in rock-pages `findings/` (gitignored, contain a name) |
| Production | Not touched | |

## Verified, read, not done

- **Verified:** `pnpm run check` (379 tests), rock-pages package tests (59),
  core checks (31), every harness section, axe with no violations in 17 states,
  gitleaks clean on the package, the preview apply and verify above.
- **Read, not verified:** that the Claude Console shows how often the workspace
  hits a rate limit. It shows usage and spend; rate-limit hits are unconfirmed.
- **Not done:** phone width in dark on real Rock; anything past "not connected"
  on Rock, which needs the service routes; a spend alert below US$120.

## Waiting on the founder or others

1. **A spend alert.** With turn limits deferred, one heavy user or a runaway
   agent could use the whole US$120 month and stop Ask Rock for everyone until
   the 23rd. Recommended before real staff use: check what the Console shows and
   set an alert below the limit.
2. **Auth0 host entry** (ticket 21) in `rock-auth0`. A merge there deploys to the
   live tenant shared with production. Open a PR, request `rico-favor`'s review,
   state that the intent is to know who is signed in, and never merge it here.
3. **Service routes** for the wire contract, then PR 43's merge (approved, H3).
4. **Basecamp integration** (ticket 17) and the state store (ticket 8).
5. **Not yet built from the guardrail decisions:** the system-prompt scope rules,
   the per-turn scope check, the `scope` event with its decline pointing to the
   own-AI panel and the Favor AI Guidelines, and content-free counts.
6. **Housekeeping from Gate 1:** renumber the wire-contract ADR to 0016 (H1),
   comment on ticket 20 (H2), the structural-drift registry check (D6).
