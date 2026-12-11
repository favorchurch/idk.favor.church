-- The scheduled-maintenance role (ADR 0019 "system" scope): attachment purge with crypto-shredding
-- and the key re-wrap job. It reads and rewrites ciphertext and expiry bookkeeping only; it holds
-- no person's identity and is never reachable from a request. Created NOLOGIN here; provisioning
-- gives it a login (db/README.md).
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'idk_system') THEN
    CREATE ROLE idk_system NOLOGIN NOINHERIT;
  END IF;
END $$;

GRANT USAGE ON SCHEMA idk TO idk_system;
GRANT EXECUTE ON FUNCTION idk.actor(), idk.audiences() TO idk_system;

-- Purge: expiry, shredding, removal of objects and of emptied conversations; drafts lose expired files.
GRANT SELECT, UPDATE ON idk.attachments, idk.request_drafts TO idk_system;
GRANT SELECT, DELETE ON idk.attachment_objects TO idk_system;
GRANT SELECT, DELETE ON idk.conversations TO idk_system;
GRANT SELECT ON idk.gap_receipts, idk.sealing_policy TO idk_system;
-- Re-wrap: ciphertext columns and key ids on every sealed table.
GRANT SELECT, UPDATE ON idk.messages, idk.conversations, idk.gap_receipts, idk.gap_cases, idk.gap_answers TO idk_system;
GRANT INSERT ON idk.audit_log TO idk_system;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['attachments', 'request_drafts', 'attachment_objects', 'conversations',
    'gap_receipts', 'messages', 'gap_cases', 'gap_answers']
  LOOP
    EXECUTE format('CREATE POLICY maintenance ON idk.%I TO idk_system USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
CREATE POLICY maintenance_append ON idk.audit_log FOR INSERT TO idk_system WITH CHECK (actor_kind = 'system');
DO $$
BEGIN
  -- sealing_policy may not force RLS (0013); give the read either way.
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid = 'idk.sealing_policy'::regclass AND relrowsecurity) THEN
    EXECUTE 'CREATE POLICY maintenance ON idk.sealing_policy FOR SELECT TO idk_system USING (true)';
  END IF;
END $$;

COMMIT;
