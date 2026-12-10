# Operator procedure: incident and kill switch

The `steward` row in `idk.kill_switches` stops every control-plane write and the chat outbox. In
the composed application the identity lane also refuses Bananabot's credential while it is
engaged, so every control-plane call answers `401`. idk's own follow-up jobs keep running.

**Engage** (an operator with database access, never Bananabot itself):

```sql
INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at)
VALUES ('steward', true, '<why, in plain words>', '<operator id>', now())
ON CONFLICT (name) DO UPDATE SET engaged = true, reason = excluded.reason,
  set_by = excluded.set_by, set_at = excluded.set_at;
```

For a longer stop, also revoke the Dots plugin's OAuth grant or retire the worker key's `kid`.

**While engaged:** chat messages stay pending. People can still send questions; nothing is lost.

**Look at:** the audit log (`idk.audit_log`, actor `worker`), recent publications (`idk.revisions`,
`idk.publication_audit`), the outbox (`idk.steward_outbox`), and Dots' own activity view.

**Recover:** roll back any wrong publication (Bananabot can, through `/v1/steward/rollback`, once
re-enabled), reconcile `uncertain` outbox items against the chat space by hand (never resend
blindly), then disengage with `engaged = false` and a reason.
