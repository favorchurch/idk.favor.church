# ADR 0008: One gateway; live model calls only from an authorized deployed environment

Status: Accepted (founder instruction and founder decision, 2026-12-01)

**Accepted** (founder instruction): organizational Claude credits are used only
by the deployed Rock application, never from local development, agent sessions
or CI, which use mocks. **Accepted** (founder decision, see Resolution): the
model, the budget and the retention terms.

Ratified by: [Decision: model, budget, data handling and retention policy](https://github.com/favorchurch/request-intelligence/issues/6)

## Context

The founder has organizational Claude credits and was explicit about where
they may be spent. The owner wants a provider-independent architecture. No
model integration exists at Favor today.

## Decision

1. **One module is the only path to a model:** `src/model-gateway/`. A build
   check fails if a vendor SDK, host or credential name appears anywhere else.
2. **The environment decides, and nothing overrides it.** Local, test and CI
   always get a mock. A CI runner cannot claim to be deployed: conflicting
   signals are an error. A deployed environment must say `enabled` or `mock`
   explicitly or it fails, and a deployed entrypoint refuses to start unless it
   has been told which deployed environment it is.
3. **Production is not on the list** of environments allowed to make live
   calls. Adding it is a reviewed change with its own decision.
4. **Model IDs are an approved allowlist in configuration.** No code names a
   model.
5. **A live provider can only be built from a live decision the gateway itself
   issued.** The provider now exists, under `src/model-gateway/`. Nothing wires
   it into the deployed entrypoint yet, and the gateway never issues a live
   decision for a local, test or CI environment, so no path here reaches a real
   model.
6. **The model proposes; code decides.** Its output never authorizes, never
   selects a recipient and never triggers an action.
7. **Staff input and retrieved content are typed separately.** Retrieved
   content is data and never becomes an instruction.
8. **Usage records are metadata only.** There is no field for content.
9. **The credential is keyless where the host allows it,** otherwise a key
   scoped to a dedicated workspace with a spend limit, held only by
   the deployed application. See [ADR 0013](0013-founder-only-credential-settings.md)
   for how the founder enters it.

Points 1 to 5 and 8 are implemented and tested.

## Considered options

- **Call the vendor SDK wherever it is needed.** Rejected. The credit boundary
  could not be enforced in one place, and the vendor would become structural.
- **Allow live calls locally behind a flag.** Rejected. It is exactly what the
  founder ruled out, and flags get left on.
- **Fall back to a mock when a deployed environment is misconfigured.**
  Rejected. A deployment that silently answers with canned text is worse than
  one that fails.
- **Anthropic's managed agents.** Not needed. The compiler is a short,
  code-controlled conversation with a typed output, not an open-ended agent.

## Consequences

- Developers and agents can never see real model behaviour locally. Quality is
  measured only in the deployed preview, with an approved budget.
- The founder has to confirm entitlement, workspace, spend limit, approved
  models and retention terms before the first live call.
- A second model vendor later is another implementation of one interface.

## Evidence

`src/model-gateway/gateway.ts`, `tests/model-gateway.test.ts`,
`scripts/check-boundaries.mjs`. Model IDs and prices from the Claude API
reference cached 2026-11-03. See [model gateway](../architecture/model-gateway.md).

## Resolution (2026-12-01)

The founder confirmed and decided, recorded in [founder actions (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/founder-actions.md):

| | Decision |
|---|---|
| Entitlement | Programmatic API usage in the Claude Console, organization "Favor Database - Marco". This application is an approved use |
| Model | **Sonnet**, for drafts, at **medium** effort |
| Spend limit | **US$120 a month**, resetting on the 23rd |
| Retention | **30 days**. Inputs and outputs are not used for training. "History is the user's" |
| Credential | Workload identity federation from Vercel preferred; a workspace-scoped key if federation is not available |

How this record reads two of those, to be corrected if wrong:

- **"Sonnet"** is `claude-sonnet-5-5`. The founder confirmed this reading on
  2026-12-01, to stand until further notice. Model ID `claude-sonnet-5-5`
  (US$2 input and US$10 output per million tokens, from the Claude API
  reference as cached on 2026-11-03). The ID is configuration
  (`RI_MODEL_ALLOWLIST`), and effort is configuration too, so either can be
  changed without a code change. No other model is on the allowlist.
- **"History is the user's"** means the chat history. The founder confirmed it
  on 2026-12-01: "history is the chat history". A staff member's chat history
  with the assistant belongs to that staff member. This record still reads
  that as: visible only to them, deletable by them, and gone after 30 days at
  the latest. Those three consequences are this record's, not the founder's
  words.

The spend limit is enforced in two places: on the Console workspace, which is
the authority, and by the gateway, which stops calling once its own usage
records reach the month's limit. When the limit is reached, calls stop and the
staff member is told they can file by hand.

Still open: the dedicated workspace and the credential itself, which is
[Task: provision the Claude credential in the deployed preview environment](https://github.com/favorchurch/request-intelligence/issues/9).
Production remains unauthorized.

## Amendment (2026-12-03)

A live gateway now writes every attempt's usage to the same ledger its spend
limit reads (`UsageLedger.record`), refuses to start without a writable ledger,
and stops making live calls in an instance whose ledger write failed. Live
calls remain unauthorized. See
[ADR 0017](0017-one-upstash-database-and-conditional-writes.md).
