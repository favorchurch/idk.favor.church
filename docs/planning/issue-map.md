# Issue map

How the work is planned, where each open decision lives, and what blocks what.
Generated from GitHub on 2026-12-01; GitHub is the truth and this page is a
convenience.

## The mechanism

Favor plans large efforts with **wayfinder**: one map issue, child tickets that
each resolve a decision, native "blocked by" relationships, and the undecided
remainder written on the map as fog. The skill lives in `favorchurch/rock-pages`
at `.agents/skills/wayfinder/`, and maps exist in rock-steward, rock-pages and
rock-dashboards.

Three consequences for reading this page:

- **Tickets are decisions, not build slices.** Build issues are filed only when
  the decisions they rest on are made. The first four were filed on 2026-12-01.
- **The frontier** is every open ticket that nothing blocks and nobody has
  claimed. That is what can be picked up now.
- **Fog** is in-scope work that cannot yet be stated sharply. It is written on
  the map, not turned into speculative tickets.

**The map:** [Wayfinder: Request Intelligence, from foundations to two pilots](https://github.com/favorchurch/request-intelligence/issues/1) (#1)

**How this was charted.** From the founder's written intent on 2026-12-01. The
wayfinder skills are not installed in the charting harness, so the skill text was
followed by hand. The live grilling conversation with the founder did not happen,
and no research sub-agents were started. The first session on each decision
ticket is that conversation.

## Status after the founder's decisions (2026-12-01)

The founder recorded decisions in [founder actions](../preflight/founder-actions.md)
after the map was charted. The tables further down show the map as charted;
this section is what changed.

**Closed, with the answer**

| # | Ticket | Answer |
|---:|---|---|
| 2 | [Decision: runtime, hosting and environments for the service](https://github.com/favorchurch/request-intelligence/issues/2) | Vercel, in the shape `rock-mcp` uses; Upstash Redis for state |
| 3 | [Decision: staff sign-in, session and ownership of the Ask Rock page](https://github.com/favorchurch/request-intelligence/issues/3) | Auth0, resolving to a Rock person; page shell read as living in `rock-pages` |
| 5 | [Research: Claude API entitlement, workspace, spend limit, retention and keyless auth](https://github.com/favorchurch/request-intelligence/issues/5) | Console API credits, confirmed by the founder; 30-day retention; federation preferred |
| 6 | [Decision: model, budget, data handling and retention policy](https://github.com/favorchurch/request-intelligence/issues/6) | Sonnet at medium effort; US$120 a month, resetting on the 23rd; 30 days |
| 7 | [Decision: review, CI and access settings for this repository](https://github.com/favorchurch/request-intelligence/issues/7) | No approvals; local checks; both founder accounts as code owners |

**Partly answered, still open**

| # | Ticket | Answered | Still open |
|---:|---|---|---|
| 14 | [Decision: notification policy and the pilot cohort](https://github.com/favorchurch/request-intelligence/issues/14) | Opt-in | The cohort |
| 15 | [Decision: Awaiting Reply, completion and QA evidence](https://github.com/favorchurch/request-intelligence/issues/15) | Option B: a mention of the requester on an open request. Department Heads do QA | Which request types need QA, and the evidence |
| 13 | [Decision: the bridge's Basecamp identity and who owns the webhook](https://github.com/favorchurch/request-intelligence/issues/13) | No existing integration to reuse | The identity itself |

**New**

| # | Ticket | Kind | Milestone | Rests on |
|---:|---|---|---|---|
| 25 | [Decision: founder-only settings for bot credentials](https://github.com/favorchurch/request-intelligence/issues/25) | Decision, with the founder | M0 | Founder instruction |
| 26 | [Build: service shell for Vercel, with a health path, the environment gate and a state store](https://github.com/favorchurch/request-intelligence/issues/26) | Build | M0 | #2 |
| 27 | [Build: live Claude provider for the model gateway, with the monthly spend limit](https://github.com/favorchurch/request-intelligence/issues/27) | Build | M0 | #6 |
| 28 | [Build: Auth0 session verification that resolves to a Rock person](https://github.com/favorchurch/request-intelligence/issues/28) | Build | M0 | #3 |
| 29 | [Build: notification engine, from a fresh read to a delivery through ports](https://github.com/favorchurch/request-intelligence/issues/29) | Build | M1 | #14 and #15, as far as answered |

These are the first build issues. Each rests only on decisions that are made,
and none needs a credential, a deployment or a call to another system.

**Added with the founder's own-agent requirement (2026-12-01)**

| # | Ticket | Kind | Milestone | Blocked by |
|---:|---|---|---|---|
| 36 | [Research: connecting rock-mcp from Claude, ChatGPT and Codex, and Antigravity, and what a copy prompt can set up](https://github.com/favorchurch/request-intelligence/issues/36) | Research, agent alone | M2 | nothing |
| 37 | [Decision: the own-agent path through rock-mcp: operations, confirmation and where the tools live](https://github.com/favorchurch/request-intelligence/issues/37) | Decision, with the founder | M2 | nothing |
| 38 | [Prototype: the "Use your own agent" panel and its copy prompt](https://github.com/favorchurch/request-intelligence/issues/38) | Prototype, with the founder | M2 | #36, #37 |

**Unblocked by the closures:**
[Task: provision the deployed preview environment and its secret store](https://github.com/favorchurch/request-intelligence/issues/8).
It creates a project in Favor's Vercel team, so it waits for the founder's
go-ahead.

## Milestones

| Milestone | Outcome | Tickets |
|---|---|---:|
| [M0 · Foundations and preflight](https://github.com/favorchurch/request-intelligence/milestone/1) | Hosting, sign-in and model policy decided. The preview environment and the Claude credential provisioned by their owners. No product behaviour ships. | 8 |
| [M1 · Notification bridge pilot](https://github.com/favorchurch/request-intelligence/milestone/2) | The founder's first priority. Private Google Chat notices for the five things that concern a person in Basecamp, for a restricted cohort. | 10 |
| [M2 · Ask Rock compiler pilot](https://github.com/favorchurch/request-intelligence/milestone/3) | A chat page in Rock that turns intent into a complete request in the authoritative template, filed as the requester after confirmation. | 3 |
| [M3 · Authorized fulfillment](https://github.com/favorchurch/request-intelligence/milestone/4) | AI-assisted email and form help inside existing permissions, QA and approvals. Charted as fog apart from one research ticket. | 1 |
| [M4 · Future integrations](https://github.com/favorchurch/request-intelligence/milestone/5) | Explicitly shared intake, the engineering handoff, and the provider contract for a future platform. Fog only. | 0 |

Milestones have no dates. None has been committed.

## Tickets

### M0 · Foundations and preflight

| # | Ticket | Kind | Priority | Blocked by |
|---:|---|---|---|---|
| 2 | [Decision: runtime, hosting and environments for the service](https://github.com/favorchurch/request-intelligence/issues/2) | Decision, with the founder | P1 | nothing |
| 3 | [Decision: staff sign-in, session and ownership of the Ask Rock page](https://github.com/favorchurch/request-intelligence/issues/3) | Decision, with the founder | P1 | nothing |
| 4 | [Research: acting in Rock as the staff member, and a least-privilege service key](https://github.com/favorchurch/request-intelligence/issues/4) | Research, agent alone | P1 | nothing |
| 5 | [Research: Claude API entitlement, workspace, spend limit, retention and keyless auth](https://github.com/favorchurch/request-intelligence/issues/5) | Research, agent alone | P1 | nothing |
| 6 | [Decision: model, budget, data handling and retention policy](https://github.com/favorchurch/request-intelligence/issues/6) | Decision, with the founder | P1 | #5 |
| 7 | [Decision: review, CI and access settings for this repository](https://github.com/favorchurch/request-intelligence/issues/7) | Decision, with the founder | P2 | nothing |
| 8 | [Task: provision the deployed preview environment and its secret store](https://github.com/favorchurch/request-intelligence/issues/8) | Task | P1 | #2 |
| 9 | [Task: provision the Claude credential in the deployed preview environment](https://github.com/favorchurch/request-intelligence/issues/9) | Task | P1 | #6, #8 |

### M1 · Notification bridge pilot

| # | Ticket | Kind | Priority | Blocked by |
|---:|---|---|---|---|
| 10 | [Research: Basecamp events, mentions and list moves on a sandbox project](https://github.com/favorchurch/request-intelligence/issues/10) | Research, agent alone | P1 | nothing |
| 11 | [Research: Basecamp identities for a service: integration, scoped tokens and agents](https://github.com/favorchurch/request-intelligence/issues/11) | Research, agent alone | P1 | nothing |
| 12 | [Research: Google Chat direct-message reach, Workspace edition and other campuses](https://github.com/favorchurch/request-intelligence/issues/12) | Research, agent alone | P1 | nothing |
| 13 | [Decision: the bridge's Basecamp identity and who owns the webhook](https://github.com/favorchurch/request-intelligence/issues/13) | Decision, with the founder | P1 | #10, #11 |
| 14 | [Decision: notification policy and the pilot cohort](https://github.com/favorchurch/request-intelligence/issues/14) | Decision, with the founder | P1 | #10, #12 |
| 15 | [Decision: Awaiting Reply, completion and QA evidence](https://github.com/favorchurch/request-intelligence/issues/15) | Decision, with the founder | P1 | #10 |
| 16 | [Task: create the Google Chat app and get Workspace approval](https://github.com/favorchurch/request-intelligence/issues/16) | Task | P1 | #2, #12 |
| 17 | [Task: register the Basecamp integration and the bridge identity for preview](https://github.com/favorchurch/request-intelligence/issues/17) | Task | P1 | #8, #13 |
| 18 | [Prototype: the five notification messages](https://github.com/favorchurch/request-intelligence/issues/18) | Prototype, with the founder | P1 | nothing |
| 22 | [Decision: pilot measures and how the baseline is captured](https://github.com/favorchurch/request-intelligence/issues/22) | Decision, with the founder | P2 | nothing |

### M2 · Ask Rock compiler pilot

| # | Ticket | Kind | Priority | Blocked by |
|---:|---|---|---|---|
| 19 | [Decision: template registry ownership, review of changes and the first template](https://github.com/favorchurch/request-intelligence/issues/19) | Decision, with the founder | P2 | nothing |
| 20 | [Prototype: the Ask Rock conversation and draft review](https://github.com/favorchurch/request-intelligence/issues/20) | Prototype, with the founder | P2 | nothing |
| 21 | [Task: Auth0 application and host mapping for Ask Rock in preview](https://github.com/favorchurch/request-intelligence/issues/21) | Task | P2 | #3, #8 |

### M3 · Authorized fulfillment

| # | Ticket | Kind | Priority | Blocked by |
|---:|---|---|---|---|
| 23 | [Research: what email and form work staff can already do in Rock, and its approval gates](https://github.com/favorchurch/request-intelligence/issues/23) | Research, agent alone | P3 | nothing |

Priorities are proposals for the founder to confirm. No ticket is assigned to
anyone.

## What blocks what

**Foundations, the model credential and sign-in**

```mermaid
flowchart TB
    i5(["5 · Claude entitlement and keyless auth"])
    i2["2 · Hosting and environments"]
    i3["3 · Sign-in and page ownership"]
    i6["6 · Model, budget and data policy"]
    i8{{"8 · Provision preview environment"}}
    i9{{"9 · Provision Claude credential"}}
    i21{{"21 · Auth0 application for preview"}}
    i5 --> i6
    i2 --> i8
    i6 --> i9
    i8 --> i9
    i3 --> i21
    i8 --> i21
```

**Notification bridge**

```mermaid
flowchart TB
    i11(["11 · Basecamp service identities"])
    i10(["10 · Basecamp events on a sandbox"])
    i12(["12 · Google Chat reach"])
    i2["2 · Hosting and environments"]
    i13["13 · Bridge identity and webhook"]
    i15["15 · Awaiting Reply and QA evidence"]
    i14["14 · Notification policy and cohort"]
    i8{{"8 · Provision preview environment"}}
    i16{{"16 · Create Google Chat app"}}
    i17{{"17 · Register Basecamp integration"}}
    i2 --> i8
    i10 --> i13
    i11 --> i13
    i10 --> i14
    i12 --> i14
    i10 --> i15
    i2 --> i16
    i12 --> i16
    i8 --> i17
    i13 --> i17
```

Rounded boxes are research, hexagons are tasks, rectangles are decisions. An
arrow means "must close before". Numbers are issue numbers. Hosting and the
preview environment appear in both diagrams because both chains wait on them.

Not in the diagram, because nothing blocks them and they block nothing:
[Research: acting in Rock as the staff member, and a least-privilege service key](https://github.com/favorchurch/request-intelligence/issues/4), [Decision: review, CI and access settings for this repository](https://github.com/favorchurch/request-intelligence/issues/7), [Prototype: the five notification messages](https://github.com/favorchurch/request-intelligence/issues/18), [Decision: template registry ownership, review of changes and the first template](https://github.com/favorchurch/request-intelligence/issues/19), [Prototype: the Ask Rock conversation and draft review](https://github.com/favorchurch/request-intelligence/issues/20), [Decision: pilot measures and how the baseline is captured](https://github.com/favorchurch/request-intelligence/issues/22), [Research: what email and form work staff can already do in Rock, and its approval gates](https://github.com/favorchurch/request-intelligence/issues/23).

## The frontier as charted

As charted, before the founder's decisions. Tickets 2, 3, 5 and 7 in this table
are now closed; see the status section above.

| Ticket | Needs |
|---|---|
| [Decision: runtime, hosting and environments for the service](https://github.com/favorchurch/request-intelligence/issues/2) | The founder and the Tech lead |
| [Decision: staff sign-in, session and ownership of the Ask Rock page](https://github.com/favorchurch/request-intelligence/issues/3) | The founder and the Tech lead |
| [Research: acting in Rock as the staff member, and a least-privilege service key](https://github.com/favorchurch/request-intelligence/issues/4) | An agent session with the `rock-favor` skill; read-only on Rock Preview |
| [Research: Claude API entitlement, workspace, spend limit, retention and keyless auth](https://github.com/favorchurch/request-intelligence/issues/5) | Account facts from the founder; no model call |
| [Decision: review, CI and access settings for this repository](https://github.com/favorchurch/request-intelligence/issues/7) | The founder |
| [Research: Basecamp events, mentions and list moves on a sandbox project](https://github.com/favorchurch/request-intelligence/issues/10) | A sandbox Basecamp project and webhook, created by the founder |
| [Research: Basecamp identities for a service: integration, scoped tokens and agents](https://github.com/favorchurch/request-intelligence/issues/11) | An agent session; documentation only |
| [Research: Google Chat direct-message reach, Workspace edition and other campuses](https://github.com/favorchurch/request-intelligence/issues/12) | Facts from the Workspace administrator |
| [Prototype: the five notification messages](https://github.com/favorchurch/request-intelligence/issues/18) | The founder's reaction to drafts |
| [Decision: template registry ownership, review of changes and the first template](https://github.com/favorchurch/request-intelligence/issues/19) | The founder, the PM and the template owners |
| [Prototype: the Ask Rock conversation and draft review](https://github.com/favorchurch/request-intelligence/issues/20) | The founder's reaction to a prototype; no model call |
| [Decision: pilot measures and how the baseline is captured](https://github.com/favorchurch/request-intelligence/issues/22) | The founder |
| [Research: what email and form work staff can already do in Rock, and its approval gates](https://github.com/favorchurch/request-intelligence/issues/23) | An agent session with the `rock-favor` skill; read-only on Rock Preview |

**Suggested first three**, because the most hangs on them:
[Decision: runtime, hosting and environments for the service](https://github.com/favorchurch/request-intelligence/issues/2), [Research: Claude API entitlement, workspace, spend limit, retention and keyless auth](https://github.com/favorchurch/request-intelligence/issues/5) and [Research: Basecamp events, mentions and list moves on a sandbox project](https://github.com/favorchurch/request-intelligence/issues/10).

## Fog

Written in full on the map under "Not yet specified". In short:

- The build plans for each pilot
- Onboarding as one flow
- Requests filed for someone else
- Artifacts outside the to-do (the Google Doc, uploaded assets)
- Other campuses
- A daily triage view for the request processor
- Authorized fulfillment
- Explicitly shared intake
- Engineering handoff
- The provider contract for a future platform
- Answering questions about the SOP
- People who leave staff
- What a production release would need

## Out of scope

Also on the map. Replacing or restructuring Basecamp, a competing request
board, mirroring chat, autonomous or bulk sending, production writes, a second
engineering pipeline, features over member records, and building the unified
platform itself.

## How the handoff packet's candidates were used

The packet proposed eighteen epics (`RI-F01` to `RI-X03`). They were treated as
references, as instructed. Under wayfinder, an epic whose shape depends on an
open decision is fog, so:

| Packet candidate | Became |
|---|---|
| RI-F01 bootstrap | Done by the founding pull request |
| RI-F02 capability matrix | Done: the preflight evidence matrix. Open items became #10, #11, #12, #4, #5 |
| RI-F03 architecture, decisions, threat model | Done by the founding pull request. Ratification is #2, #3, #6 |
| RI-F04 template registry | #19; the build is fog |
| RI-N01 event ingestion | #10, #13; the build is fog |
| RI-N02 Chat identity and delivery | #12, #16; the build is fog |
| RI-N03 the notifications | #14, #15, #18; the build is fog |
| RI-C01 chat page and sign-in | #3, #21, #20; the build is fog |
| RI-C02 to RI-C04 the compiler | #19, #20; the build is fog |
| RI-E01 to RI-E03 email and forms | #23, #4; the rest is fog |
| RI-O01 daily triage briefing | Fog |
| RI-X01 to RI-X03 intake, handoff, adapters | Fog |
