# The idk HTTP API

Same-origin JSON under `/v1/`, served by the one Vercel function (ADR 0019). Shapes are the wire
contract in `src/contract/idk.ts`; anything added here is added there in the same commit. Every
route decides access on the server before it reads, searches, ranks, counts or returns anything.

## Rules for every route

- **Person routes** need a person session (`RequestAuthenticator.person`). No session: `401`
  `{ "error": "signed_out" }` and nothing else, no titles, no counts.
- **Worker routes** (`/v1/steward/...`) need a worker credential (`RequestAuthenticator.worker`)
  and never accept a person session, and person routes never accept a worker credential.
- Something the caller may not read answers exactly like something that does not exist: `404`
  `{ "error": "not_found" }`.
- Unsafe methods require same-origin (`Origin` equals the service origin) or the CORS policy for a
  configured Rock embed origin. JSON bodies only, with a size cap per route.
- Errors are `{ "error": code, "detail"?: string[] }` with words safe for the caller.
- Ids are opaque. Slugs are for addresses; the service resolves slug aliases and old section
  anchors and returns the canonical ones.

## Session and self (identity lane)

Explicit capabilities are read from the Rock-owned access map, not the historical database grant
table. Missing or unreadable map grants no explicit capability; policy capabilities remain separate.
See [authorization](idk-authorization.md) for caching and activation requirements.

| Method and path | What |
|---|---|
| `GET /auth/sign-in?return=/path` | Starts Rock Auth0 sign-in (code flow with PKCE) |
| `GET /auth/callback` | Completes it; sets the session cookie; redirects to a same-origin return path |
| `POST /auth/sign-out` | Ends the session |
| `GET /v1/me` | `{ person: { id, name, first, role }, capabilities, audiences, viewRoles?, basecampAvailable?, favorSkillsUrl? }` |

## Knowledge (knowledge lane)

| Method and path | What |
|---|---|
| `GET /v1/knowledge/tree` | Categories, sections, subtopics with counts, after filtering. Empty nodes are absent |
| `GET /v1/knowledge/index?kind=&campus=&node=` | A to Z list of readable article summaries |
| `GET /v1/knowledge/search?q=&kind=&campus=&limit=` | One hit per article family, with only variants the caller can View |
| `GET /v1/knowledge/articles/:slug` | Look up a variant by slug, UUID, or `KB-<number>`. Includes exact scope, authorship, state, visible `variants`, optional `agentVersion`, and `canEdit` |
| `GET /v1/knowledge/articles/:slug/sections/:anchor` | `{ canonicalSlug, anchor }`: resolves an old anchor to the current one |
| `GET /v1/knowledge/paths` and `/paths/:id` | Reading paths with only readable items; a path with fewer than two is absent |
| `GET /v1/knowledge/changes?before=` | The record of what changed, readable articles only, never about readers; `{ entries, next, people }` |
| `GET /v1/knowledge/assets/:id` | An approved asset in a current variant the caller can View |
| `PUT /v1/me/stars/:articleId` and `DELETE` | Star and unstar |
| `PUT /v1/me/helpfulness/:articleId` | `{ version, value: 'useful' or 'not' or null, note? }`. Null takes the answer back |
| `PUT /v1/me/ticks/:articleId/:checklistId` | `{ items: number[] }` |
| `POST /v1/me/reading` | `{ articleId, version, section, progress }`. Ignored while history is paused |
| `DELETE /v1/me/reading` | Clears reading history |
| `GET /v1/me/knowledge` | Stars, reading, ticks, useful answers, contributions, sent questions: the person's corner |
| `GET /v1/me/preferences` and `PATCH` | Campus, history paused, suggestions, Rock usage (default off), quick links |
| `POST /v1/knowledge/contributions` | Suggest a change to a variant the caller can View. Takes `articleId`, `baseRevisionId`, `title`, `summary`, `blocks`, `note?`, `audiences?`, and `campuses?`. 64 KiB and 10 suggestions per person per rolling day |
| `PATCH /v1/knowledge/articles/:slug/edit` | Publish the next version immediately with scoped Edit. Takes `baseRevisionId`, `title`, `summary`, `blocks`, `note?`, and `settings` with exact `audiences`, `campuses`, `kind`, `state`, and `authorship` |
| `POST /v1/knowledge/articles/:slug/rollback` | With scoped Edit, restore the previous version as a new version. Takes `expectedRevisionId` and `reason` |
| `GET /v1/knowledge/escalations` and `POST /:id/decide` | For section owners: `{ escalations, people }`. A decision names the version the decider saw |

`people` is `[{ id, name }]`: names from idk's names directory (`idk.people`, migration 0017) for
the person ids that response names (writer, publisher, stamp, history line, proposal writer), only
those the directory holds, and only through `idk.people_named`, which answers for people named on
knowledge records the reader may read now. Only a name: no email, Rock id or role. B3 is `b3` and
never listed. A person's name is recorded when they sign in, as themselves. Nothing Bananabot or
the operator's gap views read carries a name from the directory.

## Ask and requests (ask lane)

Ask requires an eligible Basecamp connection or the Rock Ask Testers grant. Request drafting
and filing require the configured Basecamp account through the person's delegated connection.
An active signed-in person can start that connection before they have Ask or request access.
Outdated variants remain eligible for Ask, which alerts the reader when it uses one.

| Method and path | What |
|---|---|
| `GET /v1/conversations?q=` | The person's own conversations, newest first: id, title, dates, and `requestState` when one has a request. A device-protected one also carries `protection: 'device'`, `deviceKeyId` and `sealedTitle` (its `title` is empty). `q` matches titles only, and leaves device-protected ones out: the browser searches their titles itself |
| `POST /v1/conversations` | Start one. `{ title? }` for standard protection; `{ protection: 'device', deviceKeyId, sealedTitle? }` for device protection (no title in clear; `422 device_key_unavailable` unless the key is the person's own and turned on). The mode is fixed for good |
| `GET /v1/conversations/:id` | Messages, the request artifact if any, receipts. Saved knowledge answers are reauthorized against their exact revisions before they are returned |
| `PATCH /v1/conversations/:id` | `{ title }`: renames the person's own conversation. `409 device_protected` for a device-protected one: its title goes through `PUT …/sealed` |
| `PUT /v1/conversations/:id/sealed` | Device protection only: `{ title?, messages?: [{ id, sealed }] }`, what the browser sealed (base64 envelopes, version 1). Never opened by the service. A reply still streaming, or one of idk's fixed notices, takes none (`409 not_sealable`). `409 not_device` for a standard conversation |
| `DELETE /v1/conversations/:id` | Deletes it, its messages and its files (questions already sent are not taken back; the response says so) |
| `POST /v1/conversations/:id/turns` | `{ clientKey, text, attachmentIds, context? }`. Streams `text/event-stream`: `message` (ids for the person's message and the reply), `delta`, `step`, `artifact`, `offer`, `sources`, `done`, `error`. `context` (the conversation so far, opened by the browser; `[]` for the first turn) is required for, and only accepted by, a device-protected conversation (`400` otherwise): the model reads it in memory and nothing readable is stored. There, files are refused (`422 device_protected`) and a template match sends `offer` instead of opening a draft |
| `POST /v1/conversations/:id/turns/:replyId/stop` | Stops a streaming reply; what arrived is kept and marked stopped |
| `POST /v1/conversations/:id/turns/:replyId/retry` | Replays the interrupted turn into the same reply id. A device-protected conversation sends `{ text, context }` again; a standard one sends nothing |
| `POST /v1/conversations/:id/request` | Device protection only, `request` capability: the person takes idk's `offer` (`{ templateId, fields, unknowns }`). Starts the request with standard protection; `409 draft_exists`, `409 not_device` |
| `PATCH /v1/conversations/:id/request` | Edit fields: `{ revision, fields }`. Any edit bumps the revision and clears a confirmation |
| `POST /v1/conversations/:id/request/confirm` | `{ revision, fingerprint }`. Returns what will be filed: destination, acting-as identity, files |
| `POST /v1/conversations/:id/request/submit` | `{ revision, fingerprint, idempotencyKey }`. Files once. `uncertain` blocks another filing until reconciled |
| `GET /v1/conversations/:id/request/status` | Reconciles an uncertain filing against Basecamp and returns the authoritative state |
| `GET /v1/connections/basecamp` and `POST /start`, `GET /callback`, `DELETE` | The person's delegated Basecamp connection |
| `POST /v1/attachments` | Reserve an upload: `{ conversationId, name, type, size }` returns `{ id, uploadUrl, keptUntil }` |
| `PUT /v1/attachments/:id/content` | The bytes, when the store has no direct upload |
| `GET /v1/attachments/:id` | Download, only while unexpired and owned |
| `DELETE /v1/attachments/:id` | Remove it now |
| `GET /v1/usage` | Ask spend this period, for operators only |
| `GET /v1/own-agent` | Bring your own AI: the versioned copy prompt for the person's permitted templates, and its notice. Needs `request` |

## Questions sent to Bananabot (steward lane, person side)

| Method and path | What |
|---|---|
| `POST /v1/conversations/:id/gaps/preview` | `{ shared: 'summary' or 'conversation', summary?, attachmentIds, messages? }` returns exactly what would be sent, with a digest. Stores nothing. `messages` (the browser's opened copy) is required for, and only accepted with, `conversation` in a device-protected conversation |
| `POST /v1/conversations/:id/gaps` | `{ digest, shared, summary?, attachmentIds }`. Sends only if the digest matches the preview rebuilt now. Returns the receipt |
| `GET /v1/me/gaps` | The person's receipts |
| `POST /v1/me/gaps/:id/withdraw` | Takes it back: Bananabot's record is emptied, the receipt stays as "withdrawn" |
| `GET /v1/admin/gaps`, `GET /:id`, `POST /:id/answers` | The operator's view (`operate`): what each asker confirmed sending, never who; an answer for B3. 404 for anyone else |

## Privacy (privacy lane, migration 0018)

| Method and path | What |
|---|---|
| `GET /v1/me/privacy` | The person's passkeys for device protection (`id`, `credentialId`, dates, `disabled`) and their access log: each time Favor opened, or tried to open, one of their conversations, with the date, the reason and the outcome (`read`, `device-locked`, `not-found`). Never who |
| `POST /v1/me/device-keys/challenge` | `{ purpose: 'register' or 'assert' }`: a one-time challenge (5 minutes), the relying party id, a user handle derived from the person id, and their active passkeys' credential ids |
| `POST /v1/me/device-keys` | Registers a passkey: `{ challengeId, credentialId, clientDataJSON, attestationObject, prf: true }`, checked (origin, relying party, user presence, ES256 or EdDSA) with `node:crypto`. Keeps the credential id and public key only |
| `POST /v1/me/device-keys/assert` | Checks a passkey's signature on an `assert` challenge, and its counter. Returns which device key it is. The PRF output that makes the key is never sent |
| `DELETE /v1/me/device-keys/:id` | Turns a passkey off (disabled, never deleted). Conversations sealed with it stay listed, locked; new conversations are standard |
| `POST /v1/admin/conversations/:ownerId/:id/read` | The traced read: `operate` only (404 for anyone else signed in), `{ reason }` of 10 to 500 characters, 20 per operator per 24 hours (`429`). Writes the person's access log and `idk.audit_log` (`privacy.admin-read`) before any ciphertext can be selected, decrypts only after that commits, answers `no-store`. A device-protected conversation answers `409 device_protected` with no content, and the attempt is still logged |

## Model (models lane, migration 0019)

`operate` only: a signed-in person without it gets `404` as if the address did not exist, signed
out gets `401`, an unsafe method from another origin gets `403`. Every answer, refusals included,
is `no-store`. **No answer carries the key, any part of it, or a fingerprint of it.** Nothing here
validates a saved Messages key with the vendor: its shape check is local. Usage reads may contact the vendor only in the hosted live-enabled Preview runtime.

| Method and path | What |
|---|---|
| `GET /v1/admin/model` | `{ credential: { set, setAt, setBy }, adminCredential: { set, setAt, setBy }, providerExhausted, live, stopped, available, budget: { limitUsd, spentUsd, resetsOn }, model, effort }`. `live` is true only while the deployment is eligible, the `model-calls` switch is armed, and a key is stored. `stopped` is `{ reason, since }` when idk's own latch has engaged (a ledger failure): every turn is refused until live answers are turned on again. `available` is false where the deployment is set to `RI_MODEL_CALLS=mock`. `budget` is the decided US$120, what is reserved or settled this period, and the date it resets (the 23rd, UTC) |
| `PUT /v1/admin/model/credential` | `{ apiKey }`, strict: one printable ASCII token of 8 to 512 characters, nothing else (`400 invalid_request`, with no echo; JSON body capped at 4 KiB). Seals it under the environment key and replaces any earlier one. Answers the new status. Live answers keep their state |
| `DELETE /v1/admin/model/credential` | Removes the key, and turns live answers off with it (a stopped switch is left stopped). Answers the new status |
| `PUT /v1/admin/model/admin-credential` / `DELETE` | Set or clear a separate sealed admin key; no key or fingerprint is returned. Database audit actions are `model.admin-credential-set` and `model.admin-credential-cleared` |
| `DELETE /v1/admin/model/provider-exhaustion` | Clear the durable provider billing stop, audited as `model.provider-exhaustion-cleared`. It does not clear the ledger-failure latch |
| `GET /v1/admin/model/usage` / `PUT` | Operator details and settings. PUT takes `{ limitUsd, resetDay, resetHour, resetMinute }`, in UTC. Admin cost data is cached across instances; a refresh does not bypass the five-minute throttle |
| `POST /v1/admin/model/live` | `{ on }`. `on: true` needs a stored key (`409 key_not_set`) and a deployment that may answer live (`409 live_not_available`); it arms the `model-calls` switch, and re-arms one idk stopped. `on: false` removes the arming, so turns are answered by the mock again; it does not release a stopped switch. Answers the new status |

`GET /v1/usage` requires `ask` and returns only `{ percent, resetsAt, updatedAt }` (`percent` and `updatedAt` may be null when unknown). `GET /v1/usage/availability` also requires `ask` and returns `{ reason, resetsAt }`, where reason is `budget`, `provider`, `paused`, or null. The meter's reset is always the enforced idk ledger reset, even when the organisation cost period differs. Admin costs are before credits and lag; an admin read never blocks answers. When no admin key is set the meter uses idk's ledger. Errors keep the last value when available. All responses are private and no-store.

Where the key lives and who can read it: `idk.model_credential` (one row per environment), sealed with
`IDK_DATA_KEYS` and bound to its table, column and environment. The operator path (`idk_worker` acting
as a person) can write and remove it and can read only *when* and *by whom*; the one reader of the key
is the runtime that answers a turn, as its own scope (`service:model-credential`), once per call, in
memory. Scheduled maintenance can read and rewrap ciphertext; it does not return or open the key
as application text. Every credential change and live-switch transition is audited in the same
transaction (`model.credential-set`, `model.credential-cleared`, `model.live-on`, `model.live-off`).
Audit events carry an actor, time and fixed metadata, never key material or raw stop text.

Answers: with live answers **on** in hosted Vercel Preview with `RI_MODEL_CALLS=enabled`, each model
call reserves against the durable US$120 ledger and uses the stored key through the Claude provider
(`claude-sonnet-5-5`, medium effort). Switching off returns new answers to the mock; an already
admitted call can finish. The spend latch fails closed instead of switching to the mock. Local runs,
Vercel CLI dev, tests, CI and production are not eligible for the stored-key provider.

## B3 (steward lane)

| Method and path | What |
|---|---|
| `GET /v1/b3/activity?after=` | Live activity for this person: kinds and readable article ids only, deduplicated and unexpired |

## Bananabot's control plane (steward lane, worker credential)

| Method and path | What |
|---|---|
| `GET /v1/steward/work?limit=` | Leases due jobs (fenced) |
| `POST /v1/steward/jobs/:id/complete` and `/fail` | With the fence the lease returned; a stale fence writes nothing |
| `GET /v1/steward/gaps/:caseId` | The confirmed payload only |
| `POST /v1/steward/gaps/:caseId/status` | Triage, status, outcome, article link, work item; follow-up is queued for the asker |
| `GET /v1/steward/articles/:id` and `/revisions/:revisionId` | Full knowledge read |
| `POST /v1/steward/publish` and `/rollback` | Through `KnowledgePublisher` |
| `POST /v1/steward/escalations` | Raise one of the three exceptions |
| `GET /v1/steward/signals` | Helpfulness counts and anonymous notes, freshness due, recurring unanswered questions (counts) |
| `POST /v1/steward/activity` | Emit a B3 activity event (deduplicated by event id) |
| `GET /v1/steward/health` | Queue depth, lag, dead letters, kill switches |

## Internal (cron)

`POST /internal/jobs/run?kind=` with the cron secret header runs one bounded batch of a job kind
(retention purge, outbox, follow-ups, freshness). Never reachable with a person or worker
credential.

`vercel.json` schedules `gap.follow-up` (every 5 minutes), `steward.outbox` (every 15 minutes),
`attachments.purge` and `sessions.purge` (daily). `sessions.purge` removes expired person sessions
and pending sign-ins as the maintenance login (`IDK_DATABASE_SYSTEM_URL`); expired rows are already
refused on read, so it only keeps the table small. Vercel Cron calls with `GET` and `Authorization: Bearer <CRON_SECRET>`,
so the project's `CRON_SECRET` must equal `IDK_CRON_SECRET`; unset, every call answers
`503 not_configured`. `attachments.purge` is not registered as a batch yet and answers 404 until it
is. Vercel runs crons on production deployments only, so on this preview-only project they do not
run at all.

## Serving

`vercel.json` builds `web/` and serves `web/dist` for every address except `/v1/*`, `/auth/*`,
`/internal/*` and `/health`, which reach the function. The client's router answers any other
address; static responses may not be framed (`frame-ancestors 'none'`, to change together with
`IDK_EMBED_ORIGINS` when Rock embedding is enabled).
