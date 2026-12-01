# ADR 0001: Basecamp stays the record; this system owns only derived and temporary state

Status: Accepted (founder intent, 2026-12-01)

## Context

Favor's request SOP runs on Basecamp and works. The friction is reaching it,
especially for new staff. The founder: "The objective is not to replace
Basecamp", and "Do not build a competing task-management system." Creatives
rely on Basecamp, and its tagging and collaboration are valued. The owner is
also considering a wider platform and possibly ticketing later, with Basecamp
remaining.

The pull in any assistant project is to start storing things: a copy of each
request, a status, a queue. Each copy is a second truth that will disagree
with the first.

## Decision

Request Intelligence holds no request. The Basecamp to-do is the request.

This system owns only:

- **Temporary state**: a draft until it is submitted or abandoned.
- **Derived state**: the template registry, the lifecycle projection, identity
  mappings. Each can be rebuilt from its source.
- **Records of its own actions**: delivery receipts and an audit of what it
  did. These are the only things it is the source of truth for.

Rock stays the operational system and the authority on what a staff member may
do. Google Chat stays the place staff talk. GitHub stays the engineering
pipeline. Each relationship is spelled out in
[domain boundaries](../architecture/domain-boundaries.md).

A feature is in bounds only if switching this system off loses convenience and
nothing else.

## Considered options

- **A request database with Basecamp as one channel.** Rejected. It is the
  competing system the founder ruled out, and it would make Basecamp's users
  second-class.
- **Mirror Basecamp into a local store for speed and search.** Rejected for
  now. It creates a second copy of confidential content to protect and keep
  in step, for a benefit nobody has asked for.
- **Write status back into Basecamp** (labels, list moves, structured
  comments). Rejected for now. Changing Basecamp's structure is not authorized,
  and other teams read those lists.

## Consequences

- Every read of a request goes to Basecamp. Latency and rate limits are
  accepted costs.
- "Awaiting Reply" has no field to live in. It is read from existing signals.
  See [ADR 0007](0007-lifecycle-projection-and-qa.md).
- If this system loses its entire store, no request is lost. Staff reconnect
  and carry on.
- A future request system is a new adapter, not a migration of this system's
  data. See [ADR 0010](0010-provider-ports.md).
