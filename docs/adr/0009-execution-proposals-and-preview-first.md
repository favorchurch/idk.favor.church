# ADR 0009: Operations run as the staff member, behind a proposal, preview first

Status: Proposed

The limits are **accepted** (founder instruction): no production release, no
production data mutation and no actual mass email is authorized. The mechanism
is **proposed** and nothing is built on it.

Ratified by: [Research: acting in Rock as the staff member, and a least-privilege service key](https://github.com/favorchurch/idk.favor.church/issues/4)

## Context

The founder: three Marketing staff are already enabled to send email from Rock,
and "AI-assisted email tools is a bigger opportunity" than more enablement.
Complex forms, FamCard QR integrations, workflows, apps and sensitive
operations still need Tech.

Verified: Favor's Rock work is governed by the `rock-favor` rules (announce the
environment, idempotent writes by stable key, gate production, disable rather
than delete) and by the `rock-communication` approval gate for anything sent
to real people. `rock-mcp` defaults every mutating tool to a dry run and
requires an explicit commit and a reason.

## Decision

1. **Help is offered only for what the staff member may already do in Rock.**
   Otherwise the assistant prepares a request for Tech.
2. **Operations run as the staff member,** so Rock's own permissions decide.
   The service holds no credential that could do it for them.
3. **Every operation is an execution proposal:** the exact operation, its
   scope, a preview, the approver, an expiry, and the version of the target it
   was prepared against.
4. **Dry run is the default.** Performing an operation needs an explicit
   commit and a reason, after the named approval.
5. **Preview first.** Work is created in Rock Preview. Test sends go only to
   approved test recipients.
6. **Revalidate at execution:** permission, target, scope and freshness. Any
   mismatch stops it.
7. **Writes are idempotent by a stable key and reversible,** with a cleanup
   plan recorded before the first write.
8. **Production send or publish is outside this system for now.** It stays a
   separate, human authorization.
9. **Approval, QA, authorization to send and completion are four signals.**

## Considered options

- **A privileged service key that acts for staff.** Rejected. It turns the
  assistant into a way around Rock's permissions.
- **Let the model call Rock tools directly.** Rejected. Injected text in a
  request would then be one step from a write.
- **Draft only, never execute.** A legitimate smaller scope and the right first
  step: AI-assisted drafting and QA checks with no Rock write at all.

## Consequences

- Whether Rock accepts a forwarded sign-in token for communication and form
  operations is unproven. Until it is, the fulfillment milestone is drafting
  and checking only.
- Rock Preview mirrors production data, so even preview work touches real
  records and needs care.
- The approval chain for content (department head QA) has to be modelled from
  the templates, not invented.

## Evidence

The `rock-favor` and `rock-communication` skills; `favorchurch/rock-mcp`
`README.md`; a read-only probe of Rock Preview. See the
[evidence matrix (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/evidence-matrix.md).
