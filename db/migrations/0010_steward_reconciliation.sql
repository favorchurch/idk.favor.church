-- Stewardship reconciled with the founder's decisions #57, #58, #59 and #64: Bananabot runs in
-- Dots and owns its own queues; idk keeps tools and guardrails. Forward-only; 0001 to 0009 are not
-- edited. Synthetic data only in tests.
BEGIN;

-- ---------------------------------------------------------------- what came of a question
-- Bananabot reports resolved (with an article), insufficient evidence or closed, and may say when
-- it expects to come back. The asker's receipt carries the same two facts.
ALTER TABLE idk.gap_cases
  ADD COLUMN resolution text CHECK (resolution IN ('resolved', 'insufficient-evidence', 'closed')),
  ADD COLUMN expected_by timestamptz;
ALTER TABLE idk.gap_receipts
  ADD COLUMN resolution text CHECK (resolution IN ('resolved', 'insufficient-evidence', 'closed')),
  ADD COLUMN expected_by timestamptz;

-- A submission is kept until the asker withdraws it (#58). Only a withdrawal, or a `closed`
-- resolution (the old "neither"), deletes it; insufficient evidence keeps it. 0004's rule that
-- every closed case is empty is replaced.
ALTER TABLE idk.gap_cases DROP CONSTRAINT gap_cases_check1;
ALTER TABLE idk.gap_cases
  ADD CONSTRAINT gap_case_withdrawn_empty CHECK (status <> 'withdrawn' OR payload IS NULL),
  ADD CONSTRAINT gap_case_closed_empty
    CHECK (status <> 'closed' OR payload IS NULL OR resolution = 'insufficient-evidence'),
  ADD CONSTRAINT gap_case_resolved_answered CHECK (resolution IS DISTINCT FROM 'resolved' OR status IN ('answered', 'withdrawn'));

-- B3 opens no Basecamp work items (#59). The value stays in the enums for compatibility; nothing
-- new may use it. NOT VALID: rows from before this migration are not rechecked.
ALTER TABLE idk.gap_cases ADD CONSTRAINT gap_case_no_work_items CHECK (status <> 'working') NOT VALID;
ALTER TABLE idk.gap_receipts ADD CONSTRAINT gap_receipt_no_work_items CHECK (status <> 'working') NOT VALID;
UPDATE idk.steward_work_items SET state = 'disabled' WHERE state IN ('proposed', 'opening');

-- Bananabot may set the two new facts on the receipt, and still reads nothing personal from it.
GRANT UPDATE (resolution, expected_by) ON idk.gap_receipts TO idk_worker;

-- ---------------------------------------------------------------- the outbox
-- Notices to the founder and Basecamp work items are retired. A Google Chat message is something
-- Bananabot may choose to send, to the asker or to a configured space; delivery stays off until
-- it is configured.
ALTER TABLE idk.steward_outbox DROP CONSTRAINT steward_outbox_kind_check;
ALTER TABLE idk.steward_outbox ADD CONSTRAINT steward_outbox_kind_check
  CHECK (kind IN ('knowledge-publication', 'steward-notice', 'steward-work-item', 'steward-chat'));
UPDATE idk.steward_outbox SET state = 'cancelled', pending_reason = 'retired by the founder''s decision'
  WHERE kind IN ('steward-notice', 'steward-work-item') AND state = 'pending';

-- ---------------------------------------------------------------- answers from an operator
-- Marco (any person with the `operate` capability) may add an answer to a question someone chose
-- to send. Bananabot reads it through its control plane. The asker has no grant at all: they see
-- an operator's words only if Bananabot publishes or follows up with them.
--
-- Operators reach this table through the service's operator scope: the `idk_worker` login with
-- the verified operator's person id as actor. The database cannot see capabilities, so the service
-- checks `operate` first; the policies below keep each actor to its own part.
CREATE TABLE idk.gap_answers (
  id uuid PRIMARY KEY,
  case_id uuid NOT NULL REFERENCES idk.gap_cases (id),
  contributor_id text NOT NULL CHECK (contributor_id LIKE 'person:%'),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 8000),
  links text[] NOT NULL DEFAULT '{}' CHECK (cardinality(links) <= 10),
  created_at timestamptz NOT NULL
);
CREATE INDEX gap_answers_case ON idk.gap_answers (case_id, created_at);
REVOKE ALL ON idk.gap_answers FROM PUBLIC;
ALTER TABLE idk.gap_answers ENABLE ROW LEVEL SECURITY;
-- Not forced: the owner's purge trigger below deletes answers when a case is emptied.
GRANT SELECT, INSERT ON idk.gap_answers TO idk_worker;
CREATE POLICY operator_adds ON idk.gap_answers FOR INSERT TO idk_worker
  WITH CHECK (contributor_id = idk.actor() AND idk.actor() LIKE 'person:%'
    AND EXISTS (SELECT 1 FROM idk.gap_cases c WHERE c.id = case_id AND c.cleared_at IS NULL));
CREATE POLICY steward_reads ON idk.gap_answers FOR SELECT TO idk_worker USING (true);

-- When a case is emptied (withdrawn, or closed), answers about it go too, whoever emptied it.
CREATE FUNCTION idk.purge_gap_answers() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, idk AS $$
BEGIN
  DELETE FROM idk.gap_answers WHERE case_id = NEW.id;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION idk.purge_gap_answers() FROM PUBLIC;
CREATE TRIGGER gap_case_emptied AFTER UPDATE OF cleared_at ON idk.gap_cases
  FOR EACH ROW WHEN (NEW.cleared_at IS NOT NULL AND OLD.cleared_at IS NULL)
  EXECUTE FUNCTION idk.purge_gap_answers();

-- Every admin read and write is audited as the person who made it.
CREATE POLICY operator_append ON idk.audit_log FOR INSERT TO idk_worker
  WITH CHECK (actor_kind = 'person' AND actor_id = idk.actor() AND action LIKE 'admin.%');

-- ---------------------------------------------------------------- the source registry
-- Bananabot owns the registry (#64). It may describe a source more fully than 0002's columns, and
-- every change says who made it and when. Sources are disabled, never deleted.
ALTER TABLE idk.source_registry
  ADD COLUMN details jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(details) = 'object'),
  ADD COLUMN updated_by text,
  ADD COLUMN updated_at timestamptz;

COMMIT;
