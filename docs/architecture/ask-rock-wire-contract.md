# Ask Rock wire contract

*Proposed* in [ADR 0016](../adr/0016-ask-rock-wire-contract.md). The schemas
are in `src/service/ask-rock/contract.ts` and the routes in
`src/service/ask-rock/routes.ts`. A deployment serves the routes only once it
can say who is signed in; until then it answers `/health` and nothing else.
The page that speaks it is in `favorchurch/rock-pages` at
`pages/internal/requests/ask_rock/`.

Everything is under `/v1/ask-rock`, JSON unless stated, sent with credentials
from the Rock page's origin. `401` means not signed in, `403`
means the person cannot see internal Rock.
Both leave the page saying so and doing nothing else.

## Readiness

`GET /v1/ask-rock/readiness` answers `AskRockReadinessSchema`.

| Field | Meaning | If absent or unexpected, the page shows |
|---|---|---|
| `contractVersion` | `1` | Not connected, with "reload" |
| `viewer.displayName` | The person verified from the sign-in | Not connected |
| `conversation.status` | `available` or `unavailable`, with an optional `reason` in words for staff | Not connected |
| `connectors.basecamp.status` | `connected`, `not_connected`, `action_required`, `unavailable` | Unavailable |
| `connectors.basecamp.connectUrl` | Where linking starts. Followed only when it is on this service's origin | No link |
| `ownAgent.status` | Whether rock-mcp has request tools to call | Unavailable |
| `history.supported` | Whether saved conversations can be listed | Nothing listed |

Example: `examples/ask-rock-readiness.synthetic.json`.

## A turn

`POST /v1/ask-rock/turns` with `AskRockTurnRequestSchema`
(`conversationId`, `clientTurnId`, `message`) answers `text/event-stream`.
Each event has a name and a JSON body (`AskRockTurnEventSchema`):

| Event | Body | The page |
|---|---|---|
| `turn.started` | `conversationId` | Remembers it for the next turn |
| `activity` | `id`, `label`, `status` (`running`, `done`, `failed`), optional `detail` | Shows one expandable line of steps. A repeated `id` updates its step |
| `message.delta` | `text` | Appends it to the reply |
| `artifact.updated` | `artifact` | Replaces the request it shows, unless its `revision` is older |
| `scope` | `kind`: `other_team` or `unrelated` | Shows a quiet notice under the reply, not an error. For `unrelated` it also points to "Use your own AI" and the Favor AI Guidelines. Nothing was drafted |
| `turn.completed` | empty | Ends the turn |
| `turn.failed` | `code`, `message`, `retryable` | Shows the message, with "Try again" when retryable. `busy` (retryable) means the model was rate limited or overloaded; `spend_limit` (not retryable) means the month's limit is reached |

A stream that ends without `turn.completed` or `turn.failed` is treated as
failed. A retry sends the same `clientTurnId`, so a turn the service did
receive is answered once. Closing the connection is how the page stops a
reply. An event the page does not know is ignored.

Example: `examples/ask-rock-turn.synthetic.json`.

## The request artifact

`AskRockArtifactSchema`. Built by `presentDraft` from the draft, never
assembled by a model.

| State | Means | The schema refuses it when |
|---|---|---|
| `drafting` | Being filled in during a turn | |
| `needs_information` | Something required is missing, a question is open, or it is not routed yet | |
| `ready_for_review` | The submit rule would pass once confirmed | A required field is empty, a question is open, the destination is missing or unverified, or nobody is named |
| `submitting` | Being filed | The same |
| `submitted` | The request system confirmed the record | There is no verified receipt |
| `action_required` | Something stopped it | There is no `problem` |

`problem.action` tells the page the one thing to offer: `reconnect` (open the
Basecamp connector), `check_status` or `retry` (read the draft again), `none`.

Examples: `examples/ask-rock-artifact.needs-information.synthetic.json`,
`examples/ask-rock-artifact.submitted.synthetic.json`.

## Edit, submit, check

| Call | Body | Answers |
|---|---|---|
| `PATCH /v1/ask-rock/drafts/{draftId}/fields/{key}` | `value`, `baseRevision` | `{ artifact }`. The value becomes requester-stated. Never allowed for an attestation |
| `POST /v1/ask-rock/drafts/{draftId}/submissions` | `confirmedContentFingerprint` | `{ artifact }`: `submitted` with its receipt, or `action_required` with its problem. `409` or `422` with a `message` when nothing was filed |
| `GET /v1/ask-rock/drafts/{draftId}` | | `{ artifact }` as it stands. Never files |

The submission body is the requester's confirmation of exactly that content.
The service records it for the signed-in person and runs `evaluateSubmission`.
The same confirmed content submitted twice creates one request.

## What the page does with an answer it cannot use

| Situation | The page |
|---|---|
| Readiness unreachable, malformed or another version | Not connected; composer disabled |
| A turn's connection drops | "The reply stopped before it finished", with "Try again" |
| `submitted` without a verified receipt | Action required, with "Check again" |
| A submission with no usable answer | "We couldn't confirm that Basecamp received this", with "Check status". No submit and no new message until the draft is read |
| A submission refused with `409` or `422` | The service's `message`, then it reads the draft again before another try |
| An artifact in `submitting` that the page did not start | "Basecamp is still filing this", with "Check status" |
| A field edit refused with `409` or `412` | "This request changed while you were editing", and it reads the draft again |

## What the service does

- **Every route identifies the caller first.** `401` when not signed in, `403`
  when they cannot see internal Rock. A draft or conversation belonging to someone else answers
  `404`, as if it did not exist.
- **One origin.** The Rock page's origin gets `OPTIONS` and CORS with
  credentials. Any other origin, and any change sent with no origin, is
  refused `403` before anyone is identified. That is the cross-site check: a
  cookie for this host is also sent from other `favor.church` sites.
- **Scope first.** Each turn's first model step classifies it (`in_scope`,
  `adjacent`, `other_team`, `unrelated`). Only the first two reach the
  drafting step. The other two get one fixed line and a `scope` event.
- **A model only suggests.** What it writes into a field is
  `model-suggested`. It never fills an attestation and never overwrites a
  value the requester typed.
- **A retried turn is answered once,** from what the first attempt said, with
  no second model call. A turn that failed retryably can be tried again.
- **Filing is keyed on the confirmed content,** so a request sent twice files
  once. A filing whose answer was lost is `action_required` with
  `check_status`; reading the draft asks the request system whether it
  exists. Nothing is filed while the destination is unverified, or when the
  deployment has no filer.
- **Kept 30 days** from the last change: conversations and drafts. A turn's
  outcome is kept a day, for retries.

## Still needed before the page can talk to it

- A session the browser will send from a Rock page to this origin. Decided
  (5A): the service moves to a `favor.church` host with its own Auth0 sign-in
  and a same-site cookie. Not built; see the handoff for the owner steps.
- A template registry with verified destinations, and a filer with the
  person's own Basecamp grant (7A). Until both exist the routes draft and
  never file.
