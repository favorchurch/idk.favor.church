# ADR 0004: An inbound event is a hint; facts come from a fresh read

Status: Accepted in part

The rule in the title is **accepted**: it is forced by verified facts about
Basecamp and there is no safe alternative. The bridge's identity and the
ownership of the webhook are **proposed**.

Ratified by: [Decision: the bridge's Basecamp identity and who owns the webhook](https://github.com/favorchurch/request-intelligence/issues/13)

## Context

Verified from Basecamp's API documentation on 2026-12-01:

- Webhooks are per project and are **not signed**.
- A to-do payload omits the description, the completed flag and the assignees.
- There is no event for a mention. Mentions exist only as structured
  attachments inside rich text.
- Basecamp retries ten times, then deactivates the webhook.
- Record IDs are 64-bit. The documentation's examples exceed 2^53.

## Decision

1. **A payload contributes three things only:** the event ID, the event kind,
   and a pointer to the record. Everything else is discarded on arrival.
2. **Every fact the bridge acts on comes from reading the record again** with
   the bridge's own identity.
3. **The endpoint URL carries an unguessable secret.** It keeps noise out. It
   is not the security boundary.
4. **Identifiers are parsed losslessly and kept as strings.**
5. **Three levels of idempotency:** event ID at the door, a semantic dedupe key
   per notice, and a client-assigned message ID at the destination.
6. **Webhooks are not trusted to arrive.** A scheduled liveness check confirms
   the webhook is still active, and a reconciliation sweep re-reads recent
   changes. A gap is reported as unknown.
7. **The bridge never recreates or edits a webhook by itself.** That is a
   change to Basecamp configuration and is raised to a person.

## Considered options

- **Trust the payload.** Rejected. Anyone who learns the URL could cause a
  notice with content and recipients of their choosing.
- **Poll only, no webhooks.** Simpler and safe, but slow, and it spends rate
  limit continuously. Kept as the fallback and as the sweep.
- **Use the staff members' own grants to read.** Rejected. A grant is for that
  person's actions and vanishes when they disconnect.

## Consequences

- At least one extra API read per event. Acceptable at this volume, and it is
  what makes forged or stale events harmless.
- The bridge needs its own Basecamp identity that can read the pipeline
  project. Which kind is the open part of this record.
- A missed webhook delays a notice until the next sweep.

## Evidence

Basecamp API: `sections/webhooks.md`, `README.md` (person types, rate
limiting). Implemented and tested: `deliveryDedupeKey`, `chatMessageId`,
`parseJsonPreservingLargeIntegers`, `extractStructuredMentions`. See
[event ingestion](../architecture/event-ingestion.md).
