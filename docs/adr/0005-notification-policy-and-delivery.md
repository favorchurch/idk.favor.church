# ADR 0005: Five private notices, minimal content, verified recipients

Status: Accepted in part

Ratified by: [Decision: notification policy and the pilot cohort](https://github.com/favorchurch/idk.favor.church/issues/14)

## Context

The founder: Google Chat is the official channel but not the request pipeline.
A bot should message a person "privately, clearly labeled a bot" when their
request is finished or submitted, the way an incident system does. "Google chat
integration is worth pursuing heavily", including "notifications when you are
tagged in basecamp". The stated set: direct mentions, assignments, Awaiting
Reply, receipt and completion.

Verified from Google's documentation on 2026-12-01:

- A Chat app authenticates with a service account and the `chat.bot` scope and
  can post only where it is a member.
- An existing app-to-person direct message can be found; creating one needs the
  user's own authentication.
- A message can carry a client-assigned ID, which makes resending harmless.
- Chat apps need a Business or Enterprise Workspace account.

The only Google Chat integration at Favor today is an incoming webhook to a
tech alerts space, which cannot send a private message.

## Decision

1. **Five kinds and no others:** request received, mentioned, assigned,
   awaiting reply, request completed. Ordinary comments and edits are not
   forwarded.
2. **One private message, from the app, to one person.** Never a space, and
   never a space webhook standing in for a private message.
3. **Minimal content:** what happened, the request title, and a link. No
   request body and no comment text. The reader opens Basecamp, which checks
   their access.
4. **Recipients are verified, not inferred.** A mention is a structured
   mention. An assignee is an assignee ID. A person is mapped to a Chat user
   through a stored, verified mapping. A display name is never used.
5. **If a person cannot be reached, skip and record why.** No fallback to a
   space, no email. Basecamp's own notifications still exist.
6. **People control it.** Each kind can be turned off, and there is one switch
   that pauses the whole bridge.
7. **The policy is versioned data,** so a campus-specific rule can be added
   without a code change.

## Considered options

- **Mirror all Basecamp activity into Chat.** Rejected. The founder asked for
  notification, not a mirror, and noise would get the bot muted.
- **Post into a team space.** Rejected. It is not private and it tells people
  about requests they may not be able to see.
- **Include the comment or request text.** Rejected for the first pilot. It
  duplicates confidential content into a second system with different access.
- **Send through each person's own Google authorization.** Rejected. Messages
  would appear to come from the person.

## Consequences

- Whether the app can reach every staff member, or only those who have opened
  a conversation with it, is unverified and decides the onboarding design.
- A Google Cloud project, a Chat app configuration and Workspace administrator
  approval are needed. They are greenfield.
- Other campuses may be on other Workspace domains, where a private message
  from Favor's app may not be possible.
- Opt-in versus on-by-default is a policy choice for the founder.

## Evidence

Google Chat API documentation (app authentication, `spaces.findDirectMessage`,
`spaces.setup`, sending messages); `favorchurch/rock-lifecycle`
`tech_alerts.py`. See the [evidence matrix (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/evidence-matrix.md).

## Resolution so far (2026-12-01)

**Accepted** (founder decision, recorded in [founder actions (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/founder-actions.md)): notifications are
**opt-in**. Nobody receives a private notice from this system until they have
turned it on themselves. The founder is also the data protection owner for
this decision.

**Still proposed**, and still on the ticket: who is in the pilot cohort, the
exact wording of the five messages
([Prototype: the five notification messages](https://github.com/favorchurch/idk.favor.church/issues/18)),
and whether Google Chat can reach a person who has never messaged the app.
