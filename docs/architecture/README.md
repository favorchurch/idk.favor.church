# Architecture documents

Start with [ARCHITECTURE.md](../../ARCHITECTURE.md) at the repository root.
These documents go deeper on one topic each.

| Document | Answers |
|---|---|
| [Domain boundaries](domain-boundaries.md) | What each system owns, and what would cross the line |
| [Flows](flows.md) | How a request moves today, and what is added |
| [Identity and authorization](identity-and-authorization.md) | Who a person is, what they connected, what may be done for them |
| [Event ingestion](event-ingestion.md) | How the bridge hears about changes and stays correct |
| [Template registry](template-registry.md) | How templates stay authoritative in Basecamp and usable here |
| [Lifecycle mapping](lifecycle-mapping.md) | Awaiting Reply, completion and QA |
| [Model gateway](model-gateway.md) | Where a model may be called from, and with what |
| [Data classification and retention](data-classification-and-retention.md) | What is handled how, and kept how long |
| [Ask Rock wire contract](ask-rock-wire-contract.md) | What the Ask Rock page is told, and what it sends. Proposed |
| [Deployment topology](deployment-topology.md) | What runs where, and the gates between environments |
| [Threat model](threat-model.md) | What could go wrong and what stops it |
| [Evaluation strategy](evaluation-strategy.md) | How we will know it works |

## Reading the status words

- **Verified** means checked against a live system or a primary source, with
  the date. Evidence is in the
  [preflight evidence matrix (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/evidence-matrix.md).
- **Proposed** means a recommendation with reasons. It becomes a decision when
  its ticket resolves and its decision record is marked accepted.
- **Open** means a fact or a decision is missing. Each open item has a ticket
  on the [issue map (private)](https://github.com/favorchurch/b3-private/blob/main/idk/planning/issue-map.md) or is listed there as fog.

Founder intent overrides anything here. See
[founder intent](../context/founder-intent.md).
