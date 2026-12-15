# ADR 0006: Templates stay in Basecamp; a versioned registry and an explicit confirmation

Status: Accepted in part

**Accepted** (founder intent): the templates stay; the assistant translates
intent into the complete template; nothing is filed without the requester's
confirmation. **Proposed**: the registry's shape, its change process and which
template comes first.

Ratified by: [Decision: template registry ownership, review of changes and the first template](https://github.com/favorchurch/idk.favor.church/issues/19)

## Context

The founder: "I do not want to remove the template, instead have a way for
staff to write up using AI the template for them in a back and forth way", and
"simply translate intention to a fully formalized form request which can
directly be put into basecamp". The templates are exhaustive on purpose.

Verified on 2026-12-01: seven templates live as to-dos in Basecamp. Two were
edited that same day. Each names a different list, title format, set of people
to tag, lead time and set of external artifacts.

## Decision

1. **The Basecamp to-do is the template.** The registry is a derived, versioned
   reading of it and is never a second place to edit one.
2. **A registry version records the source it was built from** (the to-do, its
   update time, a content fingerprint). A draft records the version it began
   with.
3. **Drift stops submission.** If the source changed since the version was
   built, Ask Rock will not file against it and says so. Filing by hand still
   works.
4. **The model fills a typed draft; code does the rest.** The list, the title
   format, the people to tag and the final markup come from the registry and
   are resolved by code. Routing names roles, never people.
5. **Every field records where its value came from.** A personal attestation
   must be stated by the requester.
6. **Submission needs the requester's confirmation of the exact content.** The
   confirmation is bound to a fingerprint; any change voids it.
7. **Submission is idempotent.** The same confirmed draft sent twice creates
   one request.
8. **External artifacts are required, not skipped.** Where a template needs a
   Google Doc or uploaded assets, the draft is incomplete without them.

Points 5 to 7 are implemented and tested in `src/domain/request-draft.ts`.

## Considered options

- **Let the model write the request text directly.** Rejected. It cannot be
  validated, it invites invented content, and it puts routing in the model's
  hands.
- **Keep the templates in this repository as the source.** Rejected. Their
  owners edit them in Basecamp, and this would split the truth.
- **Carry on when a template has changed.** Rejected. Filing against a
  superseded template produces exactly the incomplete request the templates
  prevent.
- **Simplify the templates.** Out of scope and against founder intent.

## Consequences

- Someone has to review a template change and publish a new registry version.
  Who, and how quickly, is the open part.
- A template edit temporarily closes the Ask Rock path for that template.
- The role-to-person mapping needs an owner.
- Creating the Google Doc for the requester would need access to their Drive
  and is deferred.

## Evidence

Live read of the GUIDE list; see the
[SOP audit (private)](https://github.com/favorchurch/b3-private/blob/main/idk/context/basecamp-sop-audit.md) and
[template registry](../architecture/template-registry.md).
