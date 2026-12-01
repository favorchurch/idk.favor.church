# ADR 0008: One gateway; live model calls only from an authorized deployed environment

Status: Accepted in part

**Accepted** (founder instruction): organizational Claude credits are used only
by the deployed Rock application, never from local development, agent sessions
or CI, which use mocks. **Proposed**: which model, the budget, and the
data-handling details.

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
5. **No live provider ships in this repository yet.** One is injected by a
   deployed entrypoint, so no path here can reach a real model.
6. **The model proposes; code decides.** Its output never authorizes, never
   selects a recipient and never triggers an action.
7. **Staff input and retrieved content are typed separately.** Retrieved
   content is data and never becomes an instruction.
8. **Usage records are metadata only.** There is no field for content.
9. **The credential is keyless where the host allows it,** otherwise a key
   scoped to a dedicated workspace with a spend limit, held only in the
   deployed secret store and entered there by the founder.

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
