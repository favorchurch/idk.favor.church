# ADR 0002: A hosted TypeScript service plus a thin Rock page shell

Status: Proposed

Ratified by: [Decision: runtime, hosting and environments for the service](https://github.com/favorchurch/request-intelligence/issues/2)

## Context

The founder wants a chat page in Rock, deployments that follow `rock-pages`,
and Claude credits used only from the deployed Rock application.

Verified on 2026-12-01:

- `rock-pages` deploys Lava, SQL, HTML and JavaScript into Rock through
  idempotent provisioners that a person runs. It has no build and no automated
  deployment. A Rock page cannot hold a secret or run a long-lived service.
- `rock-mcp` is Favor's closest precedent for an AI-facing service: TypeScript
  in strict mode, Auth0 sign-in resolving each caller to a Rock person, Upstash
  Redis for state, deployed on Vercel.
- `rock-steward` names "the new Deno Deploy platform under Favor's deployment
  organization" for its receiver. That deployment was deferred.
- No Basecamp integration, Google Chat app or model integration exists in the
  organization.

## Decision

Two deployables.

1. **The service**, from this repository: TypeScript, strict, ES modules, the
   same toolchain versions as `rock-mcp` (TypeScript 6, Vitest, ESLint, zod,
   pnpm, Node 22). It holds every secret and does all integration work.
2. **The Ask Rock page shell**, in Rock under the staff-only page root: a thin
   block that mounts the chat interface from the service. No secret, no model
   call, no business logic. Provisioned by Guid, preview first, by
   `rock-pages` rules.

**Recommended host: Vercel**, in the shape `rock-mcp` already uses. The
scaffold is host-neutral, so choosing Deno Deploy instead costs nothing now.

**Recommended state store: a small managed key-value store**, as `rock-mcp`
uses. Everything stored is small, keyed, and expiring.

Four environments: local and CI (mocks only), deployed preview, deployed
production (not authorized).

## Considered options

- **Everything inside Rock** (Lava endpoints and SQL, or a compiled plugin).
  Rejected. Lava cannot protect a secret from Rock administrators, a compiled
  plugin recycles the Rock app pool on deploy and puts every Rock user at
  risk, and neither is a reasonable place for OAuth flows, webhooks or a model
  client.
- **Deno Deploy.** A real alternative with a Favor organization behind it. Not
  recommended first only because no Favor service has shipped there yet.
- **A server on the Rock host.** Rejected. That host must not receive more
  credentials or processes, per rock-steward.
- **Python**, matching rock-steward and the provisioners. Rejected for the
  service: Favor's web services are TypeScript, and so are the precedents for
  sign-in and structured model output.

## Consequences

- The page shell touches `rock-pages` territory. Where its source lives is
  part of the identity decision. Until then `deploy/rock/ask-rock-page/` holds
  the contract and no script that can write to Rock.
- A hosting account, domains and a secret store have to be provisioned by
  their owner.
- A second runtime to operate is the price of keeping secrets out of Rock.

## Evidence

`favorchurch/rock-pages` `AGENTS.md` and its `create-rock-page` skill;
`favorchurch/rock-mcp` `README.md` and `package.json`;
`favorchurch/rock-steward` `AGENTS.md`. Details in the
[evidence matrix](../preflight/evidence-matrix.md).
