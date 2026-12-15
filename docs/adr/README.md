# Decision records

Material decisions for Request Intelligence, one per file, numbered in order.
The format follows Favor's `domain-modeling` convention: short, and only the
sections that add something.

## Status

| Status | Meaning |
|---|---|
| **Accepted** | Decided. Either the founder said so directly, or the decision's ticket resolved |
| **Accepted in part** | The stated core is decided; the named remainder is still proposed |
| **Proposed** | A recommendation with reasons, waiting for its ticket. Build nothing that depends on it being true |
| **Superseded** | Replaced by a later record, which it names |

A proposed record is changed by resolving its ticket, then editing the record
in a pull request that links the resolution. Nobody marks their own proposal
accepted.

## Index

| # | Decision | Status | Ratified by |
|---|---|---|---|
| [0001](0001-bounded-context-and-source-of-truth.md) | Basecamp stays the record; this system owns only derived and temporary state | Accepted | Founder intent |
| [0002](0002-runtime-and-deployment.md) | A hosted TypeScript service plus a thin Rock page shell | Accepted | [Decision: runtime, hosting and environments for the service](https://github.com/favorchurch/request-intelligence/issues/2) |
| [0003](0003-identity-and-delegated-authorization.md) | Sign in through Auth0; act with the person's own authority | Accepted | [Decision: staff sign-in, session and ownership of the Ask Rock page](https://github.com/favorchurch/request-intelligence/issues/3) |
| [0004](0004-event-ingestion.md) | An inbound event is a hint; facts come from a fresh read | Accepted in part | [Decision: the bridge's Basecamp identity and who owns the webhook](https://github.com/favorchurch/request-intelligence/issues/13) |
| [0005](0005-notification-policy-and-delivery.md) | Five private notices, minimal content, verified recipients | Accepted in part | [Decision: notification policy and the pilot cohort](https://github.com/favorchurch/request-intelligence/issues/14) |
| [0006](0006-template-registry-and-compiler.md) | Templates stay in Basecamp; a versioned registry and an explicit confirmation | Accepted in part | [Decision: template registry ownership, review of changes and the first template](https://github.com/favorchurch/request-intelligence/issues/19) |
| [0007](0007-lifecycle-projection-and-qa.md) | A read-only projection of who owns the next action | Accepted in part | [Decision: Awaiting Reply, completion and QA evidence](https://github.com/favorchurch/request-intelligence/issues/15) |
| [0008](0008-model-gateway-and-credit-boundary.md) | One gateway; live model calls only from an authorized deployed environment | Accepted | [Decision: model, budget, data handling and retention policy](https://github.com/favorchurch/request-intelligence/issues/6) |
| [0009](0009-execution-proposals-and-preview-first.md) | Operations run as the staff member, behind a proposal, preview first | Proposed | [Research: acting in Rock as the staff member, and a least-privilege service key](https://github.com/favorchurch/request-intelligence/issues/4) |
| [0010](0010-provider-ports.md) | The core depends on ports and names no provider | Accepted in part | Founder intent; shape proposed |
| [0011](0011-engineering-governance.md) | Squash-only, pull request required, rock-steward triage, wayfinder planning | Accepted | Founder instruction |
| [0012](0012-observability-audit-and-retention.md) | Metadata-only records, short retention, honest "unknown" | Accepted in part | [Decision: model, budget, data handling and retention policy](https://github.com/favorchurch/request-intelligence/issues/6) |

| [0013](0013-founder-only-credential-settings.md) | Founder-only settings for entering bot credentials | Accepted in part | [Decision: founder-only settings for bot credentials](https://github.com/favorchurch/request-intelligence/issues/25) |

| [0014](0014-own-agent-path-through-rock-mcp.md) | A second door: staff use their own agent through rock-mcp | Accepted in part | [Decision: the own-agent path through rock-mcp: operations, confirmation and where the tools live](https://github.com/favorchurch/request-intelligence/issues/37) |

| [0016](0016-ask-rock-wire-contract.md) | The Ask Rock page presents; one wire contract carries what the service decided | Proposed | [Prototype: the Ask Rock conversation and draft review](https://github.com/favorchurch/request-intelligence/issues/20) |
| [0017](0017-one-upstash-database-and-conditional-writes.md) | One free Upstash database for preview and production, fenced by conditional writes | Accepted in part | The founder's D1 directive and answers, 2026-12-03 ([handoff (private)](https://github.com/favorchurch/b3-private/blob/main/idk/handovers/2026-12-03-ask-rock-upstash-preview.md)) |

| [0018](0018-idk-autonomy-personal-data-and-intake.md) | Steward autonomy, personal data and retention, voluntary knowledge-gap intake | Accepted | Founder direction, 2026-12-10 |
