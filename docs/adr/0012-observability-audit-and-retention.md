# ADR 0012: Metadata-only records, short retention, honest "unknown"

Status: Accepted in part

Ratified by: [Decision: model, budget, data handling and retention policy](https://github.com/favorchurch/idk.favor.church/issues/6)

## Context

This system will see request content, hold staff members' Basecamp grants and
send messages to people. It needs to be operable and accountable without
becoming a second archive of confidential content. rock-steward's standing
rule applies: missing or partial evidence is unknown, never healthy.

## Decision

1. **Logs carry identifiers, kinds, outcomes and timings.** Never request
   text, comment text, message text, prompts, responses or tokens.
2. **Webhook payloads are not stored.** They are reduced to an ID, a kind and
   a pointer on arrival.
3. **Model prompts and responses are not stored** by this system.
4. **Every notice has a delivery receipt** saying sent, skipped with a named
   reason, or failed. It has no field for content.
5. **Every write this system makes is audited:** who, as whom, what, where,
   when and the outcome.
6. **Unknown is reported as unknown.** A sweep that could not finish, or a
   system that could not be reached, is never reported as "nothing happened".
7. **Retention is short and stated** per kind of data, and a person's data is
   removed when they disconnect or leave.
8. **The bridge has a pause switch** that a person can use without a deploy.

The proposed periods are in
[data classification and retention](../architecture/data-classification-and-retention.md).

## Considered options

- **Keep full payloads and prompts for debugging.** Rejected. It is the
  archive this system must not become. Synthetic replays cover debugging.
- **Keep nothing.** Rejected. Without receipts nobody can answer "was I told?",
  and without an audit nobody can answer "who filed this?".

## Consequences

- Debugging a real incident relies on IDs and a fresh read from Basecamp, not
  on stored content.
- The retention periods need the founder's and the data protection owner's
  agreement before a pilot stores anything real.
- Detecting that a person has left staff depends on the identity decision.

## Evidence

`DeliveryReceiptSchema` and `UsageRecord`, with tests asserting neither can
carry content.

## Resolution so far (2026-12-01)

**Accepted** (founder decision as data protection owner, recorded in [founder actions (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/founder-actions.md)):
retention is **30 days**, and a staff member's conversation history is theirs.
See [ADR 0008](0008-model-gateway-and-credit-boundary.md) for how "history is
the user's" is read.

**Still proposed:** the retention period of each other class of record
(delivery receipts, dedupe keys, audit entries), which the
[data classification](../architecture/data-classification-and-retention.md)
lists.
