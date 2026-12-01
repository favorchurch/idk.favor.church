# Event ingestion

How the bridge learns that something happened in Basecamp, and how it stays
correct when events repeat, arrive late or never arrive. *Proposed* until
[ADR 0004](../adr/0004-event-ingestion.md) is ratified. Facts about Basecamp
are from its API documentation, read 2026-12-01, unless marked otherwise.

## What Basecamp provides

- **Webhooks are per project.** A webhook has an HTTPS payload URL and a list
  of record types. The request pipeline project needs types `Todo`, `Comment`
  and `Kanban::Step`.
- **Events of interest.**

  | Event | Means |
  |---|---|
  | `todo_created` | A request may have been filed |
  | `todo_completed`, `todo_uncompleted` | The completion tick changed |
  | `todo_assignment_changed` | Assignees changed. `details` lists added and removed person IDs |
  | `todo_content_updated` | The request text changed, possibly adding a mention |
  | `comment_created` | A comment was added, possibly with a mention |
  | `kanban_step_*` | A step changed, which is how the form template records "Content: QA Approved" |
  | `todo_copied`, `todo_inserted` and similar | The to-do was moved or copied. Whether a move between lists is visible this way is **not verified** |

- **There is no mention event.** A mention appears only inside the rich text of
  the record, as a structured attachment.
- **Payloads are partial.** For a to-do the payload has no description, no
  completed flag and no assignees.
- **Payloads are unsigned.** The documentation describes no signature or
  shared secret. Requests carry `User-Agent: Basecamp3 Webhook` and an
  `X-Request-Id`.
- **Delivery.** Basecamp retries up to ten times with growing delays, accepts
  only a 2xx response, does not follow redirects, and then **deactivates the
  webhook**.
- **Agents.** When an agent acts on a person's behalf the payload carries
  `performed_by` in addition to `creator`.
- **Children are silent.** Archiving a list does not emit events for the
  to-dos inside it.
- **Limits.** Roughly 50 requests per 10 seconds per IP address, with
  `429` and `Retry-After`.
- **Identifiers are 64-bit.** The documentation's own examples use IDs above
  2^53.

## The rule: an event is a hint

Because payloads are unsigned and partial, the bridge takes exactly three
things from one: the event ID, the event kind, and a pointer to the record.
Everything it acts on comes from reading the record again with its own
identity.

This single rule answers several threats at once:

- **Forgery.** A forged payload can only make the bridge read a record it is
  already allowed to read. It cannot inject content or name a recipient.
- **Staleness.** A fresh read always reflects the current state, so an event
  that arrives after a later change does not produce an outdated notice.
- **Privacy.** Payload content is discarded at the door, so it is never stored
  or logged.

The endpoint also requires an unguessable secret in its URL path, compared in
constant time. That keeps casual traffic out. It is not the security boundary;
the fresh read is.

## Steps

1. **Receive.** Verify the path secret. Parse the body losslessly
   (`parseJsonPreservingLargeIntegers`). Keep event ID, kind, record ID,
   project ID. Reject anything for a project other than the configured one.
   Answer 2xx quickly, so a slow downstream never causes Basecamp to
   deactivate the webhook.
2. **Drop repeats.** If the event ID was seen, stop.
3. **Read.** Fetch the record, its steps and, for a comment, its parent to-do.
   Honor `ETag` and rate limits.
4. **Derive.** From the fresh read, work out what a person should be told:
   - *Mentioned*: structured mentions in the changed text
     (`extractStructuredMentions`), minus people already notified for that
     text.
   - *Assigned*: current assignees who were added by this event.
   - *Completed*: the to-do is ticked now, and QA evidence is satisfied where
     the request type requires it.
   - *Received*: a new to-do in a request list whose creator is the requester.
   - *Awaiting reply*: according to the convention chosen in
     [lifecycle mapping](lifecycle-mapping.md).
5. **Suppress self-inflicted events.** Skip when the change was made by this
   system's own identity, or when the only person to tell is the person who
   made the change.
6. **Resolve and decide.** Map each person to a verified Chat identity, apply
   policy, compute the dedupe key.
7. **Deliver and record.** Send, then store a delivery receipt.

## Idempotency at three levels

| Level | Key | Guards against |
|---|---|---|
| Ingress | Provider event ID | Basecamp retrying the same delivery |
| Meaning | `deliveryDedupeKey`: kind, request, the record that carried the change, recipient, state version | A webhook and a sweep both finding the same change; overlapping events |
| Destination | `chatMessageId`: a client-assigned Google Chat message ID derived from the dedupe key | A crash between sending and recording the receipt |

The state version comes from the fresh read (for a completion, the completion
time). A request that is reopened and completed again therefore has a new key
and notifies again, which is correct.

The record that carried the change is the comment for a mention made in a
comment, and the request itself otherwise. Two comments that each mention the
same person are two notices. For a mention the state version is a value that
does not change when the comment is edited, so an edit does not tell the same
person twice.

All three functions exist and are tested in `src/domain/notification.ts`.

## When events do not arrive

Webhooks can be missed, and Basecamp turns a webhook off after ten failures.
The bridge therefore does not depend on them alone.

- **Liveness check.** On a schedule, confirm the webhook still exists and is
  `active`. If not, raise it to the operator. It must not be silently
  recreated, because recreating it is a write to Basecamp configuration.
- **Reconciliation sweep.** On a schedule, list requests in the pipeline that
  changed since the last checkpoint and run steps 3 to 7 on each. The dedupe
  key makes this safe to run alongside webhooks.
- **Checkpoint.** The sweep advances its checkpoint only after a batch is
  fully processed.
- **Honest gaps.** If a sweep cannot complete, the bridge reports "unknown"
  and never "nothing happened".

The sweep interval and the checkpoint store depend on the hosting decision.

## What is still unproven

These need a live test on a sandbox project and are the subject of a research
ticket:

- Whether moving a to-do between lists emits an event the bridge can use.
- Whether `notified_recipient_ids` in a payload is a reliable signal for
  mentions, or only reflects subscribers.
- Exactly which events a step change produces.
- How a mention in an edited comment appears.
- Whether an agent identity can read everything the bridge needs.
- Real retry timing, to size the acknowledgement path.
