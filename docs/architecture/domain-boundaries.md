# Domain boundaries

The founder set the rule: preserve Basecamp, Google Chat, Rock RMS and GitHub
domain ownership, and do not build a competing task-management system. This
document says what that means system by system, and what would count as
crossing the line. These are the Request Intelligence boundaries. The
standalone idk library owns its articles and private idk history; it does not
copy source systems wholesale. See [idk engineering boundaries](idk-foundations.md).

## The test for any proposed feature

Before building something, ask:

1. **Does a staff member lose anything if this system is switched off?** They
   should lose convenience only. Every request must still exist in Basecamp,
   every conversation in its original place, every form and email in Rock.
2. **Would two systems now disagree about a fact?** If this system would hold
   its own version of who is assigned, whether something is done, or what was
   said, it has taken ownership it must not have.
3. **Is a person's own permission still the limit?** If the feature works by
   using a more powerful credential than the staff member has, it is a
   privilege escalation, however helpful.

A feature that fails any of these belongs to another system or should not be
built.

## Basecamp

**Owns.** The request to-do, its description, comments, attachments, mentions,
assignees, subscribers, steps, list placement, the completion tick, and the
templates themselves.

**This system reads** a request when an event points at it or when a staff
member asks about their own request, using an identity that can see it.

**This system writes** exactly one kind of thing in the first two milestones: a
new request to-do, created as the requester through the requester's own grant,
after their confirmation. It carries the same content they would have typed.

**Out of bounds.** Moving requests between lists. Ticking, unticking, assigning
or reassigning. Editing or deleting someone's request or comment. Posting
comments in a person's name that they did not write. Creating, renaming or
reordering lists. Changing a template. Reading projects other than the request
pipeline. Any of these needs a new decision record, and several would also need
the Basecamp owners' agreement.

**Why.** Creatives and other teams rely on Basecamp as it is, and the SOP's
value comes from everyone reading the same record.

## Google Chat

**Owns.** Staff conversation.

**This system sends** a private message from a clearly identified app to one
staff member, about one thing that concerns them.

**Out of bounds.** Reading any conversation. Joining or posting in spaces as a
substitute for a private message. Monitoring chat for things that "look like
requests". Sending as a person. Intake from chat is allowed only when a staff
member explicitly hands a specific thread or note to Ask Rock.

**Why.** The founder asked for notifications where staff already are, not for
surveillance of where they talk.

## Rock RMS

**Owns.** People, groups, campuses, forms, communications, workflows, and the
permissions that say which staff member may do what.

**This system reads** the signed-in staff member's identity and staff
standing, so it can decide what to offer them.

**This system may later perform** a specific allowed operation as that staff
member, in Rock Preview first, behind an execution proposal and the required
approval.

**Out of bounds.** Using an administrator key to do what the staff member
could not do themselves. Any production write without separate explicit
authorization. Bulk sends. Reading member or congregant records to put them in
front of a model. Authoring page access rules.

**Why.** Rock's permissions already encode who Favor trusts with what. The
three Marketing staff who can send email were enabled deliberately; this system
extends reach inside that enablement, never around it.

## GitHub and Rock Steward

**Own.** Engineering issues, source, pull requests, review, and cross-repository
governance.

**This system links** a request that Tech has accepted as engineering work to
the GitHub issue that tracks it, and reports completion evidence back.

**Out of bounds.** A second backlog. Triage rules that differ from the
inherited rock-steward conventions. Opening engineering issues automatically
from unreviewed request text.

## Auth0 and rock-pages

**Auth0** owns staff sign-in and the mapping from a sign-in to a Rock person.
This system relies on that mapping and does not create a login of its own.

**rock-pages** owns Rock pages, blocks, Lava and where a page sits in the page
tree, which is what determines who can open it. This system supplies the
content of one thin page shell and never authors access rows. Which repository
holds that shell's source is an open decision.

## What Request Intelligence owns

Only derived and temporary state:

| State | Lifetime | Truth lives in |
|---|---|---|
| Draft in progress | Until submitted or abandoned | Basecamp, once submitted |
| Template registry version | Until the next version | The Basecamp GUIDE to-do |
| Identity mapping (Rock person to Basecamp person to Chat user) | While the staff member is connected | Rock, Basecamp, Google Workspace |
| Grant | Until the staff member disconnects | The staff member |
| Notification preference | Until changed | The staff member |
| Delivery receipt | Retention window | This system (it is the only record that a notice was sent) |
| Lifecycle projection | Recomputed from Basecamp | Basecamp |
| Audit of this system's own actions | Retention window | This system |

Delivery receipts and the audit of this system's own actions are the only
things for which this system is the source of truth, because they describe what
it did.

## Compatibility with a future platform

The owner's wider vision is a surface where staff pick the app they need, and
possibly a ticketing system for requests later. Basecamp remains. Three choices
keep this system compatible without building any of it now:

- The core depends on a **request provider port**, not on Basecamp.
  ([ADR 0010](../adr/0010-provider-ports.md))
- Lifecycle meaning is held in a **projection** that an adapter fills in, so a
  system with native statuses can supply them directly.
- Ask Rock is a **page reached through Rock**, so a future directory can link
  to it or embed it without change.

No migration, no second provider and no app directory is in scope.
