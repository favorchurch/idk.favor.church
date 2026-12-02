# Ask Rock scope guardrails (proposal)

Status: **Proposed**, waiting on the founder at Gate 2. Nothing here is built
yet except layer 1.

## Why

The name "Ask Rock" invites any question. For now it does one job: help a
staff member put together a complete request to Tech and file it in Basecamp.
Other kinds of help are planned. Until they arrive, Ask Rock should say so
plainly and should not spend Favor's Claude credits on unrelated work.

## What counts as in scope

| Kind of turn | Example | What Ask Rock does |
|---|---|---|
| A request to Tech | "The team schedule page shows last week" | Drafts the request as today |
| Close to a request | "Is there already a form for camp sign-ups?" | Answers briefly, may point to what exists, offers to draft a request |
| A request for someone other than Tech | "Can Finance reimburse me?" | Says Ask Rock only files Tech requests for now and where that kind of request goes, if known. No draft |
| Unrelated | "Write my sermon intro", "What's the weather?" | Declines politely in one line, says other kinds of help are coming. No draft, no tool calls |

The test is "could this become a Basecamp request to Tech?", not the topic of
the words. A request to fix the page where sermon notes are posted is in scope, even though it mentions a sermon.

## Layers

1. **The page says what it is for (built, in rock-pages).** A line under the
   heading: "Ask Rock helps you file a request to Tech in Basecamp. Other kinds
   of help are coming soon." The starters are request types: Report an issue,
   Request a feature, Request a form, Request an email, Request an app. "Something
   else" is gone. The composer hint reads "Requests to Tech only, for now.
   Nothing is filed until you confirm it."
2. **The system prompt keeps to the job.** The service's operator text states
   the scope table above and the one-line decline. The model is told it has no
   other task and must not answer general questions at length. This text sits
   only in `src/model-gateway/` callers, under the delimiter rules that already
   apply.
3. **The service classifies each turn before drafting.** The first model step
   of a turn returns `in_scope`, `adjacent`, `other_team` or `unrelated` in a
   structured field. Only `in_scope` and `adjacent` may call template or
   drafting tools. `other_team` and `unrelated` end the turn with the short
   reply. The classification is cheap: a small output budget and no tools.
4. **The wire contract carries a scope notice.** A proposed `scope` event,
   `{ kind: 'other_team' | 'unrelated' }`, which the page shows as a quiet
   notice under the reply ("Ask Rock only files requests to Tech for now.")
   rather than as an error. This changes the contract in ADR 0016 and needs the
   founder's yes.
5. **Limits that bound the cost of misuse.**
   - Each message is capped at 8,000 characters (exists today).
   - Up to 40 turns in a conversation (proposed).
   - Up to 60 turns per person per day (proposed).
   - After 3 unrelated turns in a row, that conversation's composer closes with
     "This conversation has gone off track. Start a new request when you're
     ready." (proposed).
   - The US$120 monthly spend limit on the workspace stays the backstop (exists,
     set by the founder).
6. **Counting without keeping content.** The service counts turns by scope
   kind per day, with no message text and no person name in the count. This
   tells the founder whether people want Ask Rock for other things, which
   informs what "coming soon" should be first.

## The own-agent path

A staff member's own AI can do anything that person's AI subscription allows.
That is outside Favor's credits and outside this guardrail. What Ask Rock
controls is the Rock MCP tools it offers: they only read templates, keep a
draft and record a confirmation, each bound to a schema. An own agent cannot
use them for unrelated work, and the copied prompt says it is for filing a
request.

## Not proposed

- No keyword blocklist. It would refuse real requests that mention an odd word,
  and the classifier step does the job better.
- No logging of declined messages for review. It would keep staff words that
  were never a request.
- No penalty or report to anyone for unrelated use.

## Decisions for the founder

1. Approve the scope table, including that `adjacent` questions get a short
   answer.
2. Approve the `scope` event in the wire contract (layer 4).
3. Approve or change the numbers: 40 turns per conversation, 60 per person per
   day, 3 unrelated turns in a row.
