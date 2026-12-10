-- Organization analytics credential. It is distinct from the Messages API credential.
-- Only the dedicated analytics runtime can read ciphertext; operators read metadata only.
BEGIN;
CREATE TABLE idk.admin_credential (
  environment text PRIMARY KEY CHECK (environment IN ('preview', 'production')),
  api_key_enc bytea NOT NULL CHECK (octet_length(api_key_enc) BETWEEN 29 AND 4096),
  key_id text NOT NULL CHECK (key_id ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  set_at timestamptz NOT NULL,
  set_by text NOT NULL CHECK (set_by LIKE 'person:%')
);
REVOKE ALL ON idk.admin_credential FROM PUBLIC;
ALTER TABLE idk.admin_credential ENABLE ROW LEVEL SECURITY;
ALTER TABLE idk.admin_credential FORCE ROW LEVEL SECURITY;
GRANT SELECT (environment, api_key_enc, key_id) ON idk.admin_credential TO idk_app;
CREATE POLICY runtime_reads ON idk.admin_credential FOR SELECT TO idk_app
  USING (idk.actor() = 'service:admin-analytics');
GRANT SELECT (environment, set_at, set_by) ON idk.admin_credential TO idk_worker;
GRANT INSERT, DELETE ON idk.admin_credential TO idk_worker;
GRANT UPDATE (api_key_enc, key_id, set_at, set_by) ON idk.admin_credential TO idk_worker;
CREATE POLICY operator_reads ON idk.admin_credential FOR SELECT TO idk_worker
  USING (idk.actor() LIKE 'person:%');
CREATE POLICY operator_sets ON idk.admin_credential FOR INSERT TO idk_worker
  WITH CHECK (idk.actor() LIKE 'person:%' AND set_by = idk.actor());
CREATE POLICY operator_replaces ON idk.admin_credential FOR UPDATE TO idk_worker
  USING (idk.actor() LIKE 'person:%') WITH CHECK (idk.actor() LIKE 'person:%' AND set_by = idk.actor());
CREATE POLICY operator_clears ON idk.admin_credential FOR DELETE TO idk_worker
  USING (idk.actor() LIKE 'person:%');
GRANT SELECT ON idk.admin_credential TO idk_system;
GRANT UPDATE (api_key_enc, key_id) ON idk.admin_credential TO idk_system;
CREATE POLICY maintenance ON idk.admin_credential TO idk_system USING (true) WITH CHECK (true);

CREATE FUNCTION idk.audit_admin_credential() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, idk AS $$
DECLARE
  who text := coalesce(idk.actor(), 'system');
  kind text := CASE WHEN coalesce(idk.actor(), '') LIKE 'person:%' THEN 'person' ELSE 'system' END;
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id, detail)
    VALUES (now(), kind, who, 'model.admin-credential-cleared', 'model', OLD.environment, '{}');
    RETURN OLD;
  END IF;
  INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id, detail)
  VALUES (now(), kind, who, 'model.admin-credential-set', 'model', NEW.environment, '{}');
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION idk.audit_admin_credential() FROM PUBLIC;
CREATE TRIGGER audited AFTER INSERT OR DELETE ON idk.admin_credential
  FOR EACH ROW EXECUTE FUNCTION idk.audit_admin_credential();
CREATE TRIGGER audited_replace AFTER UPDATE ON idk.admin_credential
  FOR EACH ROW WHEN (idk.actor() LIKE 'person:%') EXECUTE FUNCTION idk.audit_admin_credential();
COMMIT;
