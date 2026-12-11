# idk Ask: conversations, turns, requests, filing and spend

The ask lane of [ADR 0019](../adr/0019-idk-application-runtime.md), behind the routes in
[idk-api.md](idk-api.md) "Ask and requests". It reuses PR 43's architecture (templates, the one
submit rule, field provenance, structural drift, fingerprints, prompts, spend rules) and moves its
state from Upstash to Postgres. PR 43's own Ask Rock routes are unchanged and keep the Upstash
store and ledger.

## What is built

| Part | Where | Notes |
|---|---|---|
| Routes | `src/service/idk/ask/routes.ts` (`createAskRoutes`) | 401 `signed_out` with nothing else; another person's anything is 404; unsafe methods same-origin only; JSON bodies capped |
| Conversations and messages | `conversations.ts` | Owner-only under the `app` role and row policies; title-only search; a person's message idempotent by `clientKey`; delete removes messages, drafts and files and says sent questions are not taken back |
| Turn engine | `turns.ts` | SSE `message`, `step`, `artifact`, `sources`, `delta`, `done`, `error`. Writes its reply by id. Stop is a status any instance can set; the turn notices at its next write and keeps what arrived. Retry reuses the reply id; a reply that had opened a draft writes its opening again, with no model call, and the draft and its edits stay |
| Requests | `requests.ts`, `drafts.ts` | Edit bumps the revision and voids the confirmation. Confirm binds revision and fingerprint and returns destination, acting-as and files. Submit: idempotency key, one live filing, expiry rechecked at the moment of filing, PR 43's `evaluateSubmission` |
| Filing | `src/ports/idk/filing.ts`, `src/adapters/basecamp/filing.ts` | To-do in the template's list, files uploaded first, a dedupe marker in the record, filed only on a read-back |
| Delegated connection | `connections.ts`, `src/adapters/basecamp/oauth.ts` | Launchpad code flow; single-use state bound to the person; PKCE sent; tokens in the `SecretStore`, references in `idk.delegated_grants` |
| Attachments | `src/service/idk/attachments/` | 10 MB, allowed types, bytes checked against the type, scanner port; 30 days from storage; enforced at download, model, filing, retry and purge; `purgeExpiredAttachments(db, store, now)` deletes object and derivatives and records `cleanup_verified_at` |
| Knowledge answers | `knowledge.ts` | `KnowledgeRetriever` and `SavedAnswerGate` for the knowledge lane to implement. Dependencies recorded before the first word streams; a saved answer is withheld (and kept from the model) unless every exact revision is still readable |
| Spend | `src/model-gateway/spend-reservations.ts`, `src/adapters/postgres/spend-ledger.ts` | Reserve before, settle after, per-period row, unknown usage charged like PR 43; latch is the `model-calls` row in `idk.kill_switches` |
| Streaming | `src/model-gateway/gateway.ts`, `mock-provider.ts` | `gateway.stream` with abort. The live provider does not stream yet: it answers whole and the gateway hands it over as one piece |

Live filing is off unless `IDK_FILING=enabled` (anything else unknown refuses to start). While off,
submit answers `503 filing_disabled`.

## The uncertain-filing rule

A filing is **filed** only when the record has been read back from Basecamp. It is **failed** only
when Basecamp answered that nothing was created (4xx, or the request never left). Anything else
after the create was sent (a timeout, a 5xx, a create that could not be read back) is
**uncertain**.

An uncertain filing blocks every further filing of that draft (`one_live_filing`). The status route
searches the list, open and completed, for the stable dedupe key, which is the same for every
attempt at the same confirmed content:

- found: filed, with the read-back record;
- absent, inside the reconciliation window: **still uncertain**. A negative lookup alone is not proof
  the earlier send will not still land;
- absent, after the window, from a complete search: failed, and it may be filed again (same row,
  same dedupe key);
- the search could not complete: still uncertain.

Until then the person sees "check Basecamp" (`problem.action = check_status`). A filing left
`pending` for 15 minutes is treated as uncertain from then on. A conversation with an unresolved
filing cannot be deleted.

## The spend latch

`PostgresSpendLedger` holds nothing in memory. Armed means the `model-calls` row exists with
`engaged = false`, written by an operator as `system` after checking spend at the vendor. No row
(unarmed), an engaged row, an unreadable ledger or a failed settle all refuse, and engage the latch
where they still can. Migration 0007 lets the interactive role engage it and never release it.
The turn engine reads the latch before any model call, mock or live, on every instance.

## Deviations, and why

- **`UsageLedger` is not ported as-is.** PR 43's ledger sums every record of the period on each
  call; the schema here (`spend_periods`, `spend_entries`) is a reservation fence. The Postgres
  adapter implements `SpendReservations` with the same rules. The arming marker is the switch row,
  not `RI_USAGE_LEDGER_ARMED` (still required by `parseSpendLimitConfig` for a live gateway). A
  reservation is checked as settled + reserved + this call ≤ limit, slightly stricter than PR 43.
- **Template switch** reuses the one open draft row (fields reset, revision bumped) because
  `one_open_draft` allows one. PR 43 started a new draft.
- **Contract gaps** filled locally, as requested changes: the artifact carries `fingerprint`; a
  withheld answer is returned as fixed text with no sources; the `done` event carries `uncertain`.
- **Deleted conversations** are kept as an emptied, hidden row while purged-file inventory or a
  sent question still points at it (`gap_receipts` has no cascading key).
- **Router** gained `PUT` and `DELETE` (a type change in `src/service/router.ts`).

## Not built, or not verified

- Not composed into `api/` or `start.ts`; no deployment wiring, no live secret store, no private
  object store, no real scanner.
- Basecamp and Launchpad endpoint shapes follow their documentation and are exercised only against
  fake transports. Whether Launchpad enforces PKCE is not known. Token refresh is not built: a 401
  asks the person to reconnect.
- Stale reservations (an instance that died between reserve and settle) stay reserved; a sweep that
  settles them as unknown is not built.
- Streaming from the live provider; image or PDF content to the model (only text files are read).
- `GET /v1/usage` reads the period row; it does not break spend down.
