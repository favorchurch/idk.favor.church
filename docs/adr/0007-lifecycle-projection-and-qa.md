# ADR 0007: A read-only projection of who owns the next action

Status: Accepted in part

Ratified by: [Decision: Awaiting Reply, completion and QA evidence](https://github.com/favorchurch/idk.favor.church/issues/15)

## Context

The founder: think of "Awaiting Reply" as a status, and the requester owns the
reply. A request is approved "when basecamp = completed / ticked, and QA if
needed stamps approval."

Verified on 2026-12-01: Basecamp has no status field. Lists mix request types
with workflow states. `[DRAFTS / INCOMPLETE]` is described by its owners as
where incomplete requests are placed. The form template carries a step named
"Content: QA Approved". The email template records QA through a yes/no field
and two checklists.

## Decision

1. **This system runs no workflow.** It derives a projection from Basecamp:
   request type, stage, next actor, QA evidence, and the facts that produced
   them.
2. **The projection is never written back** and never outranks Basecamp.
3. **Unknown is a valid answer** and is never treated as fine.
4. **Awaiting Reply is read from signals Tech already produces:** a request
   placed in `[DRAFTS / INCOMPLETE]`, and a mention of the requester on an open
   request. No new habit and no change to Basecamp's structure.
5. **Completion is the tick, plus QA evidence where the request type requires
   QA.** A tick without required QA is "in QA", not complete.
6. **Four signals stay separate:** accepted for work, QA approved, authorized
   to send or publish, completed. A tick is never a trigger for a new action.

## Considered options

- **Add a status field in Basecamp** through a naming convention, a step or a
  list. Clear, but a structural change other teams would see. Not authorized.
- **Hold the status here**, set by the request processor. Unambiguous, but the
  state would live outside Basecamp and Tech would need a new habit. Kept in
  reserve if the existing signals prove insufficient.
- **Infer it with a model** from comment text. Rejected. A status that drives
  notifications must not depend on a guess.

## Consequences

- Reading a list move depends on an event that is not yet verified. If it is
  not available, the sweep observes the list with some delay.
- Which request types need QA, and what proves it, must come from the template
  owners. Until then QA evidence is unknown for types without a rule.
- A requester who files on someone's behalf by hand is the to-do's creator but
  not the real requester. Ask Rock avoids this; hand-filed requests do not.

## Evidence

Live read of the request pipeline lists and templates. See
[lifecycle mapping](../architecture/lifecycle-mapping.md).

## Resolution so far (2026-12-01)

**Accepted** (founder decision, recorded in [founder actions (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/founder-actions.md)): "Awaiting Reply" is
**option B, a mention of the requester on an open request**. The
`[DRAFTS / INCOMPLETE]` list is not the signal. In the founder's words it
"reflects the state of the ask itself and may be more internal".

Consequences, proposed by this record and not yet confirmed:

- A mention of the requester on their own open request is one notice, of the
  kind "awaiting reply". It does not also produce a "mentioned" notice.
- The mention has to come from someone other than the requester.
- Awaiting reply ends when the requester next comments on the request, or when
  the request is completed. Both are read from Basecamp; nothing is stored as
  a status here.
- The known weakness stands: not every mention is a question.

**Also recorded:** QA is done by Department Heads (for example Global,
Brisbane). Which request types need it, and what counts as evidence, still
needs their detail and stays on the ticket.
