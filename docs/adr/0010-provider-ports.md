# ADR 0010: The core depends on ports and names no provider

Status: Accepted in part

**Accepted** (founder intent): a provider-independent architecture compatible
with the owner's unified platform vision, with no migration away from Basecamp.
**Proposed**: the shape of the ports.

## Context

The owner is considering a platform above Basecamp and Google Chat, and
possibly ticketing for requests later. Basecamp stays. The risk is an
intelligence layer that works only because it knows Basecamp's list IDs, markup
and event names.

## Decision

1. **The core depends on interfaces.** `RequestProvider` today; a chat delivery
   port, a staff directory port and `ModelProvider` alongside it.
2. **The core holds opaque references.** `ExternalRequestRef` carries a
   provider name, an account, a container, a record ID and a URL, and the core
   interprets none of them.
3. **Adapters own everything provider-specific:** rendering a draft into a
   system's format, parsing its events, reading its mentions, mapping its
   states.
4. **An adapter states its capabilities honestly.** Signed events, structured
   mentions, a native awaiting-reply state: each is true or false, and the core
   adapts. There is no lowest common denominator to pretend to.
5. **Only adapters import adapters.** A build check enforces it, and also that
   no provider is named in `src/domain`, `src/ports`, `src/config` or
   `src/model-gateway`. The one exception is the composition root, `api/`,
   the host entrypoint that wires adapters into the service. It was added with
   the service shell on 2026-12-01 and nothing else is exempt.

## Considered options

- **Write it for Basecamp and generalize later.** Rejected. "Later" means
  rewriting the core while it is in use.
- **A generic ticketing abstraction** modelled on a system Favor does not use.
  Rejected. It would force Basecamp's real strengths through a shape that does
  not fit them.
- **Build a second adapter now** to prove the port. Rejected. No second system
  exists, and a speculative adapter is waste. The in-memory provider is enough
  to keep the port honest.

## Consequences

- A little indirection now, in exchange for a future request system being an
  adapter rather than a rewrite.
- The port will be wrong in places until a second real provider tests it.
  Changing it then is expected and cheap.
- No app directory, no second provider and no migration is in scope.

## Evidence

`src/ports/request-provider.ts`, `src/testing/in-memory-request-provider.ts`,
`src/adapters/basecamp/`, `scripts/check-boundaries.mjs`.
