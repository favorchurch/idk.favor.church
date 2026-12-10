# Ask Rock scope guardrails (proposal)

Status: **Decided** by the founder at Gate 2 on 2026-12-02, with the changes
recorded below. Layer 1 is built; layers 2 to 4 and 6 are not built yet.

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
| Unrelated | "Write my sermon intro", "What's the weather?" | Declines politely in one line, says other kinds of help are coming, and points to two places: using their own AI (the "Use your own AI" panel) and the Favor AI Guidelines page. No draft, no tool calls |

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
5. **Limits that bound the cost of misuse.** The founder deferred the three proposed limits below; see the decisions.
   - Each message is capped at 8,000 characters (exists today).
   - Up to 40 turns in a conversation (proposed, deferred).
   - Up to 60 turns per person per day (proposed, deferred).
   - After 3 unrelated turns in a row, that conversation's composer closes with
     "This conversation has gone off track. Start a new request when you're
     ready." (proposed, deferred).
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

## Founder's decisions (2026-12-02, Gate 2)

| Decision | Answer |
|---|---|
| Scope table | Approved with a change: the polite decline also points the person to using their own AI agent and to the Favor AI Guidelines page. The table above is updated. |
| `scope` event in the wire contract | Approved. |
| Limits (layer 5) | **Not now.** No turn limits per conversation or per day, and no closing a conversation after unrelated turns. The founder wants admin-side telemetry to see rate limiting and use, believes the Claude Console already gives it, and will revisit limits based on demand. The 8,000-character message cap and the US$120 monthly spend limit stay. |
| Gate 2 UI | Approved. |

On telemetry, what is known: every model call is already recorded by outcome
(`UsageRecord`, no content), and a rate-limit failure is its own failure kind,
so rate-limited turns can be counted from the service's records. Not verified:
whether the Claude Console shows how often the workspace hit a rate limit, as
opposed to usage and spend. Check that in the console before relying on it.
