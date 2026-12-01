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
| [0002](0002-runtime-and-deployment.md) | A hosted TypeScript service plus a thin Rock page shell | Proposed | [[ticket: Decision: runtime, hosting and environments for the service]] |
| [0003](0003-identity-and-delegated-authorization.md) | Sign in through Auth0; act with the person's own authority | Proposed | [[ticket: Decision: staff sign-in, session and ownership of the Ask Rock page]] |
| [0004](0004-event-ingestion.md) | An inbound event is a hint; facts come from a fresh read | Accepted in part | [[ticket: Decision: the bridge's Basecamp identity and who owns the webhook]] |
| [0005](0005-notification-policy-and-delivery.md) | Five private notices, minimal content, verified recipients | Proposed | [[ticket: Decision: notification policy and the pilot cohort]] |
| [0006](0006-template-registry-and-compiler.md) | Templates stay in Basecamp; a versioned registry and an explicit confirmation | Accepted in part | [[ticket: Decision: template registry ownership, review of changes and the first template]] |
| [0007](0007-lifecycle-projection-and-qa.md) | A read-only projection of who owns the next action | Proposed | [[ticket: Decision: Awaiting Reply, completion and QA evidence]] |
| [0008](0008-model-gateway-and-credit-boundary.md) | One gateway; live model calls only from an authorized deployed environment | Accepted in part | [[ticket: Decision: model, budget, data handling and retention policy]] |
| [0009](0009-execution-proposals-and-preview-first.md) | Operations run as the staff member, behind a proposal, preview first | Proposed | [[ticket: Research: acting in Rock as the staff member, and a least-privilege service key]] |
| [0010](0010-provider-ports.md) | The core depends on ports and names no provider | Accepted in part | Founder intent; shape proposed |
| [0011](0011-engineering-governance.md) | Squash-only, pull request required, rock-steward triage, wayfinder planning | Accepted | Founder instruction |
| [0012](0012-observability-audit-and-retention.md) | Metadata-only records, short retention, honest "unknown" | Proposed | [[ticket: Decision: model, budget, data handling and retention policy]] |
