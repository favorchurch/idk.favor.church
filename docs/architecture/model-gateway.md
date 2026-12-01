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

Three properties follow, each covered by a test:

- A credential present on a laptop or in CI is never used, because the gateway
  never builds a live provider there.
- A deployed environment that has not been told what to do fails instead of
  quietly falling back to a mock or to a live call.
- There is no live provider in this repository at all. One is injected by a
  deployed entrypoint that does not yet exist.
- A deployment that forgets to say what it is does not run as "local" and serve
  mock answers to staff. A deployed entrypoint calls
  `requireDeployedEnvironment` at startup and refuses to start otherwise.

A build check (`pnpm run check:boundaries`) fails if a model vendor's SDK,
host or credential name appears anywhere outside `src/model-gateway/`.

## Credentials

Nothing is provisioned. What the founder needs to confirm is in
[founder actions](../preflight/founder-actions.md). The design position:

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

## Which model

Model IDs are configuration (`RI_MODEL_ALLOWLIST`), approved by the founder.
Nothing in the code names one.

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

Prompt caching should be used for the stable template and guidance text, which
is the bulk of each request and is identical across staff.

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

## What the model's answer is

A proposal. The gateway returns text and a stop reason, and that is all.

- Drafts are produced as **structured output** validated against the draft
  schema. A response that does not validate is discarded, not repaired by
  guesswork.
- A refusal is handled as a normal outcome: the staff member is told the
  assistant could not help with that and can file by hand.
- The answer is never executed, never used as an authorization decision and
  never used to pick a recipient. See the
  [threat model](threat-model.md).

## What is recorded

`UsageRecord` has ten fields: purpose, model, environment, provider kind,
outcome, input tokens, output tokens, latency, stop reason and time. There is
no field that could hold content, and a test asserts that prompt and response
text do not appear in what is recorded.

A failed attempt is recorded too, with its token counts unknown rather than
zero, because the vendor may have billed it. If the usage store itself fails,
the answer is still returned and the failure is reported separately, so a
bookkeeping fault never discards a paid result or causes a second call.

Spend is tracked from these records and reconciled against the vendor's own
usage reporting for the workspace.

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
