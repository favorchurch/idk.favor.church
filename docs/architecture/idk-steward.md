# Bananabot's tools, questions sent to it, and B3 activity

Status: **built and tested on synthetic data; not deployed, and not reachable from Dots yet.**
Founder decisions [#57](https://github.com/favorchurch/idk.favor.church/issues/57),
[#58](https://github.com/favorchurch/idk.favor.church/issues/58),
[#59](https://github.com/favorchurch/idk.favor.church/issues/59) and
[#64](https://github.com/favorchurch/idk.favor.church/issues/64) are the authority, and supersede
ADR 0018 and ADR 0019 where they differ. The API reference for Bananabot is
[steward/API.md](../../steward/API.md); this page is the engineering side.

## The decisions, as built

- **Bananabot runs in Dots**, as `bananabot@favor.church`, asynchronously, not on Ask's model
  budget. It owns its crons, schedules, queues, priorities, procedures, research, writing,
  publishing, correction and follow-up. idk builds **no agent runtime**: no loop, no scheduler, no
  leasing of work to it, no model calls.
- idk provides **tools and guardrails**: scoped short-lived access, confidentiality of what people
  share, provenance and revision history through the one publisher, rollback, audit, honest
  uncertainty, and a kill switch.
- **No gates on publication**: no mandatory human approval, no sensitive-subject list, no
  section-owner or waiting-time workflow, no SLA, no founder queue, no routing to Marco.
  Escalation is Bananabot's choice and lightweight (a message to a chat space).
- **No B3-owned Basecamp writes.** B3's Basecamp work items are gone; Basecamp is read-oriented
  discovery for Bananabot.
- **Google Chat is optional and discretionary**: a message Bananabot chooses to send, with no
  conversation payload, and delivery off until configured. No routine notices.
- **Questions people send** are opt-in, kept until withdrawn, reported as resolved (with an
  article), insufficient evidence, or closed. Deleting a conversation is not withdrawing.
- **Marco may view** voluntarily sent questions and add answers, and nothing else of anyone's.

## Removed from active scope

| What | Where it was | Now |
|---|---|---|
| Provider-neutral agent loop | `steward/runtime/loop.ts` | Deleted. `steward/runtime/client.ts` is a thin typed client |
| Leasing work to Bananabot (`steward.gap`, `steward.freshness`, `/v1/steward/work` leases, `/jobs/:id/complete`, `/fail`) | control plane, intake, `freshness.ts` | Deleted. `GET /v1/steward/work` is a read-only summary; questions are listed; articles due come from signals |
| `steward.freshness-scan` batch | `freshness.ts` | Deleted |
| B3 Basecamp work items | `POST /v1/steward/gaps/:id/work-items`, `src/adapters/basecamp/steward-work-item.ts`, `steward-work-disabled.ts` | Deleted. `working` is never set; 0010 refuses it for new rows; the enum value stays for schema and contract compatibility |
| Notices to the founder | `POST /v1/steward/notices`, `told_founder` | Deleted. The column stays, never set. Pending rows cancelled by 0010 |
| Escalations through the control plane | `POST /v1/steward/escalations`, `escalationReasons`, `proposedSensitiveCategories` | Deleted, with `steward/policy/sensitive-categories.md` and the prescriptive procedures. The `escalations` table and the knowledge lane's decide routes are untouched (not this lane's) |
| Automatic follow-ups on every status change | `updateGap` | Follow-ups are queued only when Bananabot posts one |
| `steward-escalation-disabled.ts` | Sol's sketch | Deleted (nothing imported it) |

## Pieces and where they live

| Piece | Code | Tables |
|---|---|---|
| Control plane | `src/service/idk/steward/control-plane.ts`, `routes.ts` | knowledge tables, `gap_cases`, `gap_receipts` (named columns), `gap_answers`, `source_registry`, `assets`, `steward_outbox`, `activity_*`, `audit_log` |
| Person side of sending a question | `src/service/idk/gaps/intake.ts`, `routes.ts` | `gap_receipts`, `gap_cases`, `messages` |
| Operator view and answers | `src/service/idk/gaps/admin.ts` | `gap_cases`, `gap_answers`, `audit_log` |
| Follow-up into the asker's conversation | `src/service/idk/gaps/follow-up.ts` | `messages`, `conversations` |
| Chat outbox | `src/service/idk/steward/outbox.ts` | `steward_outbox` |
| idk's own job queue and cron route | `src/service/idk/jobs/` | `jobs` |
| B3 activity for a person | `src/service/idk/activity/feed.ts` | `activity_events` |
| Wiring | `src/service/idk/steward/index.ts` (`createSteward`) | |
| Chat adapter (spaces, injected transport) | `src/adapters/google-chat/steward-chat.ts` | |
| Ports | `src/ports/idk/steward-runtime.ts` | |
| Rules | `src/domain/idk/steward.ts`, `activity.ts` | |

## The control plane

Every route and body is in [steward/API.md](../../steward/API.md). Engineering notes:

- **Scopes** are the identity lane's `WORKER_SCOPES`. Before this change the routes asked for
  `steward:work`, `escalations:raise`, `activity:emit` and `notices:send`, which the real verifier
  drops from every token, so leasing, activity and notices could never have worked once composed.
  The routes now use only `gaps:read`, `gaps:write`, `knowledge:read`, `knowledge:publish`,
  `escalations:write` (chat to a space), `signals:read`, `activity:write` and `health:read`; a
  test holds the lists together. `jobs:run` is no longer used.
- Writes run in the `worker` role, under Bananabot's subject, audited as the worker, and refuse
  with `503 switched_off` while the `steward` kill switch is engaged. In the composed application
  the identity lane refuses the credential first, so an engaged switch is `401` everywhere,
  health included.
- The worker may write the receipt's `status`, `resolution`, `outcome`, `expected_by`,
  `article_id` and `updated_at` but read only `id`, `status`, `conversation_id` and `owner_id`, so
  receipt updates set named values and never read the old ones.
- Publish, rollback and deprecate go through the knowledge lane's publisher as the worker
  principal. `deprecate` uses the publisher's own method, which the shared `KnowledgePublisher`
  port does not declare; `ArticleRetirer` in `steward-runtime.ts` names it.
- Asset uploads need both a private object store and a scanner; until both are bound they answer
  `503 storage_unbound`. Scanned, then stored under an opaque key, then recorded `approved`.
- Source registry changes are conditional on the version read; sources are disabled, never deleted.

## Questions people send

Unchanged from the earlier build: the preview is built on the server from the person's own
conversation and stores nothing; the send rebuilds it and refuses unless the digest matches; only
the summary or the confirmed conversation and the ticked files reach Bananabot's record.

Changed:

- **Nothing is queued** on a send. Bananabot lists questions (`GET /v1/steward/gaps`).
- **Kept until withdrawn.** A `resolved` or `insufficient-evidence` question keeps its payload; only
  withdrawal, or a `closed` outcome (the old "neither"), deletes it. The asker may withdraw while
  anything is kept, answered questions included; the article stays published.
- **Deleting the conversation is not withdrawing.** The ask lane keeps the emptied conversation row
  while a receipt points at it; the case keeps its payload. Every receipt now carries
  `retention: { kept, note }`, whose note says so and says files are kept only as long as the file
  itself (they expire, and go with the conversation). Follow-ups skip a deleted conversation.
- **Receipt** also shows `resolution` and Bananabot's optional `expectedBy`.
- **Abuse protection**, configurable, not a quota: sends per person per 24 hours
  (`IDK_GAP_SENDS_PER_DAY`, default 20), payload size (`IDK_GAP_MAX_PAYLOAD_BYTES`, default
  131,072 bytes of canonical JSON, `413 payload_too_large`), the existing 200-message and
  60,000-character caps, and the duplicate-digest rule (the same payload returns the first
  receipt; after it was withdrawn or deleted, `409 already_sent`).

### Outcomes and follow-ups

| Resolution | Status | Payload | Asker hears |
|---|---|---|---|
| `resolved` (needs a published, active article) | `answered` | kept | receipt; a follow-up if Bananabot posts one |
| `insufficient-evidence` | `closed` | kept, may be picked up again | same |
| `closed` | `closed` | deleted now, with operator answers | same |

A follow-up (`POST /v1/steward/gaps/:id/follow-ups`) queues one `gap.follow-up` job owned by the
asker. Cron runs it as the asker in the `app` role with their **current** audiences (unknown means
retry): Bananabot's text, or a standard sentence for the resolution, linking an article only if the
asker may read it now. Idempotent per key; capped per question.

## The operator's view

`GET /v1/admin/gaps`, `GET /v1/admin/gaps/:id`, `POST /v1/admin/gaps/:id/answers`, for a person
with `operate`; `404` for everyone else, `401` signed out or with a worker credential.

- Shows the confirmed payload only: summary or confirmed messages, and file names, never the
  asker's name (`from` is dropped), never their conversation, never an unticked file. Withdrawn or
  deleted questions show status only.
- Answers go to `idk.gap_answers` (0010). Bananabot reads them in `operatorAnswers`; the asker's
  role has no grant on the table at all. A trigger deletes a case's answers when the case is emptied.
- **Operator scope.** The database cannot see capabilities. After the service checks `operate`, the
  admin code runs on the `idk_worker` login with the operator's person id as actor. 0010's policies
  let that actor insert answers only in its own name (`contributor_id = actor`, a `person:` id, a
  kept case) and append `admin.*` audit rows as itself. Bananabot's subject cannot write an answer.
  Trade-off: the admin code shares the worker login's other grants, so the `operate` check is the
  boundary for reads; a dedicated `idk_operator` login would tighten that and needs provisioning.
- Every list, read and answer is audited as the operator. Answers per operator per day are capped
  (`IDK_OPERATOR_ANSWERS_PER_DAY`, default 50).

## The chat outbox

`steward-chat` rows in `steward_outbox`. The `steward.outbox` batch: kill switch engaged, nothing;
about a withdrawn question, `cancelled`; delivery off or no channel, stays `pending` with
`delivery-disabled` or `no-destination`, rechecked hourly; otherwise delivered. A message to an
asker is addressed at delivery from the receipt's owner, so the outbox never holds a person id. A
timeout or server error after sending is `uncertain` and never resent by guessing; a refusal is
`dead`; other failures retry up to 5 times. The Google Chat adapter posts to configured spaces'
incoming webhooks (https, `chat.googleapis.com`) and refuses direct messages, which need a Chat
app that does not exist.

## Migration 0010

`db/migrations/0010_steward_reconciliation.sql`:

- `gap_cases` and `gap_receipts`: `resolution`, `expected_by`. 0004's "closed means empty" check is
  replaced: withdrawn is empty; closed is empty unless `insufficient-evidence`; `resolved` only with
  `answered` (or withdrawn). `working` refused for new rows (`NOT VALID`). Pending work items disabled.
- Worker may update the receipt's `resolution` and `expected_by`.
- `steward_outbox.kind` allows `steward-chat`; pending notices and work items cancelled.
- `idk.gap_answers` with RLS (operator inserts in its own name on a kept case, worker reads, no
  grant to the asker), and the purge trigger (`SECURITY DEFINER`, fixed `search_path`).
- `audit_log` policy for operator `admin.*` rows on the worker login.
- `source_registry`: `details`, `updated_by`, `updated_at`.

## B3 activity

Unchanged: deduplicated by event id, ordered by a per-article watermark, at most 30 s live (5 s for
`published`, which needs the revision readers have now), article-bound. A person sees the newest
live event per article they may read now, as `{ articleId, kind, expiresAt }`.

## Environment variables (names only)

`IDK_SERVICE_ORIGIN`, `IDK_CRON_SECRET`, `IDK_GAP_SENDS_PER_DAY`, `IDK_GAP_MAX_PAYLOAD_BYTES`,
`IDK_STEWARD_CHAT_PER_DAY`, `IDK_STEWARD_FOLLOW_UPS_PER_QUESTION`, `IDK_OPERATOR_ANSWERS_PER_DAY`,
`IDK_STEWARD_DELIVERY`, `IDK_STEWARD_CHAT_SPACES`, `IDK_STEWARD_SUBJECT`. Retired:
`IDK_STEWARD_NOTICES_PER_DAY`, `IDK_STEWARD_CHAT_WEBHOOK_URL`, `IDK_STEWARD_BASECAMP_*`. The chat
spaces' webhook addresses are secrets; their variable name is for the composition root to choose.
None is set anywhere.

## Wiring still needed (outside this lane)

1. **`api/idk.ts`**: build `googleChatStewardSpaces` from the secret store when
   `IDK_STEWARD_DELIVERY=enabled` and pass it as `chat` to `createSteward` (through
   `createIdkApplication`, which does not take it yet). Until then chat messages stay pending.
2. **Done:** the OAuth and MCP bridge for Dots is built ([idk-dots-bridge.md](idk-dots-bridge.md));
   it calls these routes in-process with a 5-minute worker token. Still open: optionally let
   `health:read` through while the kill switch is engaged.
3. **Knowledge lane**: declare `deprecate` on `KnowledgePublisher`; consider retiring the
   section-owner escalation decide routes, which nothing raises any more.
4. **Vercel Cron**: `gap.follow-up` and `steward.outbox` with `IDK_CRON_SECRET`.
5. **Web lane**: show `retention.note`, `resolution` and `expectedBy` on the receipt, and stop
   offering the work-item and told-founder states.

## Gold design docs versus the decisions

The gold-stamped design docs are not edited here. Where they differ, the decisions win:

| Design doc says | Decision, as built |
|---|---|
| knowledge-gaps.md: B3 may open a Basecamp work item under its own name; `working` status; "With Tech" | No work items (#59); `working` never set |
| knowledge-gaps.md: with no source, B3 may ask the founder in Google Chat, shown on the receipt | No routine notices to Marco (#59); chat is Bananabot's choice, to the asker or a space |
| knowledge-gaps.md: closing deletes what was shared; outcomes answered, working, closed | Kept until withdrawn; resolved, insufficient evidence, closed (#58); only `closed` deletes |
| knowledge-gaps.md: a follow-up on each outcome, in fixed wording | Follow-ups only when Bananabot posts one, in its own words or a standard sentence |
| knowledge-gaps.md: consent terms mention B3 only | Operators can now read submitted questions (#58); the terms the person confirms should say so |
| stewardship.md: three exceptions (conflict, restricted source, policy) and a sensitive list; section owners decide | No mandatory escalation, list or owner workflow (#57) |
| stewardship.md: Bananabot changes nothing outside the knowledge base but its Basecamp work item | It may maintain repositories within granted authority (#64), none granted yet |

## Waiting on Marco

1. Which ChatGPT workspace and plan Bananabot's dot lives in, and that a workspace admin will add
   idk as a custom MCP plugin and allow Custom Rules for its write tools.
2. Whether the consent terms on the send screen should name operators as able to read a question.
3. Bananabot's repository and deploy authority, when it should exist.

## Not built, and why

- The OAuth and MCP bridge for Dots: identity lane, and a decision on (1) above.
- Bananabot reading a shared file's bytes: needs the attachment store and a route limited to ids
  in a kept case.
- Direct Google Chat messages to a person: needs a Chat app with its own identity.
- Retention for withdrawn and deleted receipts beyond what exists: the decision keeps submissions
  until withdrawal; nothing more was asked for.

## Traceable, not recorded (founder, 2026-12-10)

idk keeps a trace that Bananabot said something, not what it said. When a follow-up job or a chat
message reaches a final state (done, dead, cancelled, delivered, uncertain), its free text is
replaced by `textDigest` (SHA-256) and `textLength`; a chat message held because delivery is off is
cancelled and stripped after 7 days. The audit log records actions and ids, never text. A follow-up
delivered into a conversation becomes the asker's message and is sealed like any other (0013).
Bananabot owns its own logs, and their PII guards, in its own environment.
