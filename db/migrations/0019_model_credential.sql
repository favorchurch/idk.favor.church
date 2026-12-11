-- Model settings (founder decision 2026-12-10: live answers are ratified). An operator types
-- Anthropic's API key into idk's own settings screen; idk keeps it sealed, and turns live answers
-- on or off. Forward-only; migrations 0001 to 0018 are not edited.
--
-- The key
--   * is sealed by the service under the environment key (IDK_DATA_KEYS), bound to this table, this
--     column and the environment, exactly like every other private value (0013). The database
--     holds ciphertext only;
--   * is written and cleared only by the operator path: idk_worker acting as a person (the same
--     path as the traced read, 0018). Bananabot's subject is not a person, so it can do neither;
--   * is read only by the runtime that answers a turn, as the service's own scope
--     ('service:model-credential', never a person). A person's own transaction as idk_app cannot
--     select it. The operator path cannot select it either: it is granted the metadata columns
--     only, so "is a key set, when, by whom" is answerable and the key is not;
--   * is never echoed: nothing here, and nothing in an audit row, holds any part of the key.
--
-- Live answers on or off is the existing 'model-calls' kill switch (0004, 0007):
--   * on      = the row exists and is not engaged (armed). The spend ledger reserves against it.
--   * off     = the row is removed (not armed). Turns are answered by the mock, as before.
--   * stopped = the row is engaged. idk's own latch (a ledger failure) puts it here, and it blocks
--               every turn, mock or live, until an operator checks spend and turns live on again.
-- Every change is an audit row written by the database in the same statement.
BEGIN;

CREATE TABLE idk.model_credential (
  environment text PRIMARY KEY CHECK (environment IN ('preview', 'production')),
  api_key_enc bytea NOT NULL CHECK (octet_length(api_key_enc) BETWEEN 29 AND 4096),
  key_id text NOT NULL CHECK (key_id ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  set_at timestamptz NOT NULL,
  set_by text NOT NULL CHECK (set_by LIKE 'person:%')
);
REVOKE ALL ON idk.model_credential FROM PUBLIC;
ALTER TABLE idk.model_credential ENABLE ROW LEVEL SECURITY;
ALTER TABLE idk.model_credential FORCE ROW LEVEL SECURITY;

-- The runtime that answers turns. Its own scope, not a person's.
GRANT SELECT (environment, api_key_enc, key_id) ON idk.model_credential TO idk_app;
CREATE POLICY runtime_reads ON idk.model_credential FOR SELECT TO idk_app
  USING (idk.actor() = 'service:model-credential');

-- The operator path: metadata to read, the key only to write or remove.
GRANT SELECT (environment, set_at, set_by) ON idk.model_credential TO idk_worker;
GRANT INSERT, DELETE ON idk.model_credential TO idk_worker;
GRANT UPDATE (api_key_enc, key_id, set_at, set_by) ON idk.model_credential TO idk_worker;
CREATE POLICY operator_reads ON idk.model_credential FOR SELECT TO idk_worker
  USING (idk.actor() LIKE 'person:%');
CREATE POLICY operator_sets ON idk.model_credential FOR INSERT TO idk_worker
  WITH CHECK (idk.actor() LIKE 'person:%' AND set_by = idk.actor());
CREATE POLICY operator_replaces ON idk.model_credential FOR UPDATE TO idk_worker
  USING (idk.actor() LIKE 'person:%')
  WITH CHECK (idk.actor() LIKE 'person:%' AND set_by = idk.actor());
CREATE POLICY operator_clears ON idk.model_credential FOR DELETE TO idk_worker
  USING (idk.actor() LIKE 'person:%');

-- Scheduled maintenance moves the key onto the active environment key without opening it.
GRANT SELECT ON idk.model_credential TO idk_system;
GRANT UPDATE (api_key_enc, key_id) ON idk.model_credential TO idk_system;
CREATE POLICY maintenance ON idk.model_credential TO idk_system USING (true) WITH CHECK (true);

-- ---------------------------------------------------------------- the switch, for the operator
-- 0005 gave idk_worker read-only access to the switches and 0007 let idk_app engage this one.
-- The operator path may now arm it, change it and remove it, as a person, and only this one.
GRANT INSERT, UPDATE, DELETE ON idk.kill_switches TO idk_worker;
CREATE POLICY operator_arms ON idk.kill_switches FOR INSERT TO idk_worker
  WITH CHECK (name = 'model-calls' AND idk.actor() LIKE 'person:%' AND set_by = idk.actor());
CREATE POLICY operator_changes ON idk.kill_switches FOR UPDATE TO idk_worker
  USING (name = 'model-calls' AND idk.actor() LIKE 'person:%')
  WITH CHECK (name = 'model-calls' AND idk.actor() LIKE 'person:%' AND set_by = idk.actor());
CREATE POLICY operator_disarms ON idk.kill_switches FOR DELETE TO idk_worker
  USING (name = 'model-calls' AND idk.actor() LIKE 'person:%');

-- ---------------------------------------------------------------- audit, by the database
CREATE FUNCTION idk.audit_model_credential() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, idk AS $$
DECLARE
  who text := coalesce(idk.actor(), 'system');
  kind text := CASE WHEN coalesce(idk.actor(), '') LIKE 'person:%' THEN 'person' ELSE 'system' END;
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id, detail)
    VALUES (now(), kind, who, 'model.credential-cleared', 'model', OLD.environment, '{}');
    RETURN OLD;
  END IF;
  INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id, detail)
  VALUES (now(), kind, who, 'model.credential-set', 'model', NEW.environment, '{}');
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION idk.audit_model_credential() FROM PUBLIC;
CREATE TRIGGER audited AFTER INSERT OR DELETE ON idk.model_credential
  FOR EACH ROW EXECUTE FUNCTION idk.audit_model_credential();
-- A replacement can share a timestamp with the last save. Rewrap only touches the ciphertext
-- and key id, so distinguish it by actor role, not timestamp or ciphertext equality.
CREATE TRIGGER audited_replace AFTER UPDATE ON idk.model_credential
  FOR EACH ROW WHEN (idk.actor() LIKE 'person:%') EXECUTE FUNCTION idk.audit_model_credential();

CREATE FUNCTION idk.audit_model_switch() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, idk AS $$
DECLARE
  who text := coalesce(idk.actor(), 'system');
  kind text := CASE WHEN coalesce(idk.actor(), '') LIKE 'person:%' THEN 'person' ELSE 'system' END;
  what text;
  why text := '';
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.name <> 'model-calls' THEN RETURN OLD; END IF;
    what := 'model.live-off';
  ELSE
    IF NEW.name <> 'model-calls' THEN RETURN NEW; END IF;
    IF TG_OP = 'INSERT' THEN
      what := CASE WHEN NEW.engaged THEN 'model.live-off' ELSE 'model.live-on' END;
    ELSIF OLD.engaged AND NOT NEW.engaged THEN
      what := 'model.live-on';
    ELSIF NOT OLD.engaged AND NEW.engaged THEN
      what := 'model.live-off';
    ELSE
      RETURN NEW;
    END IF;
    IF NEW.engaged THEN why := 'model switch engaged'; END IF;
  END IF;
  INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id, detail)
  VALUES (now(), kind, who, what, 'model', 'model-calls', jsonb_build_object('reason', why));
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION idk.audit_model_switch() FROM PUBLIC;
CREATE TRIGGER audited AFTER INSERT OR UPDATE OR DELETE ON idk.kill_switches
  FOR EACH ROW EXECUTE FUNCTION idk.audit_model_switch();

COMMIT;
