# Runbook: Bananabot's queue, outbox and control plane

The steward parts of idk's operations. Nothing here is deployed yet; this is how it is meant to be
run once `createSteward` is composed (docs/architecture/idk-steward.md).

## Scheduled batches

Vercel Cron calls `GET /internal/jobs/run?kind=<kind>` with `Authorization: Bearer <CRON_SECRET>`;
set the project's `CRON_SECRET` to the same value as `IDK_CRON_SECRET`. Proposed schedule
(Vercel Hobby allows daily only; Pro allows minutes):

| Kind | Every (as in `vercel.json`) | Bounded to |
|---|---|---|
| `gap.follow-up` | 5 minutes | 10 jobs |
| `steward.outbox` | 15 minutes | 10 items |
| `attachments.purge` | 1 day | not registered as a batch yet: answers 404 |
| `steward.freshness-scan` | 1 day (not in `vercel.json`) | 50 articles |

Vercel runs crons on production deployments only.

A call answers `{ kind, result }` with counts only. `503 not_configured` means the secret is unset.

## Health

`GET /v1/steward/health` with a worker credential holding `health:read`:

- `jobs[]`: per kind, `queued`, `running`, `dead`, `lagSeconds` (age of the oldest due job). Lag
  growing on `gap.follow-up` means cron is not running.
- `deadLetters`: jobs that used up their attempts or failed for good. Look at `last_error` in
  `idk.jobs`; fix the cause; requeue by hand (`state = 'queued', attempts = 0`) only if it is safe
  to run again.
- `outbox[]`: by kind and state. `pending` with `delivery-disabled` is expected while delivery is
  off. `uncertain` needs a person: check the destination for the item (Basecamp list, chat space)
  and set `delivered` with its reference, or `pending` to send again, never both.
- `killSwitches[]`.

## Kill switch

See `steward/procedures/incident-and-kill-switch.md` in the private repository `favorchurch/b3-private`. Engaging `steward` stops Bananabot's writes and
the outbox at once, on every instance (one row every instance reads).

## Turning delivery on (needs Marco's say-so first)

1. Marco decides where work items go and which chat space gets notices (decisions 2 and 3 in the
   architecture document).
2. Set the destination names in the secret store and on the preview target only.
3. Compose the adapters in `api/` with `fetch` as the transport, and set `IDK_STEWARD_DELIVERY=enabled`.
4. Watch the first delivery in `outbox[]`. Pending items queued while delivery was off are sent then:
   review them (`SELECT kind, payload FROM idk.steward_outbox WHERE state = 'pending'`) before enabling.

## Restore and restart

Work survives a restart: jobs and outbox items are rows. A runner that died leaves a lease that
expires in 5 minutes; the next lease gets a new fence and the old runner's late write is refused.
Recovery of the `idk` schema itself is a logical restore (db/README.md), never a whole-project restore.
