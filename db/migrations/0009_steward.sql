-- Stewardship runtime (ADR 0019 sections 5 and 9): what the job queue, the gap intake, the outbox
-- and B3 activity need beyond 0004 and 0005. Forward-only; 0001 to 0005 are not edited.
-- Synthetic data only in tests.
BEGIN;

-- ---------------------------------------------------------------- the job queue
-- A job can be cancelled: taking a question back stops every job about it, and nothing about it
-- runs afterwards. Cancelled is terminal, like done and dead.
ALTER TABLE idk.jobs DROP CONSTRAINT jobs_state_check;
ALTER TABLE idk.jobs ADD CONSTRAINT jobs_state_check
  CHECK (state IN ('queued', 'running', 'done', 'failed', 'dead', 'cancelled'));
CREATE INDEX job_case ON idk.jobs ((payload->>'caseId')) WHERE state IN ('queued', 'running');

-- The asker may see and cancel jobs that carry their own identity (a question they sent, and the
-- follow-up to it), in the same transaction that takes the question back. Nothing else.
GRANT SELECT (id, kind, dedupe_key, state, payload, owner_kind, owner_id) ON idk.jobs TO idk_app;
GRANT UPDATE (state, lease_holder, lease_until, last_error, updated_at) ON idk.jobs TO idk_app;
CREATE POLICY own_jobs ON idk.jobs FOR SELECT TO idk_app
  USING (owner_kind = 'person' AND owner_id = idk.actor());
CREATE POLICY cancel_own ON idk.jobs FOR UPDATE TO idk_app
  USING (owner_kind = 'person' AND owner_id = idk.actor())
  WITH CHECK (owner_kind = 'person' AND owner_id = idk.actor() AND state = 'cancelled');

-- ---------------------------------------------------------------- the asker's receipt
-- The asker's own record of what they shared: how many messages, and the names of the files.
-- Bananabot is granted none of these columns (0005 grants it four named columns only).
ALTER TABLE idk.gap_receipts
  ADD COLUMN shared_messages integer NOT NULL DEFAULT 0 CHECK (shared_messages >= 0),
  ADD COLUMN shared_files text[] NOT NULL DEFAULT '{}';
CREATE INDEX gap_owner_sent ON idk.gap_receipts (owner_id, sent_at DESC);

-- ---------------------------------------------------------------- Bananabot's outbox
-- A delivery that is switched off stays pending and says why. One whose result is unknown is
-- 'uncertain' and is never retried by guessing. Cancelled when its question was taken back.
ALTER TABLE idk.steward_outbox
  ADD COLUMN state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'delivered', 'uncertain', 'cancelled', 'dead')),
  ADD COLUMN pending_reason text,
  ADD COLUMN payload jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(payload) = 'object'),
  ADD COLUMN gap_case_id uuid REFERENCES idk.gap_cases (id),
  ADD COLUMN last_error text,
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD CONSTRAINT outbox_delivered CHECK ((state = 'delivered') = (delivered_at IS NOT NULL));
CREATE INDEX outbox_due ON idk.steward_outbox (next_attempt_at) WHERE state = 'pending';

-- ---------------------------------------------------------------- B3 activity
-- 0002's watermark caps a live event at 5 seconds when published and 30 seconds otherwise; 0004
-- allowed ten minutes. The stricter cap wins (docs/design/b3-integration.md, section 7).
ALTER TABLE idk.activity_events ADD CONSTRAINT activity_expiry_cap
  CHECK (expires_at <= issued_at + CASE WHEN kind = 'published'
    THEN interval '5 seconds' ELSE interval '30 seconds' END);

COMMIT;
