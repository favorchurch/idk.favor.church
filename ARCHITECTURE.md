# Architecture

Request Intelligence makes Favor's existing request SOP easier to reach. It
does not replace the SOP or any system the SOP runs on.

Read [founder intent](docs/context/founder-intent.md) first. It governs. This
document describes the shape that intent implies. Anything marked *proposed*
is a recommendation waiting for its decision ticket, not a settled fact.

## idk product boundary

idk contains **Ask** (request-first, preserving Request Intelligence),
**Knowledge** (permissioned shared articles and a private library), and
**Bananabot** (autonomous stewardship using a separate service identity
and runtime). B3 presents authorized activity and has no operational powers.
See [ADR 0018](docs/adr/0018-idk-autonomy-personal-data-and-intake.md) and
[engineering boundaries](docs/architecture/idk-foundations.md). The rest of
this document describes the preserved Request Intelligence bounded context,
not the permissions or operating scope of Bananabot.

## What this system is, and is not

**It is** an intelligence and integration layer with three jobs, in the
founder's priority order:

1. **Notification bridge.** Tell a staff member privately in Google Chat when
   something in Basecamp needs them or concerns their request.
2. **Ask Rock.** A chat page in Rock that turns what a staff member wants into
   a complete request in the current authoritative template, and submits it to
   Basecamp as them once they confirm it.
3. **Authorized fulfillment.** Help staff who are already allowed to send email
   or build forms to prepare that work, inside existing QA and approvals.

**It is not** a task board, a ticketing system, a second request record, a
chat mirror, an engineering backlog, or an autonomous operator. A staff member
can ignore it completely and file a request by hand in Basecamp, exactly as
today.

## Who owns what

| System | Owns | Request Intelligence may | Request Intelligence never |
|---|---|---|---|
| **Basecamp** | The request record, discussion, mentions, assignment, the completion tick, QA steps | Read; create a request as the requester through their own grant | Keep its own copy of the request as truth; restructure lists; tick or approve anything |
| **Google Chat** | Staff conversation | Send private, clearly labelled app messages to one person | Read conversations; post to spaces; act as a person |
| **Rock RMS** | Operational data, forms, email, workflows, staff permissions | Verify who a staff member is and what they may do; later, perform allowed operations as them, preview first | Hold a privileged shortcut around a person's own permissions; write to production without separate authorization |
| **GitHub and Rock Steward** | Engineering issues, source, pull requests, review evidence, governance | Link approved engineering work | Become a second engineering pipeline |
| **Auth0 (rock-auth0)** | Staff sign-in and the link from a sign-in to a Rock person | Rely on its claims | Run its own login or identity store |
| **rock-pages** | Rock pages, blocks, Lava, page placement and access inheritance | Supply the content of one thin page shell | Author page access rules |
| **Claude** | Reasoning and drafting on request | Send minimized, redacted content from an authorized deployed environment | Give it credentials, authority, or raw sensitive records |
| **Request Intelligence** | Drafts in progress, the template registry, policy, identity mappings, delivery receipts, audit | | Own any operational data |

Details and the reasoning: [domain boundaries](docs/architecture/domain-boundaries.md),
[ADR 0001](docs/adr/0001-bounded-context-and-source-of-truth.md).

## System context

```mermaid
flowchart TB
    staff["Favor staff member"]
    auth0["Auth0<br/>staff sign-in"]
    page["Ask Rock page in Rock<br/>thin shell, staff-only"]

    subgraph ri["Request Intelligence (this repository)"]
        bridge["Notification bridge"]
        compiler["Request compiler<br/>and template registry"]
        fulfil["Fulfillment proposals"]
        policy["Identity, policy and audit"]
        gateway["Model gateway"]
    end

    chat["Google Chat<br/>private message to one person"]
    basecamp["Basecamp<br/>request record and collaboration"]
    claude["Claude API<br/>deployed environments only"]
    rockapi["Rock RMS<br/>people, permissions, email, forms"]
    github["GitHub and Rock Steward<br/>engineering and governance"]

    staff --> page
    staff -. "signs in" .-> auth0
    auth0 -. "Rock person claim" .-> policy
    page --> compiler
    page --> fulfil
    bridge --> chat
    bridge <--> basecamp
    compiler -- "files as the requester" --> basecamp
    compiler --> gateway
    fulfil --> gateway
    gateway --> claude
    fulfil -- "as the staff member" --> rockapi
    policy --> rockapi
    fulfil -.-> github
```

Solid arrows are calls this system makes. Dotted arrows are sign-in and links.
The bridge treats a Basecamp event as a hint and reads the record again before
it tells anyone anything. Identity and policy checks staff standing in Rock.
Fulfillment links approved engineering work to GitHub and never runs it.

## Inside Request Intelligence

| Context | Owns | Status |
|---|---|---|
| **Template registry** | Versioned schema, guidance and routing for each request template, each tied to the Basecamp source it was built from | Designed. [Details](docs/architecture/template-registry.md) |
| **Request compiler** | The draft in progress, clarifying questions, the review step, the submit decision | Draft contract and submit rule implemented and tested |
| **Notification bridge** | Event intake, fresh reads, recipient resolution, policy, delivery, receipts, reconciliation | Event and receipt contracts, dedupe and mention parsing implemented and tested |
| **Lifecycle projection** | A read-only mapping from Basecamp state to "who owns the next action" | Designed. [Details](docs/architecture/lifecycle-mapping.md) |
| **Fulfillment** | Proposals for a specific allowed operation, with preview evidence and approval | Designed. [ADR 0009](docs/adr/0009-execution-proposals-and-preview-first.md) |
| **Model gateway** | The only path to a model, and the rule about where it may be called from | Gate implemented and tested. No live provider exists in this repository |
| **Identity, policy and audit** | Who the staff member is, what they connected, what they may do, what was done | Designed. [Details](docs/architecture/identity-and-authorization.md) |
| **Provider ports** | The interfaces the core depends on, so Basecamp is an adapter and not an assumption | Request provider port implemented with an in-memory reference |

### Two ways in

Staff reach the request compiler through either of two doors, and both obey
the same rules:

- **Ask Rock**, the chat page in Rock, where Favor's own model does the
  thinking through the model gateway.
- **Their own agent**, connected through rock-mcp, where their own assistant
  does the thinking and Favor's model is not involved.

The second was added by the founder on 2026-12-01. See
[ADR 0014](docs/adr/0014-own-agent-path-through-rock-mcp.md).

## Rules that hold everywhere

Each is enforced by a test or a build check where one exists today, and each
has a decision record.

1. **Basecamp stays the record.** No request exists only here. Drafts are
   temporary and disappear after submission or abandonment.
   ([ADR 0001](docs/adr/0001-bounded-context-and-source-of-truth.md))
2. **Nothing is submitted without the requester's own confirmation of the exact
   content.** A change after confirmation voids it. Enforced by
   `evaluateSubmission` in `src/domain/request-draft.ts`.
   ([ADR 0006](docs/adr/0006-template-registry-and-compiler.md))
3. **The model proposes; code decides.** Model output never grants a
   permission, names a recipient, asserts an approval or triggers an action by
   itself. ([ADR 0008](docs/adr/0008-model-gateway-and-credit-boundary.md))
4. **Retrieved content is data, never instruction.** Request text, comments
   and attachments are untrusted. ([Threat model](docs/architecture/threat-model.md))
5. **Recipients come from structure and verified identity.** A mention is a
   structured mention. A name that looks like one is not. Enforced by
   `extractStructuredMentions`.
   ([ADR 0005](docs/adr/0005-notification-policy-and-delivery.md))
6. **An inbound event is a hint.** Basecamp webhooks are unsigned, so every
   fact comes from a fresh read of the record.
   ([ADR 0004](docs/adr/0004-event-ingestion.md))
7. **Identifiers are opaque strings.** They are never routed through a number.
   Enforced by `parseJsonPreservingLargeIntegers`.
8. **Application model calls happen only from an authorized deployed
   environment.** Never from a laptop, an agent session or CI. Enforced by
   `decideModelAccess`.
   ([ADR 0008](docs/adr/0008-model-gateway-and-credit-boundary.md))
9. **Preview first, and production is a separate decision.** No production
   write, release or bulk send is authorized by anything in this repository.
   ([ADR 0009](docs/adr/0009-execution-proposals-and-preview-first.md))
10. **The core does not know which request system it is talking to.** Enforced
    by `pnpm run check:boundaries`.
    ([ADR 0010](docs/adr/0010-provider-ports.md))

## What exists today

A governed repository, these documents, and a small tested core that encodes
the rules above. There is no deployed service, no page in Rock, no Basecamp
integration, no Google Chat app and no model credential. Nothing in this
repository can reach an external system.

What has to be decided and provisioned before any of that exists is tracked in
the [issue map (private)](https://github.com/favorchurch/b3-private/blob/main/idk/planning/issue-map.md) and
[founder actions (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/founder-actions.md).

## Where to read next

| Topic | Document |
|---|---|
| Vocabulary | [CONTEXT.md](CONTEXT.md) |
| Ownership and boundaries | [docs/architecture/domain-boundaries.md](docs/architecture/domain-boundaries.md) |
| Current and target flows | [docs/architecture/flows.md](docs/architecture/flows.md) |
| Sign-in, grants and permissions | [docs/architecture/identity-and-authorization.md](docs/architecture/identity-and-authorization.md) |
| Events, idempotency, reconciliation | [docs/architecture/event-ingestion.md](docs/architecture/event-ingestion.md) |
| Templates | [docs/architecture/template-registry.md](docs/architecture/template-registry.md) |
| Lifecycle and QA | [docs/architecture/lifecycle-mapping.md](docs/architecture/lifecycle-mapping.md) |
| Models | [docs/architecture/model-gateway.md](docs/architecture/model-gateway.md) |
| Data handling | [docs/architecture/data-classification-and-retention.md](docs/architecture/data-classification-and-retention.md) |
| Hosting and environments | [docs/architecture/deployment-topology.md](docs/architecture/deployment-topology.md) |
| Threats | [docs/architecture/threat-model.md](docs/architecture/threat-model.md) |
| Evaluation | [docs/architecture/evaluation-strategy.md](docs/architecture/evaluation-strategy.md) |
| Decisions | [docs/adr/README.md](docs/adr/README.md) |
| What was verified | [idk/preflight/evidence-matrix.md (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/evidence-matrix.md) |
