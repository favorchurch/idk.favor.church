-- Ask lane (ADR 0019): what durable conversations, requests, delegated filing and the shared
-- model-spend latch need beyond 0004 and 0005. Additive only. PostgreSQL 17 compatible.
BEGIN;

-- A deleted conversation loses its messages, drafts and files at once. Its row stays, emptied and
-- hidden, only while something still points at it: purged file inventory, or a question the person
-- already sent to Bananabot (gap_receipts keeps a foreign key to it).
ALTER TABLE idk.conversations ADD COLUMN deleted_at timestamptz;

-- The draft's open questions, and the template-structure fingerprint it was built from (PR 43, D6):
-- a structural change to the template stops the draft instead of filing against a moved target.
ALTER TABLE idk.request_drafts
  ADD COLUMN unknowns jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(unknowns) = 'array'),
  ADD COLUMN template_source_fingerprint text NOT NULL DEFAULT '';

-- A person asked for a file to go now (removed it, or deleted its conversation). The purge job
-- finishes what the request could not, and records the verified cleanup.
ALTER TABLE idk.attachments ADD COLUMN delete_requested_at timestamptz;
CREATE INDEX attachments_delete_requested ON idk.attachments (delete_requested_at)
  WHERE cleanup_verified_at IS NULL AND delete_requested_at IS NOT NULL;

-- A delegated sign-in in progress. Single use, short lived, bound to the person who started it.
-- The PKCE verifier lives in the secret store; only its reference is here.
CREATE TABLE idk.delegated_grant_starts (
  state_hash text PRIMARY KEY CHECK (state_hash ~ '^[a-f0-9]{64}$'),
  owner_id text NOT NULL,
  provider text NOT NULL CHECK (provider IN ('basecamp')),
  verifier_ref text NOT NULL,
  return_path text NOT NULL CHECK (return_path ~ '^/[^/]'),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '15 minutes')
);
REVOKE ALL ON idk.delegated_grant_starts FROM PUBLIC;
ALTER TABLE idk.delegated_grant_starts ENABLE ROW LEVEL SECURITY;
ALTER TABLE idk.delegated_grant_starts FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'idk_app') THEN
    GRANT SELECT, INSERT, DELETE ON idk.delegated_grant_starts TO idk_app;
    CREATE POLICY own_rows ON idk.delegated_grant_starts TO idk_app
      USING (owner_id = idk.actor()) WITH CHECK (owner_id = idk.actor());

    -- The latch. The interactive runtime may engage the 'model-calls' switch (a ledger that failed,
    -- or is not armed), and can never release it: releasing is an operator's act, as `system`.
    GRANT INSERT, UPDATE ON idk.kill_switches TO idk_app;
    CREATE POLICY trip_model_calls ON idk.kill_switches FOR INSERT TO idk_app
      WITH CHECK (name = 'model-calls' AND engaged);
    CREATE POLICY trip_model_calls_again ON idk.kill_switches FOR UPDATE TO idk_app
      USING (name = 'model-calls') WITH CHECK (name = 'model-calls' AND engaged);
  END IF;
END $$;

COMMIT;
