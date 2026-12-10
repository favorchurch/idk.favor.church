> **Start here:** the v1 handover to Bananabot, [docs/handovers/2026-12-10-idk-v1-handover-to-bananabot.md](../docs/handovers/2026-12-10-idk-v1-handover-to-bananabot.md), maps everything idk has and what you inherit.

# Handover: Bananabot's tools in idk

For the next engineer on the steward lane, or for Bananabot itself.

## State on 2026-12-10

- Reconciled with founder decisions #57, #58, #59 and #64: Bananabot runs in Dots and owns its own
  work; idk provides tools and guardrails. Removed from active scope: the agent loop, leasing work
  to Bananabot, B3's Basecamp work items, notices to the founder, the sensitive-subject list and
  escalations through the control plane.
- Built and tested against synthetic data on an in-process database: the control plane
  ([API.md](API.md), version 1), the person's question intake with withdrawal and retention, the
  operator's view and answers (`/v1/admin/gaps`), follow-ups, the chat outbox, B3 activity, the
  source registry and the cron route.
- **Not running anywhere and not reachable from Dots.** There is no OAuth bridge, worker key,
  cron secret or chat webhook. Delivery is off.

## Before Bananabot can use it

1. A Dots-compatible credential path: the OAuth and MCP bridge in [API.md](API.md), "Connecting from
   Dots" (identity lane plus a small adapter).
2. The onboarding steps listed there, by Marco and Bananabot.
3. Composition: the chat channel and its spaces in `api/`, `IDK_CRON_SECRET`, and Vercel Cron
   entries for `gap.follow-up` and `steward.outbox`.

## Where to look when something is wrong

`GET /v1/steward/health`, then [procedures/incident-and-kill-switch.md](procedures/incident-and-kill-switch.md).
