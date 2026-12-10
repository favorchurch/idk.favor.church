# Handover: Bananabot's environment

For the next operator of Bananabot, or the next engineer on the steward lane.

## State on 2026-12-10

- Built and tested against synthetic data on an in-process database: the job queue, the gap intake,
  the control plane, the outbox, B3 activity, the cron route and this folder's runtime client.
- **Not running anywhere.** No deployment composes these routes yet. No worker credential, cron
  secret, chat webhook or Basecamp grant exists. Delivery is off (`IDK_STEWARD_DELIVERY` unset).
- No model is wired to Bananabot. The loop in `runtime/` needs an agent supplied by a runtime that
  has not been chosen.

## Before Bananabot can run

1. Identity lane: issue the worker credential (scopes in docs/architecture/idk-steward.md) and
   provide `PersonAccessDirectory` for follow-ups.
2. Knowledge lane: provide `KnowledgePublisher`.
3. Composition: call `createSteward(...)` from `api/` with the database, the authenticator, the
   publisher and the directory; set `IDK_CRON_SECRET` and add the Vercel Cron entries.
4. Founder decisions listed in docs/architecture/idk-steward.md, "Waiting on Marco".

## Where to look when something is wrong

`GET /v1/steward/health`, then [procedures/incident-and-kill-switch.md](procedures/incident-and-kill-switch.md).
