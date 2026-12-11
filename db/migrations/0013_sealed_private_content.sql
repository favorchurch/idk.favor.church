-- Private content is stored sealed (privacy audit option B, docs/architecture/idk-privacy-audit.md;
-- founder direction on #56: Supabase administrators must not be able to read private
-- conversations). The service encrypts in the application with AES-256-GCM under a fresh data key
-- per value, wrapped by the environment's key (`IDK_DATA_KEYS`, a Vercel Secret, never stored
-- here). This migration is the EXPAND step: sealed columns are added, the plaintext columns become
-- nullable, and a guard refuses plaintext in them while sealing is required. Forward-only; 0001 to
-- 0011 are not edited. Synthetic data only in tests.
--
-- Every sealed column holds one envelope (header length, wrapped data key, nonce, tag,
-- ciphertext). `key_id` names the oldest environment key the row's envelopes may still need; the
-- `data.rewrap` job moves rows to the active key without decrypting their content.
--
-- CONTRACT step (a later migration, once every environment runs code that reads sealed columns
-- only, which this release does): drop the plaintext columns (conversations.title, messages.body,
-- messages.detail, attachments.name, request_drafts.title/fields/unknowns, gap_receipts.question/
-- shared_files, gap_cases.payload, gap_answers.body), the `sealed_only` triggers, and
-- idk.refuse_plaintext(). Until then the plaintext columns stay, always NULL.
BEGIN;

-- ---------------------------------------------------------------- whether sealing is required
-- One row. Absent or unreadable is read as "required": the guard fails closed. Only the migrator
-- (or the system login) may change it, and turning it off is an incident, not a setting.
CREATE TABLE idk.sealing_policy (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  required boolean NOT NULL,
  reason text NOT NULL,
  set_by text NOT NULL,
  set_at timestamptz NOT NULL
);
REVOKE ALL ON idk.sealing_policy FROM PUBLIC;
-- Not forced: the guard below reads it as its owner. No runtime role has any grant on it.
ALTER TABLE idk.sealing_policy ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION idk.sealing_required() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, idk AS
  $$ SELECT coalesce((SELECT required FROM idk.sealing_policy WHERE singleton), true) $$;
REVOKE ALL ON FUNCTION idk.sealing_required() FROM PUBLIC;

-- A CHECK constraint cannot read the policy row (it must be immutable), so the rule "new rows
-- carry ciphertext while sealing is required" is a BEFORE trigger. The arguments name the
-- plaintext columns that must stay NULL. The error names the column, never a value.
CREATE FUNCTION idk.refuse_plaintext() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, idk AS $$
DECLARE
  row_value jsonb := to_jsonb(NEW);
  plaintext text;
BEGIN
  IF NOT idk.sealing_required() THEN RETURN NEW; END IF;
  FOREACH plaintext IN ARRAY TG_ARGV LOOP
    IF jsonb_typeof(row_value -> plaintext) IS DISTINCT FROM 'null' THEN
      RAISE EXCEPTION 'idk.%.% must be sealed: write %_enc instead', TG_TABLE_NAME, plaintext, plaintext
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION idk.refuse_plaintext() FROM PUBLIC;

-- ---------------------------------------------------------------- the sealed columns
ALTER TABLE idk.conversations
  ALTER COLUMN title DROP NOT NULL,
  ADD COLUMN title_enc bytea,
  ADD COLUMN key_id text CHECK (key_id ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  ADD CONSTRAINT conversation_sealed_keyed CHECK (title_enc IS NULL OR key_id IS NOT NULL);
-- A title can no longer be searched in the database: the owner's titles are opened and matched in
-- the application, titles only, as before.
DROP INDEX idk.conversation_title_search;

ALTER TABLE idk.messages
  ALTER COLUMN body DROP NOT NULL,
  ALTER COLUMN detail DROP NOT NULL,
  ALTER COLUMN detail DROP DEFAULT,
  ADD COLUMN body_enc bytea,
  ADD COLUMN detail_enc bytea,
  ADD COLUMN key_id text CHECK (key_id ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  ADD CONSTRAINT message_sealed_keyed CHECK ((body_enc IS NULL AND detail_enc IS NULL) OR key_id IS NOT NULL);

-- The bytes are sealed too: the object store holds the body, `bytes_header` holds the wrapped key.
-- Purge and removal null `bytes_header` first, so every copy of the object (store, cache, backup)
-- is unreadable from then on whatever happens to the object itself. `sha256` is now the digest of
-- the stored ciphertext, an integrity check that says nothing about the file.
ALTER TABLE idk.attachments
  ALTER COLUMN name DROP NOT NULL,
  ALTER COLUMN name DROP DEFAULT,
  ADD COLUMN name_enc bytea,
  ADD COLUMN bytes_header bytea,
  ADD COLUMN key_id text CHECK (key_id ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  ADD CONSTRAINT attachment_sealed_keyed CHECK ((name_enc IS NULL AND bytes_header IS NULL) OR key_id IS NOT NULL),
  ADD CONSTRAINT attachment_purged_shredded CHECK (state <> 'purged' OR bytes_header IS NULL);

ALTER TABLE idk.request_drafts
  ALTER COLUMN title DROP NOT NULL,
  ALTER COLUMN title DROP DEFAULT,
  ALTER COLUMN fields DROP NOT NULL,
  ALTER COLUMN fields DROP DEFAULT,
  ALTER COLUMN unknowns DROP NOT NULL,
  ALTER COLUMN unknowns DROP DEFAULT,
  ADD COLUMN title_enc bytea,
  ADD COLUMN fields_enc bytea,
  ADD COLUMN unknowns_enc bytea,
  ADD COLUMN key_id text CHECK (key_id ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  ADD CONSTRAINT draft_sealed_keyed
    CHECK ((title_enc IS NULL AND fields_enc IS NULL AND unknowns_enc IS NULL) OR key_id IS NOT NULL);

-- The asker's own copy of the question and the names of the files they shared. `shared_description`
-- is built from counts only ("a summary you approved, and no files") and stays in clear.
ALTER TABLE idk.gap_receipts
  ALTER COLUMN question DROP NOT NULL,
  ALTER COLUMN shared_files DROP NOT NULL,
  ALTER COLUMN shared_files DROP DEFAULT,
  ADD COLUMN question_enc bytea,
  ADD COLUMN shared_files_enc bytea,
  ADD COLUMN key_id text CHECK (key_id ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  ADD CONSTRAINT receipt_sealed_keyed CHECK ((question_enc IS NULL AND shared_files_enc IS NULL) OR key_id IS NOT NULL);

-- What the asker confirmed sending. Emptied (both forms) when taken back or closed.
ALTER TABLE idk.gap_cases
  ADD COLUMN payload_enc bytea,
  ADD COLUMN key_id text CHECK (key_id ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  ADD CONSTRAINT case_sealed_keyed CHECK (payload_enc IS NULL OR key_id IS NOT NULL),
  DROP CONSTRAINT gap_cases_check,
  ADD CONSTRAINT gap_case_content_cleared
    CHECK ((payload IS NULL AND payload_enc IS NULL) = (cleared_at IS NOT NULL)),
  DROP CONSTRAINT gap_case_withdrawn_empty,
  ADD CONSTRAINT gap_case_withdrawn_empty
    CHECK (status <> 'withdrawn' OR (payload IS NULL AND payload_enc IS NULL)),
  DROP CONSTRAINT gap_case_closed_empty,
  ADD CONSTRAINT gap_case_closed_empty
    CHECK (status <> 'closed' OR (payload IS NULL AND payload_enc IS NULL) OR resolution = 'insufficient-evidence');
-- The asker writes the sealed payload once and may empty it (0005 named the columns idk_app may set).
GRANT UPDATE (payload_enc, key_id) ON idk.gap_cases TO idk_app;

ALTER TABLE idk.gap_answers
  ALTER COLUMN body DROP NOT NULL,
  ADD COLUMN body_enc bytea,
  ADD COLUMN key_id text CHECK (key_id ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  ADD CONSTRAINT answer_sealed_keyed CHECK (body_enc IS NULL OR key_id IS NOT NULL),
  ADD CONSTRAINT answer_has_content CHECK (body IS NOT NULL OR body_enc IS NOT NULL);

-- The rewrap job finds rows still wrapped by a retired key without scanning content.
CREATE INDEX conversations_key ON idk.conversations (key_id);
CREATE INDEX messages_key ON idk.messages (key_id);
CREATE INDEX attachments_key ON idk.attachments (key_id);
CREATE INDEX request_drafts_key ON idk.request_drafts (key_id);
CREATE INDEX gap_receipts_key ON idk.gap_receipts (key_id);
CREATE INDEX gap_cases_key ON idk.gap_cases (key_id);
CREATE INDEX gap_answers_key ON idk.gap_answers (key_id);

-- ---------------------------------------------------------------- no plaintext from here on
-- Empty placeholders the old defaults wrote are not content.
UPDATE idk.conversations SET title = NULL WHERE title = '';
UPDATE idk.messages SET body = NULL WHERE body = '';
UPDATE idk.messages SET detail = NULL WHERE detail = '{}'::jsonb;
UPDATE idk.attachments SET name = NULL WHERE name = '';
UPDATE idk.request_drafts SET title = NULL WHERE title = '';
UPDATE idk.request_drafts SET fields = NULL WHERE fields = '[]'::jsonb;
UPDATE idk.request_drafts SET unknowns = NULL WHERE unknowns = '[]'::jsonb;
UPDATE idk.gap_receipts SET shared_files = NULL WHERE shared_files = '{}';

-- Nothing is deployed, so there is no plaintext to move. If this ever fires, stop: write and run a
-- backfill that seals the rows in the application, then apply this migration.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM idk.conversations WHERE title IS NOT NULL)
     OR EXISTS (SELECT 1 FROM idk.messages WHERE body IS NOT NULL OR detail IS NOT NULL)
     OR EXISTS (SELECT 1 FROM idk.attachments WHERE name IS NOT NULL)
     OR EXISTS (SELECT 1 FROM idk.request_drafts WHERE title IS NOT NULL OR fields IS NOT NULL OR unknowns IS NOT NULL)
     OR EXISTS (SELECT 1 FROM idk.gap_receipts WHERE question IS NOT NULL OR shared_files IS NOT NULL)
     OR EXISTS (SELECT 1 FROM idk.gap_cases WHERE payload IS NOT NULL)
     OR EXISTS (SELECT 1 FROM idk.gap_answers WHERE body IS NOT NULL) THEN
    RAISE EXCEPTION 'idk 0013: plaintext private rows exist. Seal them with a backfill before requiring sealing.';
  END IF;
END $$;

CREATE TRIGGER sealed_only BEFORE INSERT OR UPDATE ON idk.conversations
  FOR EACH ROW EXECUTE FUNCTION idk.refuse_plaintext('title');
CREATE TRIGGER sealed_only BEFORE INSERT OR UPDATE ON idk.messages
  FOR EACH ROW EXECUTE FUNCTION idk.refuse_plaintext('body', 'detail');
CREATE TRIGGER sealed_only BEFORE INSERT OR UPDATE ON idk.attachments
  FOR EACH ROW EXECUTE FUNCTION idk.refuse_plaintext('name');
CREATE TRIGGER sealed_only BEFORE INSERT OR UPDATE ON idk.request_drafts
  FOR EACH ROW EXECUTE FUNCTION idk.refuse_plaintext('title', 'fields', 'unknowns');
CREATE TRIGGER sealed_only BEFORE INSERT OR UPDATE ON idk.gap_receipts
  FOR EACH ROW EXECUTE FUNCTION idk.refuse_plaintext('question', 'shared_files');
CREATE TRIGGER sealed_only BEFORE INSERT OR UPDATE ON idk.gap_cases
  FOR EACH ROW EXECUTE FUNCTION idk.refuse_plaintext('payload');
CREATE TRIGGER sealed_only BEFORE INSERT OR UPDATE ON idk.gap_answers
  FOR EACH ROW EXECUTE FUNCTION idk.refuse_plaintext('body');

INSERT INTO idk.sealing_policy (required, reason, set_by, set_at)
VALUES (true, 'Private content is sealed in the application from the first deployment (#56).', 'migration 0013', now());

COMMIT;
