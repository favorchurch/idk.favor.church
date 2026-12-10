# ADR 0016: The Ask Rock page presents; one wire contract carries what the service decided

Status: Proposed

Ratified by: [Prototype: the Ask Rock conversation and draft review](https://github.com/favorchurch/request-intelligence/issues/20)

## Context

The Ask Rock page was redesigned in `favorchurch/rock-pages` (pull request
1233) from a static shell into a conversation with a request that takes shape
beside it: draft, questions, review, confirmation, filing, receipt. That page
needs to be told things. Until now nothing said what, or in what shape.

Read on 2026-12-01: this service answers `/health` and nothing else. There is
no conversation route, no template registry, no Basecamp integration, no
Auth0 application for Ask Rock and no model credential in preview. The page
therefore has nothing to talk to today, and says "not connected".

A page like this invites two mistakes. One is to put rules in the browser,
where a second copy drifts and where nothing can be trusted. The other is to
let the page show something the service never said: a reply that was not
generated, a step that did not run, a request "filed" that Basecamp never
confirmed.

## Decision

1. **The page presents and the service decides.** Which template fits, what
   to ask, whether a field is complete, where a request goes, who is signed
   in, whether Basecamp is linked and whether a request may be filed are all
   decided here and sent to the page as data. The page holds no template, no
   list name, no person and no rule.
2. **One contract, versioned.** `src/service/ask-rock/contract.ts` holds it as
   schemas: readiness, the events of a turn, the request artifact, a direct
   edit, a submission. `contractVersion` is 1. A page that receives another
   version shows "not connected" and asks for a reload.
3. **The artifact is a view of the draft, derived by code.**
   `presentDraft` builds it from a `RequestDraft` and takes its state from
   `evaluateSubmission`, so the page cannot be shown "ready" for a draft the
   submit rule would refuse. Its `contentFingerprint` is
   `draftContentFingerprint`, the same value a confirmation is bound to.
4. **A submission is the confirmation.** The page sends one thing: the
   fingerprint of the content the person just confirmed. The service records
   the confirmation for the signed-in person at that moment and runs
   `evaluateSubmission`. A fingerprint that is not the draft's current one is
   `confirmation-stale` and nothing is filed. The page never sends who is
   confirming.
5. **"Submitted" means the request system confirmed the record.** An artifact
   in that state carries a receipt with `verified: true`, the record's
   address and the time. The schema refuses the state without it, and the
   page shows such an artifact as "action required" instead.
6. **An unclear outcome is its own state on the page, and reading is the
   only way out of it.** If a submission gets no usable answer, the request
   may or may not exist. The page offers `GET /drafts/{id}` and nothing else
   until that answers. Filing is idempotent on the service (the key already
   derived in `evaluateSubmission`), because a browser may resend a request
   whose connection was reset. That was observed while testing the page.
7. **Steps are this service's own, never a model's reasoning.** An `activity`
   event names something code did ("Read the request templates"). There is no
   event for model reasoning and the page has nowhere to show one.
8. **The own-agent prompt has one text.**
   `src/service/ask-rock/own-agent-prompt.ts`. It names the approved Rock MCP
   endpoint and `rock_usage`, the one tool every caller has, and no request
   tool, because rock-mcp has none yet. The page carries the same text; a
   fingerprint recorded in both repositories fails a test on each side if one
   copy changes without the other.

The contract itself: [Ask Rock wire contract](../architecture/ask-rock-wire-contract.md).

## What this does not decide

- **How the page proves who is signed in.** The contract says requests carry
  credentials and that the service answers `401` or `403`. It does not say
  what the credential is. The page and the preview service are on different
  sites, so a browser may treat a session cookie as third-party and drop it.
  That belongs to
  [Task: Auth0 application and host mapping for Ask Rock in preview](https://github.com/favorchurch/request-intelligence/issues/21),
  and may need the service on a `favor.church` name.
- **The template registry.** `TemplateView` is the least a presenter needs
  from one. Its real shape is
  [Decision: template registry ownership, review of changes and the first template](https://github.com/favorchurch/request-intelligence/issues/19).
- **Conversation history.** `history.supported` is false and the page lists
  only the conversations of the open tab, held in memory.
- **Uploads and the Google Docs** that two templates need.
- **Which origins may call the service.** The page needs CORS for its Rock
  host with credentials allowed. No route sends those headers yet.

## Considered options

- **Load the interface from this service's origin into a thin shell,** as
  `deploy/rock/ask-rock-page/README.md` first sketched. It keeps the page and
  its contract in one repository. Not taken for now: the Tech lead's
  repository owns Rock pages, a script loaded from another origin is a larger
  thing to trust inside Rock than a reviewed inline one, and the page must
  render "not connected" even when this service is down.
- **Let the page hold the templates** so it can draw a draft without asking.
  Rejected. It is a second copy of the registry, and the first edit in
  Basecamp makes it wrong.
- **Poll for the draft instead of streaming it.** Simpler to serve. Rejected
  because the conversation streams anyway, and one ordered stream keeps reply
  text and draft changes in step.
- **Separate confirm and submit calls.** Closer to the two things a person
  does. Rejected: a recorded confirmation with no submission is a state
  nobody needs, and one call cannot be half done.

## Since proposed (2026-12-02)

- **Sign-in (5A):** the service moves to a `favor.church` host with its own
  Auth0 sign-in and a same-site cookie. Not built.
- **A `scope` event** for a turn that is not a request to Tech, approved by
  the founder with the scope guardrails.
- **Structural drift only (D6):** `sourceFingerprint` is
  `templateStructureFingerprint`, so a wording edit to a template does not stop
  a draft; an overhaul does.
- **Routes built** in `src/service/ask-rock/routes.ts`, with CORS for one
  origin. A deployment mounts them only when it can identify the caller.
- Renumbered from 0015 (H1), because the PIN decision record took 0015.

## Consequences

- The routes exist and are tested against synthetic templates and the mock
  model. No deployment serves them until sign-in exists.
- The page in rock-pages was built against this proposal and exercised only
  with synthetic fixtures of it. If the proposal changes, the page changes.
- `deploy/rock/ask-rock-page/` describes a mount point loaded from this
  origin. That is no longer what the page is; its README now says so.
- The first routes to build are readiness (no model, no Basecamp), then the
  draft read and edit, then turns, then submission.
