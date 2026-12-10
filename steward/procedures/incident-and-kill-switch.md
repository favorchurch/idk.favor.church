# Procedure: incident and kill switch

The `steward` row in `idk.kill_switches` stops every control-plane write and the outbox. Reads and
`GET /v1/steward/health` keep working.

**Engage** (an operator with database access, never Bananabot itself):

```sql
INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at)
VALUES ('steward', true, '<why, in plain words>', '<operator id>', now())
ON CONFLICT (name) DO UPDATE SET engaged = true, reason = excluded.reason,
  set_by = excluded.set_by, set_at = excluded.set_at;
```

**While engaged:** Bananabot's runtime sees `503 switched_off` and stops. Leased jobs expire and are
leased again later with a new fence, so nothing half-done is completed by a stale holder. Outbox items
stay pending. Questions people send still queue; nothing is lost.

**Look at:** `GET /v1/steward/health` (queue depth, lag, dead letters, outbox states), the audit log
(`idk.audit_log`, actor `worker`), recent publications (`idk.revisions`, `idk.publication_audit`).

**Recover:** roll back any wrong publication ([rollback.md](rollback.md)), reconcile `uncertain`
outbox items against the destination by hand (never resend blindly), then disengage with
`engaged = false` and a reason.
