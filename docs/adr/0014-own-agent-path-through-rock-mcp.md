# ADR 0014: A second door: staff use their own agent through rock-mcp

Status: Accepted in part

**Accepted** (founder instruction, 2026-12-01): staff can use Request
Intelligence directly from their own AI agent, through rock-mcp. It is offered
as "Already subscribed? Use your own agent", it works with the harness they
already have (Claude, ChatGPT or Codex, Antigravity), and a prompt they copy
sets up the MCP connection. **Also accepted** (founder decisions, same day,
see Resolution): confirmation is required and happens with the person; access
is gated by rock-mcp; a Basecamp connection is required, through Favor's app
or the person's own harness; a downloadable page is the fallback.
**Proposed**: the rest.

Ratified by: [Decision: the own-agent path through rock-mcp: operations, confirmation and where the tools live](https://github.com/favorchurch/request-intelligence/issues/37)

## Context

The founder's words are in
[founder intent](../context/founder-intent.md), section 6.

Until now there was one way in: Ask Rock, a chat page in Rock, where Favor's
own model credits pay for the conversation. Some staff already pay for an AI
assistant and already work inside it. For them the page is a detour.

Read from `favorchurch/rock-mcp` on 2026-12-01: it is an MCP server on Vercel
with an HTTP endpoint, sign-in through Auth0 with dynamic client registration,
a Rock person resolved for every caller, and a rule that anything that writes
defaults to a dry run and needs an explicit commit with a reason. It belongs to
the Tech lead.

## Decision

1. **Two doors, one set of rules.** Ask Rock and the own-agent path call the
   same operations: see the request types; get one template's fields and
   guidance; check a draft; preview it; hand it to the requester to confirm;
   see my requests and what is waiting on me; set my notification preferences.
   Every rule lives in those operations. Neither door can skip one.
2. **Favor's model is not involved.** On this path the thinking is done by the
   staff member's own assistant, on their own subscription. The model gateway
   is not called and no Favor credit is spent. The credit boundary
   ([ADR 0008](0008-model-gateway-and-credit-boundary.md)) is untouched, and
   the monthly limit covers Ask Rock only.
3. **The agent is treated exactly as the model is.** It proposes; code decides.
   Nothing it sends is trusted: every draft is checked against the template,
   and it can never supply an attestation, choose a recipient or authorize
   anything.
4. **Confirmation stays with the person, outside the agent.** An agent cannot
   confirm on someone's behalf, because a harness can be set to approve its own
   tool calls. The agent prepares the draft and gets back a link. The person
   opens it in Rock, signed in as themselves, sees the exact content and
   confirms it there. Only then is the request filed. The founder confirmed
   this on 2026-12-01: "Confirmation needed".
5. **Identity is rock-mcp's.** The person signs in once, through the same
   Auth0 sign-on, and rock-mcp resolves their Rock person. How rock-mcp proves
   that person to this service is not designed yet.
6. **Nothing works without a Basecamp connection, and there are two.**
   Either the person links their Basecamp account to Favor's own assistant
   app, or their harness has its own Basecamp connector signed in as them. The
   first thing the agent does is check which one exists, and say so plainly if
   neither does. See Resolution for what differs between the two.
7. **The tools live in rock-mcp and stay thin.** Each one calls this service
   and holds no rule of its own. That is a change in the Tech lead's
   repository and needs his agreement. rock-mcp's own rule for writes, a dry
   run first, fits this design.
8. **The copy prompt carries no secret.** It tells the person's agent where
   rock-mcp is, how to connect to it in that harness and what to ask for.
   Sign-in does the rest. It lives on the Ask Rock page, under "Already
   subscribed? Use your own agent".
9. **Content returned to an agent is minimal and marked as data.** A request
   written by someone else can contain instructions aimed at an agent. The
   tools return only what that person may already see, as little of it as the
   task needs, labelled as content and not as instructions.

## What is not known

- **What a copy prompt can actually set up.** An agent that can edit its own
  configuration may be able to add the connection itself. A chat application
  usually needs the person to add it in settings, and then the prompt can only
  walk them through it. This differs by harness and has not been checked for
  any of the four named.
- **Whether each harness can connect at all,** and on which plans.
- **How the person's identity travels** from rock-mcp to this service.

## Resolution so far (2026-12-01)

The founder answered four of the open questions. His words are in
[founder intent](../context/founder-intent.md), section 6.

**Confirmation is required.** Point 4 stands. The founder asked for it to be
shown through design; a clickable prototype of the step is the next artifact,
and is [Prototype: the "Use your own agent" panel and its copy prompt](https://github.com/favorchurch/request-intelligence/issues/38).

**Any subscription is acceptable. The gate is rock-mcp, not this system.**
Someone who can reach rock-mcp is authorized; someone who cannot, is not. This
system does not judge the staff member's AI provider and does not add a second
gate. What remains true, and the page should say, is that on this path request
content goes to that provider under the staff member's own terms.

**A Basecamp connection is required, one of two kinds.**

| | Through Favor's assistant app | Through the person's own harness |
|---|---|---|
| What it is | The person links their Basecamp account once, on the Rock page | Their agent already has a Basecamp connector signed in as them |
| Who files the request | This system, as the person, after they confirm | Their agent, with its own connector |
| Can this system refuse an unconfirmed request? | **Yes.** Nothing is filed until the confirmation exists | **No.** The agent can write to Basecamp without asking this system |
| What this system does instead | | Prepares and checks the draft, takes the confirmation, hands back the exact confirmed content, and can compare what was filed against what was confirmed when the bridge sees it |

The second column is a real difference and is stated here so it is not
discovered later: with the person's own connector, confirmation is something
this system asks for and can check afterwards, but cannot enforce. The agent is
the person's own tool, acting with the person's own Basecamp access, which
they already had before this system existed.

**The readiness check.** Because nothing works without sign-in and a Basecamp
connection, the first operation says, in plain words, whether the person is
signed in to rock-mcp, whether their Basecamp account is linked to Favor's
app, and what to check in their own harness if it is not. The copy prompt
tells the agent to run it first and to stop there if it fails.

**A downloadable page is the fallback.** When filing is not possible, the
agent may offer the person the prepared request as a page to download and
file by hand. Whether to offer it is the agent's call. This system allows the
download for request content only: the person's own draft, in its template.
It is not a general export.

## Still open

- Which operations the agent gets in the first version
- With the Tech lead: that the tools live in rock-mcp, how rock-mcp proves the
  person to this service, and where the panel lives
- Whether this path comes before Ask Rock's own model
- What a copy prompt can set up in each harness, which is the research ticket

## Considered options

- **Ask Rock only.** Simpler, one surface to secure. Not what the founder
  asked for, and it makes staff who already have an assistant leave it.
- **This service as its own MCP server.** Avoids touching rock-mcp. Rejected
  for now: the founder named rock-mcp, staff would set up two connections, and
  sign-in would be built twice.
- **Let the agent confirm.** Fewer steps. Rejected: it removes the one human
  act that the submit rule depends on.
- **Put the rules in the rock-mcp tools.** Rejected. Two copies of the rules
  drift, and Ask Rock would no longer share them.

## Consequences

- The core needs an application layer that is neither a web page nor a model
  conversation, so both doors can call it. Ask Rock becomes one client of it.
- **This path needs no Claude credential.** It could be the first working way
  to compile a request, ahead of Ask Rock's own model, if the founder wants
  that order.
- The threat model gains an untrusted agent as a caller and a staff member's
  own provider as a place content can go.
- Work lands in three repositories: this one, rock-mcp, and rock-pages for the
  panel on the page.
- Nothing is built. Three tickets carry it.
