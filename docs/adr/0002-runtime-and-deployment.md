# ADR 0002: A hosted TypeScript service plus a thin Rock page shell

Status: Accepted (founder decision with the Tech lead, 2026-12-01)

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
[evidence matrix (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/evidence-matrix.md).

## Resolution (2026-12-01)

The founder decided, with the Tech lead's agreement: **Vercel**, in the shape
`rock-mcp` uses. Recorded in [founder actions (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/founder-actions.md).

What follows from it, and how far each point is verified:

- **Team.** The service goes in Favor's existing Vercel team. Read through the
  founder's Vercel connector on 2026-12-01: the team exists and already hosts
  `rock-mcp`; there is no project for this application yet.
- **State store.** The founder's instruction was "any; check what Favor uses on
  Vercel". Favor's Vercel services use **Upstash Redis** (`rock-mcp`,
  `connect.favor.church`, `connectsignups.favor.church`, `forms.favor.church`,
  `next.favor.church`, `fluro-backup-mcp`; read from their repositories). So
  the store is Upstash Redis behind a port, with an in-memory double for tests.
- **Keyless credentials.** Vercel issues an OIDC token to each function, and
  the Claude API accepts federation issuers and rules. Both were read in the
  vendors' documentation. Neither has been exercised, so the workspace-scoped
  key remains the fallback.
- **Runtime variable.** `RI_ENVIRONMENT` must be set as a runtime variable,
  because the build sets `CI`.

Still open: creating the project, its domain and its environments, which is
[Task: provision the deployed preview environment and its secret store](https://github.com/favorchurch/request-intelligence/issues/8).

## Amendment (2026-12-03)

The state store is one dedicated Upstash Redis database on the free plan,
shared by preview and production and separated by key prefix, by the
founder's decision. Favor's shared Redis is no longer Ask Rock's store. See
[ADR 0017](0017-one-upstash-database-and-conditional-writes.md).
