# idk engineering boundaries

Ask, Knowledge and Bananabot share application policy, not credentials or
unrestricted data access. ADR [0018](../adr/0018-idk-autonomy-personal-data-and-intake.md)
records what is accepted. No routes or provider connections are composed by
this branch. [Deployment facts](../../AGENTS.md) and the Request Intelligence
[domain boundaries](domain-boundaries.md) otherwise stand.

## Identity and permissions

| Boundary | Contract and production gate |
|---|---|
| Rock Auth0 | `PersonSessions` resolves a first-party session to a verified, environment-bound Rock person. Validate issuer, audience, signature, expiry, nonce/code+PKCE and browser-bound state; require active account and correct `rock_source`. Do not grant off email, group claims cached at login or the alternate Person IDs list. Prefer PR #43's first-party session foundation over another OAuth flow. |
| Rock Security | `AccessAuthority` decides the current action and exact target, not a free-form client audience or role. Require approved membership/mapping for broad signed-in, internal, and scoped audiences, including the campus dimension. Missing, revoked, stale or unavailable grants deny. Decide person mapping and deletion separately. Verify with preview users before enabling access. |
| Personal | Only the verified owner can read or mutate personal data, with owner predicates on lookup, search and joins. Ask, personal read and gap sharing are separate checks. Being an editor, operator or worker adds no access to a person's conversations, files, reading history or preferences. |
| Editorial | Read, draft, publish, recover and endorse are distinct, resource-scoped grants. Deny access before loading a revision; missing and unauthorized must be indistinguishable externally. Draft access and intentional restricted-to-broader reclassification are separate workflows, not reader capabilities. |
| Service | Worker identity has its own issuer/audience, stable subject, environment and action grants. The email labels the operational account only; it is not an auth claim by itself. Read-source, research-gap, signal-activity and operate authorize different targets. Never accept a user token here or share service credentials with the interactive route. |

Source: [Rock Auth0 token contract](https://github.com/favorchurch/rock-auth0/blob/main/TOKEN_PASSING.md),
[Rock Security applied state](https://github.com/favorchurch/rock-security/blob/main/CURRENT-STATE.md)
and [policy](https://github.com/favorchurch/rock-security/blob/main/SECURITY-POLICY.md)
(read local checkout `c732564f`). Rock's RestAction admission is not entity
permission; campus boundaries are specific to the resource, not inherited
from a sibling screen or Rock Universal Search. No idk grants or live
identities were checked/created. Routes and embeds belong in rock-pages;
Auth0 callbacks/claims in rock-auth0; grants in rock-security. This repo
owns idk business policy. [Rock MCP](https://github.com/favorchurch/rock-mcp/blob/main/ARCHITECTURE.md)
resolves OAuth→Rock person and enforces endpoint scopes, native user
permissions and write controls. Use a permitted read-only connector where
appropriate; it is not an idk grant service or a substitute for delegated
confirmation. Stdio's admin-like development path is not an approved worker
connector.

For initial integration use same-origin first-party cookies and CSRF/origin
checks. Do not assume sessions work in third-party iframes or use a token in
a URL; defer embed sign-in and explicit CSP frame ancestors to integration.
Recheck at output and irreversible write boundaries; couple local grant
version, classification generation and write transaction when possible.
Document and test the residual cross-system revocation race and chosen
revocation SLO before enabling writes. No shared response cache for
permissioned content. Use no-store on personal, article, search and activity
responses until an authorization-safe design is verified.

## Domain records and SQL

Versioned [proposed migrations](../../db/) are plain Postgres. No client
direct-table access, RLS policies, runtime roles, background workers or
production apply. Create reviewed least-privilege non-bypass roles/policies
before any adapter: no owner/superuser/service-role connection handling a
browser request. Separate migration, app, editorial publisher, validator,
queue, attachment cleanup and incident operations authority. Deny mutation
of revisions and audit tables to operational roles.

- Articles have stable IDs, friendly slugs, category, section, topics,
  central/campus scope, audience and status. Keep slugs unique with a reserved
  names policy; aliases and redirects must resolve against current permission.
  Superseded or deprecated content does not appear in default search. Never
  return a replacement link without checking it independently.
- Revisions contain stable block IDs, a vocabulary version and structured
  data, not rendered HTML or executable components. Immutable edits add a
  revision; content validation should sanitize links, reject dangerous or
  unsupported blocks, and derive index text from approved renderable content.
  Stable anchors drive bookmarks and resume. Choose supported block kinds and
  versions after Design 3; keep provenance, validation and endorsements
  revision-scoped. Display evidence details only through source disclosure
  policy; never directly serialize internal revision objects or author IDs.
- Publish/recover compares the current article generation, exact immutable
  revision and current validation, then atomically changes the pointer and
  appends the audit/outbox. Recovery selects a known formerly published
  revision or validates a fresh revision; never edits history. Scope changes
  must invalidate queued work and gated activity; no scope editing in this
  scaffold.
- Conversation and message ownership lives in composite keys; SQL, not
  Redis, is the durable text record. Reading history is a user feature, not
  telemetry. Library state is IDs only and must resolve through current
  article and draft permissions before titles, counts or resume links.
  No recommendation collector. Preferences for Rock usage start false.
- Saved assistant replies inherit the provenance of every exact knowledge
  revision they used, including from earlier turns supplied to the model.
  Record dependencies at generation/commit, not from client claims or from
  the visible citation list. Suppress the whole reply when any dependency
  cannot be read now, is no longer current, or is missing; unclassified
  legacy replies fail closed. Apply this to history display, export, model
  replay and search. The initial conversation search only matches owner-set
  titles or fixed labels; no grounded text may feed title, snippets, search
  rank or counts. Full message search is deferred until the same provenance
  predicate runs before matching/ranking.

## Search and retrieval

Use Postgres FTS first with a GIN `tsvector` index. At pilot size build an
allowlist of **current published (article, revision) keys**, then join that
allowlist in an authorized subrelation before `ts_rank`, counts/facets,
`ts_headline` or text/result projection. Use parameterized `websearch_to_tsquery`
and a materialized eligible/matching subquery or equivalent verified plan;
pass no restricted corpus statistics to client or model. Initial service uses
an exact-key allowlist (test double); batch policy resolution or a scoped
transactional entitlement join before large catalogs. Recheck final results
for revocation or pointer changes, without exposing suppressed counts. Ask
retrieval requires Ask and the same read grant, including for citations.
Restrict excerpts to the requested task, mark retrieved text as data, and
authorize again at the provider boundary. No vector store. Evaluate semantic
search only after permissioned FTS misses are measured with synthetic or
explicitly approved queries; use the same authorization before ranking.

## Attachments and retention

Proposed preview limit: 10 MiB per file plus future per-user/upload-window
quotas, deny unrecognized types. Reserve only in the person's authorized
conversation. Use server-minted immutable object keys and private quarantine;
verify actual byte limits, file signatures and declared type, scan in an
isolated no-egress sandbox with bounded CPU/memory/time, and bind the result
to the exact immutable object. Fail closed on unknown or scanner failure.
Image previews should drop metadata; use safe download filenames,
Content-Disposition and no sniffing. Avoid signed read URLs initially;
authorize each access and buffer/bound the response or close a stream at
expiry. No CDN public cache. Upload transport and scanner are not implemented.

The cutoff is 720 hours from reservation, including when processing failed
or was delayed. This leaves a metadata tombstone, not a fresh URL, in a
conversation. Follow a tracked manifest for originals, thumbnails, extracts,
quarantine, object versions, multipart parts, temp files and other replicas.
No durable file bytes in Postgres, queues, embeddings, log or backup.
Keep extracted text separate from retained messages and out of gap
previews. No long-lived attachment-derived summaries or OCR embedded in
conversation/model state without an explicit enforceable retention design;
leave model access to files disabled pending that design. Before purge,
freeze writes and revoke upload leases; verify absence after deletion and
retry on uncertainty. Periodically reconcile bucket inventory against DB
manifests; alert on stuck cleanup and unknown copies. Restore files only if
not expired and only within the same deadline; replay tombstones and sweep
before reopening after database restore. Never rehydrate expired bytes from
version storage or backups. Validate the provider's backup/deletion
guarantees before real uploads.

## Gap intake

Use a short-lived private preview of the exact, screened text. The person
chooses their own summary or their own message IDs, sees any redactions, then opts in
and confirms the preview digest. An atomic consume writes a submission
with owner+digest deduplication (no cross-person membership oracle) and
returns an opaque receipt. No file, reading history, blanket transcript access
or auto-share on unanswered turns. Assistant turns are excluded from
this scaffold's intake; don't enable their selection until exact source
provenance survives and is re-authorized at preview, confirmation and
research access. Reject uncertain screening; use approved
PII/secret policy vetted against safe fixtures before enabling it. Status,
classification and article/work-item links are separate, scoped readbacks.
Research gets the approved excerpt, not access to the conversation. Write
only authorized minimal outcome metadata; do not expose restricted results
through receipt polling. Confirmed and expired previews must drop text.
Define limited consent evidence, withdrawal and submission retention before
real intake. No deliveries are active: notice to Marco and worker-owned
work item are disabled adapters; user-confirmed filing is PR #43's separate
path (see [handover (private)](https://github.com/favorchurch/b3-private/blob/main/idk/handovers/2026-12-10-idk-engineering-foundations.md)).
