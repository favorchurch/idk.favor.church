# Lifecycle mapping

The founder's two rules:

> When someone submits an incomplete request, whose responsibility is it to
> follow up? The one who is making. The owner will be replying. Think of
> "Awaiting Reply" as a status.

> What currently determines whether a request is approved? When basecamp =
> completed / ticked, and QA if needed stamps approval.

This system does not run a workflow. It reads Basecamp and answers one
question for each request: **who owns the next action?** *Proposed* until
[ADR 0007](../adr/0007-lifecycle-projection-and-qa.md) is ratified.

## What Basecamp records today

Observed live on 2026-12-01:

| Signal in Basecamp | What it tells us |
|---|---|
| The to-do exists in a request list | A request was filed |
| Which list it is in | Either its type, or its workflow state, never both (see the [SOP audit (private)](https://github.com/favorchurch/b3-private/blob/main/idk/context/basecamp-sop-audit.md)) |
| `[FOR TRIAGE]` | Waiting for Tech to look at it |
| `[DRAFTS / INCOMPLETE]` | "If your request is incomplete, we will place them here." |
| `[NEED MEETING]` | Needs a conversation before work |
| Assignees | Who is expected to act |
| A step such as "Content: QA Approved" | A QA checkpoint, ticked or not |
| The completion tick | Done |
| Comments and mentions | The conversation, including questions to the requester |

Basecamp has no field called status and none called Awaiting Reply.

## The projection

A small read-only record, recomputed from Basecamp whenever it is needed:

| Field | Meaning |
|---|---|
| Request reference | Pointer to the Basecamp to-do |
| Type | General issue, feature, form, email, dashboard, app deployment, or unknown |
| Stage | Submitted, in triage, awaiting reply, needs meeting, in progress, in QA, completed, or unknown |
| Next actor | The requester, Tech, a QA approver, or nobody |
| QA evidence | Not applicable, pending, approved, or unknown |
| Evidence | Which Basecamp facts produced this reading, and when they were read |

Rules:

- It is **never written back** to Basecamp and never shown as more
  authoritative than Basecamp.
- **Unknown is a valid answer.** If the signals do not clearly say, the
  projection says unknown. It does not guess, and unknown is never treated as
  "fine".
- It is derived by the Basecamp adapter. A future request system with real
  statuses would fill the same record directly.

## Awaiting Reply

The founder asked for this as a status and for a notification when it applies.
Basecamp has no such field, and changing Basecamp's structure is not
authorized. So the question is which existing signal means it.

| Option | How it works | For | Against |
|---|---|---|---|
| **A. The existing list** | A request in `[DRAFTS / INCOMPLETE]` is awaiting reply | Already the SOP; no new habit for Tech | Depends on move events being observable, which is unverified; the list also holds stale drafts |
| **B. A mention of the requester by Tech on an open request** | Tech asks a question and tags the requester | Natural; already produces a "mentioned" notice | Not every mention is a question; cannot tell when it has been answered |
| **C. An explicit action in this system** | The request processor marks it awaiting reply from Ask Rock or a chat action | Unambiguous | A new habit for Tech; the state lives outside Basecamp, which strains the ownership rule |
| **D. A written convention in Basecamp** | A short agreed phrase or a dedicated step on the to-do | Lives in Basecamp; unambiguous | Needs agreement from the template owners; a step is a structural addition |

**Decided (founder, 2026-12-01): option B.** A mention of the requester on an
open request means awaiting reply. `[DRAFTS / INCOMPLETE]` is not used as the
signal, because it "reflects the state of the ask itself and may be more
internal". The details that follow from B are in
[ADR 0007](../adr/0007-lifecycle-projection-and-qa.md). The paragraphs below
are the original recommendation, kept for the reasoning.

**Original recommendation.** Start with **A plus B**: treat a request moved to
`[DRAFTS / INCOMPLETE]` as awaiting reply, and let a mention of the requester
carry the question to them. Both are things Tech already does. Add nothing new
until the pilot shows that these two signals miss real cases.

This recommendation depends on a fact not yet proven: that the bridge can see a
to-do move between lists. If it cannot, the reconciliation sweep can still
observe the list a request is in, at the cost of delay.

Option B does not depend on that unproven fact.

## Completion and QA

The founder's rule has two parts, and the second is conditional.

- **Tick.** The to-do is checked off in Basecamp.
- **QA, if needed.** Where the request type requires QA, the QA evidence is
  present.

Consequences for the bridge:

- A "request completed" notice is sent when the tick is observed **and** QA
  evidence is satisfied for types that need it.
- A tick without required QA evidence is not announced as complete. It is
  projected as "in QA" with the QA approver as next actor.
- An un-tick withdraws the completed state. A later tick is a new completion
  and notifies again.

What counts as QA evidence differs by template today: a step on form requests,
a yes/no field and two checklists on email requests. Which request types
require QA, and what exactly proves it, must come from the template owners and
is part of the same decision ticket. Until then QA evidence is "unknown" for
any type without an explicit rule, and the bridge says only what it can
support.

## Four signals that must stay separate

| Signal | Meaning | Not to be confused with |
|---|---|---|
| Accepted for work | Tech has agreed to do it | Completion |
| QA approved | The content or build passed its check | Authorization to send or publish |
| Authorized to send or publish | A named person has approved the production action | QA approval |
| Completed | The tick, plus QA where it applies | An instruction to do anything further |

A completion tick is a statement that work is finished. This system never
treats it as a trigger to perform a new action.

## What must be verified first

- How consistently steps are used as QA evidence on real requests.
- Whether list moves are visible as events.
- Whether the requester is always the to-do's creator. With Ask Rock they will
  be, because it files as the requester. For requests filed on someone's
  behalf by hand, the creator and the requester differ, and the template's
  "requester" field is the only clue.
