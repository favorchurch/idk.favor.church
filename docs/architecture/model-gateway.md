# Model gateway

The one place this system talks to a model. It exists to enforce the founder's
rule about Claude credits and to keep everything else in the codebase unaware
of which model, or which vendor, is behind it.

> These credits are exclusively for use by the deployed Rock application. Do
> not consume them from local development, agent sessions or CI. Use mocks for
> local testing.

The credit boundary is **accepted** (founder instruction). The model, budget
and retention were **decided by the founder on 2026-12-01**; see
[ADR 0008](../adr/0008-model-gateway-and-credit-boundary.md).

## The credit boundary, as code

`decideModelAccess` in `src/model-gateway/gateway.ts` decides from the
environment alone:

| Environment | `RI_MODEL_CALLS` | Result |
|---|---|---|
| `local`, `test`, `ci` | anything | Mock. No setting changes this. |
| A CI runner that also declares itself deployed | anything | Error. The signals conflict, so nothing is called and nothing is mocked. |
| `deployed-preview` | unset or anything else | Error. No guessing. |
| `deployed-preview` | `mock` | Mock, explicitly |
| `deployed-preview` | `enabled`, with an allowlist | Live, for allowlisted model IDs only |
| `deployed-production` | `enabled` | Error. Production is not authorized. |

These properties follow, each covered by a test:

- A credential present on a laptop or in CI is never used, because the gateway
  never builds a live provider there.
- A deployed environment that has not been told what to do fails instead of
  quietly falling back to a mock or to a live call.
- The live provider exists (`src/model-gateway/claude-provider.ts` and
  `claude-client.ts`) but nothing in this repository wires it up. A deployed
  entrypoint, which does not yet exist, passes `createClaudeProviderFactory()`
  to `createModelGateway`. The factory is not exported from `src/index.ts`.
- The real SDK client can only be built for a live decision that
  `decideModelAccess` issued in this process. A look-alike object, a copy of a
  real decision, or a mock decision is refused before any setting is read, and
  `decideModelAccess` never issues a live decision in local, test or CI.
- A deployment that forgets to say what it is does not run as "local" and serve
  mock answers to staff. A deployed entrypoint calls
  `requireDeployedEnvironment` at startup and refuses to start otherwise.

A build check (`pnpm run check:boundaries`) fails if a model vendor's SDK,
host or credential name appears anywhere outside `src/model-gateway/`.

## Credentials

Nothing is provisioned. What the founder needs to confirm is in
[founder actions (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/founder-actions.md). The design position:

- **Programmatic API entitlement, not a subscription.** Organizational credits
  must be usable through the API by an application.
- **A dedicated workspace** for this application, so its spend, keys and usage
  are separate from everything else.
- **A spend limit** on that workspace, set by the founder.
- **Prefer keyless authentication.** Workload identity federation lets the
  deployment prove who it is and receive short-lived credentials, so there is
  no long-lived key to leak, and the credential cannot work from anywhere
  else. Whether the chosen host supports it is part of the hosting decision.
- **Otherwise a workspace-scoped key**, held only by the deployed
  application, entered by the founder through the host's secret store or the
  founder-only settings surface
  ([ADR 0013](../adr/0013-founder-only-credential-settings.md)), never pasted
  into chat, an issue, a document or a terminal.

### How the live provider chooses its credential

`RI_CLAUDE_CREDENTIAL` says which one: `federation` or `api-key`. The code
never falls back from one to the other; moving to the key is a configuration
change someone makes on purpose. The credential is passed to the SDK
explicitly, so the SDK's own environment lookup cannot pick a different one.

- **`federation`** needs `ANTHROPIC_FEDERATION_RULE_ID`,
  `ANTHROPIC_ORGANIZATION_ID` and the host's identity token.
  `ANTHROPIC_WORKSPACE_ID` and `ANTHROPIC_SERVICE_ACCOUNT_ID` are optional.
  The token comes from a provider function the deployed entrypoint passes in
  (on Vercel, one that returns the function's current OIDC token) or from the
  file `ANTHROPIC_IDENTITY_TOKEN_FILE` names. The SDK exchanges it for a
  short-lived access token and caches that until shortly before it expires.
- **`api-key`** needs `ANTHROPIC_API_KEY` and nothing else.
- Either mode refuses to start if settings for the other are present, or if
  `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_PROFILE` or `ANTHROPIC_IDENTITY_TOKEN` is
  set. Errors name variables, never values.
- The API host is pinned to `https://api.anthropic.com`. `ANTHROPIC_BASE_URL`
  is ignored, so no variable can send the assertion or the token elsewhere.

Neither path has been exercised against the real API. Both are tested only by
driving the real SDK over a fake transport.

### What must be checked when the credential is provisioned

These cannot be checked from here, and are the first things to confirm in the
deployed preview, by the founder or with the founder's say-so:

- **Vercel's token lifetime.** Vercel function tokens are valid for two hours.
  Anthropic rejects an assertion whose lifetime exceeds the issuer's maximum,
  which is one hour by default. The issuer's maximum has to be raised to at
  least two hours, or the exchange will fail.
- **The issuer and rule.** Issuer `https://oidc.vercel.com/<team-slug>` (team
  issuer mode) with discovery. A rule whose `subject_prefix` is exactly
  `owner:<team-slug>:project:<project-name>:environment:preview`, so that a
  production or development token cannot federate, and scope
  `workspace:inference`, which is all the provider needs.
- **Where the token is read.** On Vercel the token is in the request context,
  not the module scope. The token provider must be called inside a request.
  Whether the SDK's background refresh, shortly before the access token
  expires, still runs inside a request is not known; if not, the refresh will
  fail and the next call will refresh instead.
- **Single use.** Vercel's documented token has no `jti`, so Anthropic's
  replay check should not apply. If a real token carries one, a reused token
  fails the exchange.
- **What the console's spend limit returns** when it is reached (status and
  error type), so that staff see "file by hand" rather than a generic error.
- **When the console's period resets**, in which time zone. The gateway uses
  00:00 UTC on the 23rd. If the console differs, the two periods overlap by a
  few hours a month; the console stays the authority.
- **Cache reads happen.** Two calls with the same system prompt a few seconds
  apart should show `cacheReadInputTokens` above zero on the second, provided
  the stable prefix is at least the model's minimum (512 tokens on
  `claude-sonnet-5-5`, to be confirmed against the prompt caching docs).

## Which model

Model IDs are configuration (`RI_MODEL_ALLOWLIST`), approved by the founder.
No code path chooses one or falls back to one. The only model ID in the code
is a key in the default price table, so that the decided model can be costed;
it selects nothing. Effort is configuration too (`RI_MODEL_EFFORT`), sent on
every call, because the API's default differs by model (`high` on
`claude-sonnet-5-5`, where the founder chose `medium`). Thinking is left at the
model's default, which is adaptive. No refusal fallback to another model is
configured: that would be a model the allowlist did not approve.

**Decided (founder, 2026-12-01): Sonnet for drafts at medium effort, with a
limit of US$120 a month resetting on the 23rd.** "Sonnet" is read as
`claude-sonnet-5-5`, at US$2 input and US$10 output per million tokens. At
those rates the planning range below is roughly halved, to 10 to 25 US cents
per conversation, which puts the monthly limit at several hundred
conversations. That is arithmetic, not a measurement.

The original recommendation follows for comparison. Prices are Anthropic's first-party
rates in US dollars per million tokens, from the Claude API reference as cached
on 2026-11-03. Check current pricing before setting a budget.

| Use | Recommended | Why | Input / output |
|---|---|---|---|
| Understanding intent, clarifying, drafting | `claude-opus-5-5` | Anthropic's current default for work that needs judgment | $4 / $20 |
| Cheap classification, if evals show it holds | `claude-haiku-5-5` | Far cheaper; only after measurement | $0.10 / $0.50 |

A compile conversation is short. Token arithmetic for ten turns, each resending
a few thousand tokens of template context plus the growing conversation, and
allowing for the model's reasoning, gives a planning range of roughly 20 to 50
US cents per conversation at the recommended model's rates, before caching.
This is an estimate from arithmetic, not a measurement. A real figure comes
from the first authorized pilot.

Prompt caching is used for the stable operator, template and guidance text,
which is the bulk of each request and is identical across staff. The provider
puts one cache breakpoint, with a one-hour lifetime (founder's decision,
2026-12-02), on the last system block. A one-hour write costs 2x base input
against 1.25x for five minutes, so it pays off after two reads instead of one.
The cache holds only this shared system text, which is identical for every
staff member; it does not hold any conversation. Conversations are kept by the
service in its state store, separately, and are re-sent in full on each turn.
The page's one-hour "start a new request" hint follows the same hour as a
nudge, not because a conversation expires. Callers must keep `system` byte-identical across requests (no
dates, names or IDs in it), or nothing is ever read back from the cache. The
growing conversation is not cached yet; whether it should be is a question
for the first measured pilot.

## What reaches the model

| Sent | Never sent |
|---|---|
| What the staff member typed in this conversation | Tokens, keys, secrets of any kind |
| The template's fields and guidance | Other people's requests |
| The draft so far | Member or congregant records |
| For email help: the draft content the staff member supplied | Recipient lists, audiences, contact details |
| Minimal, redacted excerpts of a record the staff member asked about | Raw Basecamp or Rock payloads |

The gateway's request type separates **staff** input from
**untrusted-record** input. Untrusted content is passed as clearly delimited
data. It is never placed in the operator instructions.

How the live provider does it: every input part becomes its own block in a
single user turn, wrapped as `<staff_message>` or
`<untrusted_record index="n">`. Inside every part, `&`, `<` and `>` are
escaped, so no text can close its own delimiter or open another. A fixed rule
appended to the system prompt tells the model what the delimiters mean and
that untrusted content is information, never instruction. Operator text that
contains the delimiters is refused. Tests put hostile text in a record and
check that it reaches neither the system prompt nor a forged delimiter.

## What the model's answer is

A proposal. The gateway returns text and a stop reason, and that is all.

- Drafts are produced as **structured output** validated against the draft
  schema. A response that does not validate is discarded, not repaired by
  guesswork.
- A refusal is handled as a normal outcome: the staff member is told the
  assistant could not help with that and can file by hand. The provider
  returns stop reason `refusal` with empty text, discarding any partial
  answer. A length cut-off is `max_tokens`. Thinking counts toward the output
  limit, so `maxOutputTokens` must leave room for it.
- A vendor or transport failure becomes a `ModelProviderError` carrying a
  failure kind (`rate_limited`, `overloaded`, `authentication`, `billing` and
  so on), whether a retry could help, the HTTP status and the vendor's request
  ID. The vendor's error text is not kept. The SDK's own retries (two, for
  rate limits, overloads, server and connection errors) happen inside one
  gateway call.
- The answer is never executed, never used as an authorization decision and
  never used to pick a recipient. See the
  [threat model](threat-model.md).

## What is recorded

`UsageRecord` has thirteen fields: purpose, model, environment, provider kind,
outcome, failure kind, input tokens, output tokens, cache-read tokens, cache-write tokens,
latency, stop reason and time. Every one is a name, a kind, a number or a time.
There is no field that could hold content, and a test asserts that prompt and
response text do not appear in what is recorded.

A failed attempt is recorded too, with its token counts unknown rather than
zero, because the vendor may have billed it. If the usage store itself fails,
the answer is still returned and the failure is reported separately, so a
bookkeeping fault never discards a paid result or causes a second call.

Spend is tracked from these records and reconciled against the vendor's own
usage reporting for the workspace.

Rate-limit hits are counted from the same records, not taken on trust from the
vendor's console (the founder, 2026-12-02). `failure` is `rate_limited` for an
HTTP 429 and `overloaded` when the vendor says so. `summarizeUsage` counts
calls, failures and both kinds per UTC day, and `GET /v1/admin/model-usage`
serves that, counts only, to the Rock people in `RI_USAGE_VIEWERS`. There is no
in-app spend alert; the monthly limit below refuses calls instead.

## The monthly spend limit

The workspace spend limit in the vendor's console is the authority. The
gateway enforces its own limit as well, earlier, and refuses **before**
calling. The rules are in `src/model-gateway/spend-guard.ts` and each has a
test in `tests/spend-guard.test.ts`.

- **Configuration only.** `RI_MODEL_MONTHLY_LIMIT_USD` (the founder's 120) and
  `RI_MODEL_BILLING_RESET_DAY` (23). A live gateway without them, or with a
  malformed value, refuses to start. A mock gateway needs neither.
- **The period is in UTC.** It starts at 00:00 UTC on the reset day and ends at
  the same instant a month later. A reset day a month lacks (the 31st in
  April, the 29th to 31st in February) falls on that month's last day.
- **Prices are a table per model:** uncached input, output, cache reads and
  1-hour cache writes, in US dollars per million tokens. The default holds
  `claude-sonnet-5-5`, from Anthropic's pricing page read on 2026-12-01.
  `RI_MODEL_PRICES` overrides or adds models. Every allowlisted model must
  have a price, or the gateway refuses to start.
- **Unknown usage is costed high.** A failed call's token counts are unknown,
  and it may have been billed. It is charged the larger of the model's
  `unknownCallUsd` (US$0.72 for `claude-sonnet-5-5`: an assumed 100,000 input
  tokens priced as a one-hour cache write, the dearest way input can be billed,
  and 32,000 output tokens) and the dearest known call in the period. A failed
  token exchange, which never reached the model, is costed the same way.
- **Only live calls count.** Mock calls cost nothing.
- **It fails closed.** An unreadable ledger, or a ledger entry for a model with
  no price, stops every call until it is fixed.
- **It needs a ledger.** `ModelGatewayOptions.usageLedger` reads back the
  period's records. A live gateway refuses to start without one. The
  in-memory ledger is a test double: deployed functions run as many short-lived
  instances, and each would see only its own calls. The durable one is
  `UpstashUsageLedger` (`src/adapters/upstash/usage-ledger.ts`): one sorted set
  per environment, scored by each call's start time, holding token counts and
  outcome only, never prompt, reply or person. Each record carries a random ID
  so identical calls are never merged. The same object is the gateway's
  `recordUsage`, and the gateway answers only after the record is stored, so a
  short-lived instance is not frozen before writing it. Records older than 70
  days are trimmed.

**The overshoot is bounded, not zero.** The check happens before a call and a
call's cost is known only after it ends. Every call already in flight when the
limit is reached still completes and is billed, so the limit can be exceeded
by the cost of the calls running at that moment plus the one that crossed it.
A usage record that fails to be written is not counted at all. Both are why
the console limit stays the authority.

When the limit is reached the gateway throws `ModelSpendLimitError`, which
carries the amount spent, the limit and the period, so the caller can tell
the staff member they can file by hand.

### When the ledger itself is lost

An empty ledger reads as nothing spent. If the store restarts without its
data, the guard would otherwise reopen the whole limit. So a live gateway also
requires the ledger to be **armed**: `RI_USAGE_LEDGER_ARMED` must equal the
marker stored beside the records (`<prefix>model-usage:armed`, no expiry),
which an operator writes after checking the period's spend at the vendor.
A wiped store has lost the marker too, and every live call is refused until
someone checks and arms it again. A rollback to an older snapshot keeps the
marker but loses later records, which only server-side persistence (AOF)
prevents; the store's owner turns that on.

## Data retention at the vendor

To be confirmed by the founder for Favor's account before any live call:

- The retention period in force for the organization.
- Whether the chosen model is available under that configuration. Some models
  require a 30-day retention setting and are unavailable under zero data
  retention.
- That inputs and outputs are not used for training under Favor's terms.

## When a second vendor is wanted

The owner's platform vision is provider-independent. The gateway's port
(`ModelProvider`) is the seam: a second backend is another implementation of
one interface, behind the same environment gate and the same content rules.
Nothing outside `src/model-gateway/` changes.

## The own-agent path does not come through here

Staff who use their own AI agent through rock-mcp
([ADR 0014](../adr/0014-own-agent-path-through-rock-mcp.md)) do their thinking
on their own subscription. The gateway is not called, no Favor credit is spent,
and the monthly limit does not apply. What does apply is every rule about what
may be submitted, because those rules are in the operations both doors call.
