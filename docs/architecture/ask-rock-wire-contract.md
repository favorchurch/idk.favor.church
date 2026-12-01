# Ask Rock wire contract

*Proposed* in [ADR 0015](../adr/0015-ask-rock-wire-contract.md). **No route in
this repository serves any of this yet.** The schemas are in
`src/service/ask-rock/contract.ts`; the page that speaks it is in
`favorchurch/rock-pages` at `pages/internal/requests/ask_rock/`.

Everything is under `/v1/ask-rock`, JSON unless stated, sent with credentials
from the Rock page's origin. `401` means not signed in, `403` means not staff.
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
| `turn.completed` | empty | Ends the turn |
| `turn.failed` | `code`, `message`, `retryable` | Shows the message, with "Try again" when retryable |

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

## Needed from this service before the page can talk to it

- The routes above.
- CORS for the Rock host with credentials allowed, and `OPTIONS` answered.
- Filing keyed on the confirmed content, so a request sent twice files once.
  A browser may resend a `POST` whose connection was reset.
- Line endings in the stream may be `LF` or `CRLF`; the page reads both.
- A session the browser will send from a Rock page to this origin. Open:
  see ADR 0015, "What this does not decide".
