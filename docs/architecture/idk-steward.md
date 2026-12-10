# Bananabot: stewardship runtime, questions sent to it, and B3 activity

Status: **built and tested on synthetic data; not composed into any deployment.** ADR 0018 and
ADR 0019 (sections 5 and 9) are the authority. Bananabot's own operating environment, the files a
future agent runtime reads, is [`steward/`](../../steward/README.md). This document is the
engineering side: what the service enforces whatever the runtime does.

## Pieces and where they live

| Piece | Code | Tables |
|---|---|---|
| Job queue: dedupe, fenced leases, backoff, dead letters | `src/service/idk/jobs/queue.ts`, `runner.ts` | `idk.jobs` (0004, 0009) |
| Internal cron route | `src/service/idk/jobs/cron-route.ts` | none |
| Sending a question (person side) | `src/service/idk/gaps/intake.ts`, `routes.ts` | `gap_receipts`, `gap_cases`, `messages`, `jobs` |
| Follow-up into the asker's conversation | `src/service/idk/gaps/follow-up.ts` | `messages`, `conversations` |
| Control plane | `src/service/idk/steward/control-plane.ts`, `routes.ts` | knowledge tables, `gap_cases`, `escalations`, `steward_outbox`, `activity_*` |
| Outbox: notices and Bananabot's own work items | `src/service/idk/steward/outbox.ts` | `steward_outbox`, `steward_work_items` |
| Freshness scan | `src/service/idk/steward/freshness.ts` | `validation_receipts`, `jobs` |
| B3 activity for a person | `src/service/idk/activity/feed.ts` | `activity_events` |
| Wiring | `src/service/idk/steward/index.ts` (`createSteward`) | |
| Delivery adapters, injected transport | `src/adapters/google-chat/steward-notice.ts`, `src/adapters/basecamp/steward-work-item.ts` | |
| Ports | `src/ports/idk/steward-runtime.ts` | |
| Rules | `src/domain/idk/steward.ts`, `activity.ts` | |

Sol's earlier sketches remain in the tree and are **superseded**, not deleted, because other code
and tests import them: `src/service/idk/{gaps,activity,research}.ts`, `src/ports/idk/{gaps,steward,activity}.ts`,
the disabled adapters `steward-work-disabled.ts` and `steward-escalation-disabled.ts`, and the 0002
tables `steward_jobs` and `job_audit`. New work uses the files above.

## The job queue

- `idk.jobs`, unique on `(kind, dedupe_key)` for ever: enqueueing the same key returns the first job.
- `lease` takes due jobs `FOR UPDATE SKIP LOCKED`, increments the fence and attempts, and sets a lease
  (5 minutes). A lease that expired with attempts used up goes to `dead` instead.
- `complete` and `fail` write only for the current holder, the current fence, state `running` and an
  unexpired lease. Anything else is stale and writes nothing.
- `fail` retries with capped exponential backoff (30 s doubling, 1 hour cap) until `max_attempts`
  (8), then `dead`. A permanent failure goes straight to `dead`.
- `cancelled` (0009) is terminal: set when a person takes a question back.
- Every job carries its owner (`owner_kind`, `owner_id`). A job that acts for a person runs under the
  interactive role with that person as actor, never "the current user".
- Bounded batches run from `POST /internal/jobs/run?kind=` (GET too, for Vercel Cron), authorized by
  `Authorization: Bearer <IDK_CRON_SECRET>` only, compared in constant time over SHA-256 digests. No
  secret configured, or one shorter than 32 characters: every call gets `503 not_configured`. A
  person session or worker credential is not a cron secret.

| Kind | Owner | Run by |
|---|---|---|
| `steward.gap` | the asker | Bananabot's runtime (`GET /v1/steward/work`) |
| `steward.freshness` | Bananabot | Bananabot's runtime |
| `gap.follow-up` | the asker | cron |
| `steward.outbox` (batch) | | cron |
| `steward.freshness-scan` (batch) | | cron |

The scheduled runner works under the `worker` role as actor `runner:steward`, so it needs no extra
database login; follow-ups switch to the asker's `app` scope for the write.

## Sending a question (the person's side)

`POST /v1/conversations/:id/gaps/preview` builds, on the server, from the person's own
conversation, exactly what would be sent:

```json
{ "version": 1, "from": "<display name>", "shared": "summary" | "conversation", "summary": "...",
  "messages": [{ "from": "you" | "idk", "text": "..." }], "files": [{ "id", "name", "size", "kind" }] }
```

- A summary sends the summary only (1 to 2000 characters, the person's own words).
- A conversation sends every complete or stopped message verbatim, in order, excluding idk's own
  receipt and follow-up messages; at most 200 messages and 60,000 characters (else
  `413 conversation_too_long`, "send a summary instead").
- Files: only ids the person ticked, each owned, in this conversation, `ready` and unexpired, at most
  10. Anything else is refused (`400 file_unavailable`), never silently dropped. Expired files are
  listed by name, not sendable.
- The digest is SHA-256 over a key-sorted JSON rendering. The preview stores nothing.

`POST /v1/conversations/:id/gaps` rebuilds the payload and sends only if the digest matches
(`409 preview_changed` otherwise). In one transaction as the person: a "Sent to B3." message in the
conversation, the receipt (`gap_receipts`, the asker's), the case (`gap_cases`, payload = the
confirmed payload only), a `steward.gap` job carrying only `{ caseId }`, the conversation's
`updated_at`, and an audit row with no content. The same digest again returns the first receipt;
after it was taken back or closed it is `409 already_sent` (change the summary to send again).
Sends are limited per person per 24 hours (`IDK_GAP_SENDS_PER_DAY`, default 10; `429 too_many`).
Sending needs the `ask` capability.

`GET /v1/me/gaps` lists the person's receipts in the contract's `Gap` shape plus
`sharedDescription`. `triage` is always null there: the asker's role cannot read Bananabot's record.

`POST /v1/me/gaps/:id/withdraw` (while received, researching or working): in one transaction as the
person, the case's payload and attachment ids are emptied and `cleared_at` set, both records become
`withdrawn`, and every queued or running job about the case is cancelled (0009 lets the asker cancel
jobs that carry their own identity, nothing else). After that Bananabot's reads answer 404, its
writes 409, leased work about it is cancelled before it is handed out, outbox items about it are
cancelled, and a follow-up writes nothing.

## The follow-up

When Bananabot sets `answered`, `working` or `closed`, one `gap.follow-up` job is queued (dedupe
`receipt:status`) owned by the asker. Cron runs it: it resolves the asker's **current** audiences
(`PersonAccessDirectory`; unknown means retry, never guess), then as the asker in the `app` role
writes one message into the same conversation (`detail.followUp` = receipt id, `detail.sources` =
the article slug only if the asker may read it now), idempotent by `client_key`, and moves the
conversation to the top. A withdrawn receipt or a deleted conversation gets nothing. The wording is
the gold-stamped prototype's; an answer in an article the asker cannot read says so without naming it.

## The control plane

Worker credential only (`RequestAuthenticator.worker`); a person session is `401` before anything
is read. Each route needs one scope. Writes run in the `worker` role and are audited as the worker.
The `steward` kill switch makes every write (including leasing) answer `503 switched_off`; reads and
health keep working.

| Route | Scope | Notes |
|---|---|---|
| `GET /v1/steward/work?limit=` | `steward:work` | Leases `steward.gap` and `steward.freshness`. Gap jobs whose case is closed or withdrawn are cancelled, not handed out |
| `POST /v1/steward/jobs/:id/complete`, `/fail` | `steward:work` | `{ fence }`, `{ fence, error, retryable }`. `409 stale_lease` writes nothing |
| `GET /v1/steward/gaps/:caseId` | `gaps:read` | The confirmed payload, only while not cleared |
| `POST /v1/steward/gaps/:caseId/status` | `gaps:write` | `researching`, `answered` (needs an active article with a published revision), `working` (needs its own work item in state `opened`), `closed` (empties the payload). Never `withdrawn` or `received` |
| `POST /v1/steward/gaps/:caseId/work-items` | `gaps:write` | Bananabot's own item, in its own words; refused if it carries a run of the shared conversation. A fixed footer marks it as Bananabot's own |
| `POST /v1/steward/notices` | `notices:send` | Notice to the founder; refused if it carries shared text; `IDK_STEWARD_NOTICES_PER_DAY` (default 5) |
| `GET /v1/steward/articles/:id`, `/articles/:id/revisions/:revisionId` | `knowledge:read` | Full read |
| `POST /v1/steward/publish`, `/rollback` | `knowledge:publish` | Through `KnowledgePublisher` as the worker principal; its result is returned as is |
| `POST /v1/steward/escalations` | `escalations:raise` | `conflict`, `restricted-source` or `policy` only; sets the article's watch with a fixed sentence per reason |
| `GET /v1/steward/signals` | `signals:read` | Helpfulness counts and anonymous notes for current versions, freshness due, question counts by status and triage in 30 days. No people |
| `POST /v1/steward/activity` | `activity:emit` | See B3 below |
| `GET /v1/steward/health` | `health:read` | Queue depth, lag, dead letters per kind, outbox by state, kill switches |

"Recurring unanswered questions" are counts by status and triage only. Clustering questions by
subject would need reading their text, which is Bananabot's runtime's job, not the service's.

## The outbox

Notices and work items are rows in `steward_outbox` (0009 adds `state`, `pending_reason`,
`payload`, `gap_case_id`). The `steward.outbox` batch:

- kill switch engaged: does nothing;
- item about a withdrawn question: `cancelled`;
- delivery off (`IDK_STEWARD_DELIVERY` is not `enabled`) or no channel composed: stays `pending` with
  `pending_reason` `delivery-disabled` or `no-destination`, rechecked hourly;
- otherwise delivers through the injected channel. Success: `delivered`, and only then the work item
  becomes `opened` and the receipt gets its reference (or `told_founder`). A timeout or server error
  after sending is `uncertain` and is never resent by guessing. A refusal is `dead`. Other failures
  retry with backoff up to 5 attempts.

The Google Chat adapter posts to one space's incoming webhook (https, `chat.googleapis.com` only).
The Basecamp adapter opens a to-do in one configured list with Bananabot's own token. Neither is
composed anywhere. Neither notice nor work item may carry a person's conversation: the service
refuses any 40-character run of shared text (defence in depth; Bananabot's instructions are the
first line).

## B3 activity

`POST /v1/steward/activity` `{ eventId, kind, articleId, sequence, issuedAt, expiresAt, revisionId? }`:

- deduplicated by `eventId` (`200 { accepted: false, reason: 'duplicate' }`);
- refused as stale (`409`) if `sequence` is not above, or `issuedAt` is before, the article's
  watermark (`activity_watermarks`, kept apart from the event's own expiry);
- refused if issued more than 5 s in the future, already expired, or living longer than the cap;
- `published` only with the `revisionId` readers have now;
- article-less events are not accepted: a question's research is private work and has no stream
  anyone else may watch.

**Expiry, reconciled:** 0002's watermark capped events at 5 s (published) and 30 s (otherwise); 0004
allowed 10 minutes. The design (b3-integration.md, section 7) says 30 s and 5 s, so 0009 adds that
cap to `activity_events` too.

`GET /v1/b3/activity?after=` for a person: the newest live event per article whose audience the
person may read now (service filter, plus the 0005 row policy), as `{ articleId, kind, expiresAt }`,
never a title, source, conversation or log. `idle: true` when nothing readable is live, which is
indistinguishable from nothing happening. The cursor is the issue time of the newest returned event,
so it never reveals how many hidden events happened in between.

## Environment variables (names only)

`IDK_SERVICE_ORIGIN`, `IDK_CRON_SECRET`, `IDK_GAP_SENDS_PER_DAY`, `IDK_STEWARD_NOTICES_PER_DAY`,
`IDK_STEWARD_DELIVERY`, `IDK_STEWARD_SUBJECT`, and for delivery when enabled
`IDK_STEWARD_CHAT_WEBHOOK_URL` (secret), `IDK_STEWARD_BASECAMP_ACCOUNT_ID`,
`IDK_STEWARD_BASECAMP_PROJECT_ID`, `IDK_STEWARD_BASECAMP_TODOLIST_ID`,
`IDK_STEWARD_BASECAMP_TOKEN` (secret). None is set anywhere.

## Scoped repository and deploy authority (proposal, not granted)

Unchanged from Sol's proposal: a revocable, repository-installed GitHub App with short-lived,
narrowly scoped tokens; focused pull requests under AGENTS.md; deploys through a separate audited
release identity; no owner/admin, ruleset, workflow, secret, force-push or cross-repository
authority; a kill switch per capability. See `steward/procedures/repository-maintenance.md`.
Nothing is granted by this code.

## Waiting on Marco

1. How long a closed question's receipt is kept (Bananabot's copy is already emptied on close).
2. Where Bananabot's work items go (account, project, list), and that it may open them.
3. The Google Chat notice: which space, the wording, and the daily cap (default 5 is a placeholder).
4. Whether the asker is told outside idk when Bananabot follows up. Today: only in the conversation.
5. Whether deleting a conversation takes back a question sent from it. Today it does not, and the
   receipt's foreign key to the conversation means the ask lane must decide what deletion does to it.
6. The sensitive list (`steward/policy/sensitive-categories.md`), used conservatively until then.
7. Bananabot's runtime and model, its worker credential, and any repository or deploy authority.

## Not built, and why

- Bananabot reading a shared file's bytes: needs the attachment store (ask lane's `ObjectStore`) and a
  route that serves only ids in a live case. The case records the ids.
- Outbox for `knowledge-publication` (the knowledge lane's kind): left untouched.
- Retention of closed receipts: waiting on decision 1.
- Owner-scoped B3 activity in the asker's own conversation: would need an owner on activity events.
