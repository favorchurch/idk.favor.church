# ADR 0018: Autonomous stewardship, private personal data and voluntary intake

Status: **Accepted** for founder decisions below (2026-12-10); storage selection,
grant mappings, exceptional publication classes and operational rollout are **not** accepted by this ADR.

## Decision

- **Ask** is request-first. Keep the interactive Claude Sonnet runtime and
  Request Intelligence rules. Questions are secondary. Basecamp stays the request
  record; Google Chat remains a notification channel. Drafting does not authorize
  filing. Confirmation binds the requester, destination and exact content; only
  the existing verified-receipt path can declare a request filed.
- **Knowledge** is a permission-controlled library. Rock Auth0 authenticates;
  Rock Security authorizes people. A Rock account alone does not grant idk
  access. Shared knowledge is separate from private conversations, attachments
  and library state. **Rock usage personalization is off by default.** No new
  personal telemetry for hypothetical recommendations.
- **Bananabot** (`bananabot@favor.church`) is intended to own the whole
  knowledge base and the repository operationally, including discovering its
  own work, researching authorized signals, publishing, maintaining,
  recovering, operating pipelines and deploying within granted authority.
  It uses a separately authenticated service principal and runtime. **Routine
  eligible publication is autonomous; a human stamp is optional.** Stamp,
  validation and authorship make different claims. Exceptional decisions can
  stop for the policy owner; do not turn this into universal editor approval.
  **B3** is only the character and activity presentation, never a principal.
- **Retention:** preserve idk conversations and reading history without a
  default expiration, subject to infrastructure and plan limits; raise
  forecast capacity problems to Marco before changing retention. Attachment
  bytes and derived copies expire after **30 days**, not on last read. Do not
  silently trim or retain copies via logs, prompts or backups.
- **Knowledge gaps** are voluntary: a person can review and explicitly share
  selected unanswered conversation text or a summary. Bananabot may assess,
  research and publish an established answer within policy. If actionable, it
  can notify Marco in Google Chat or file a separately authorized
  Bananabot-owned Basecamp work item. Neither is permission to ingest personal
  history or file as the person.

## Scope and interaction with earlier records

This supersedes the application-side 30-day/default draft-linked retention
for idk conversation history in ADRs [0008](0008-model-gateway-and-credit-boundary.md)
and [0012](0012-observability-audit-and-retention.md). It does not extend
upstream model/provider retention, preserve raw prompts or source dumps, or
change the draft, notification or OAuth grant retention rules. Conversation
messages are first-party product records, not a debugging trace. User
deletion, departure/revocation and applicable deletion obligations still need
a policy and tested workflow. Gap submission and audit retention are not
settled here. Do not apply indefinite retention to everything.

The 2026-12-09 [umbrella planning issue](https://github.com/favorchurch/idk.favor.church/issues/44)
and Design 2 contain earlier proposals. These ratified decisions take precedence
where they disagree. This is not a design gold stamp, permission rollout,
credential onboarding, production deployment or change to GitHub
governance, Favor Review or the credit boundary.

Implementation notes: [idk foundation boundaries](../architecture/idk-foundations.md),
[steward operations](../architecture/idk-steward.md) and
[infrastructure assessment](../architecture/idk-infrastructure.md).
