-- Shared usage state, separate from the Messages spend ledger. Never contains credentials.
BEGIN;
CREATE TABLE idk.usage_settings (
  environment text PRIMARY KEY CHECK (environment IN ('preview', 'production')),
  limit_usd numeric(14,4) NOT NULL DEFAULT 120 CHECK (limit_usd > 0),
  reset_day integer NOT NULL DEFAULT 23 CHECK (reset_day BETWEEN 1 AND 31),
  reset_hour integer NOT NULL DEFAULT 0 CHECK (reset_hour BETWEEN 0 AND 23),
  reset_minute integer NOT NULL DEFAULT 0 CHECK (reset_minute BETWEEN 0 AND 59)
);
CREATE TABLE idk.usage_cache (
  environment text PRIMARY KEY CHECK (environment IN ('preview', 'production')),
  period_start timestamptz NOT NULL,
  last_attempt timestamptz NOT NULL,
  refresh_claim uuid,
  updated_at timestamptz,
  spent_usd numeric(18,6),
  failed boolean NOT NULL DEFAULT false,
  CHECK (spent_usd IS NULL OR spent_usd >= 0),
  CHECK ((spent_usd IS NULL) = (updated_at IS NULL))
);
CREATE TABLE idk.provider_exhaustion (
  environment text PRIMARY KEY CHECK (environment IN ('preview', 'production')),
  period_start timestamptz NOT NULL,
  observed_at timestamptz NOT NULL
);
REVOKE ALL ON idk.usage_settings, idk.usage_cache, idk.provider_exhaustion FROM PUBLIC;
ALTER TABLE idk.usage_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE idk.usage_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE idk.usage_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE idk.usage_cache FORCE ROW LEVEL SECURITY;
ALTER TABLE idk.provider_exhaustion ENABLE ROW LEVEL SECURITY;
ALTER TABLE idk.provider_exhaustion FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON idk.usage_settings TO idk_worker;
CREATE POLICY operator_settings ON idk.usage_settings TO idk_worker
  USING (idk.actor() LIKE 'person:%') WITH CHECK (idk.actor() LIKE 'person:%');
GRANT SELECT ON idk.usage_settings TO idk_app;
CREATE POLICY runtime_settings ON idk.usage_settings FOR SELECT TO idk_app
  USING (idk.actor() IN ('service:admin-analytics', 'service:ask-spend'));
GRANT SELECT, INSERT, UPDATE, DELETE ON idk.usage_cache TO idk_app;
CREATE POLICY runtime_cache ON idk.usage_cache TO idk_app
  USING (idk.actor() = 'service:admin-analytics') WITH CHECK (idk.actor() = 'service:admin-analytics');
GRANT SELECT, UPDATE ON idk.usage_cache TO idk_worker;
CREATE POLICY operator_cache ON idk.usage_cache TO idk_worker
  USING (idk.actor() LIKE 'person:%') WITH CHECK (idk.actor() LIKE 'person:%');
GRANT SELECT, INSERT, UPDATE ON idk.provider_exhaustion TO idk_app;
CREATE POLICY runtime_exhaustion ON idk.provider_exhaustion TO idk_app
  USING (idk.actor() IN ('service:admin-analytics', 'service:model-credential'))
  WITH CHECK (idk.actor() IN ('service:admin-analytics', 'service:model-credential'));
GRANT SELECT, DELETE ON idk.provider_exhaustion TO idk_worker;
CREATE POLICY operator_exhaustion ON idk.provider_exhaustion TO idk_worker
  USING (idk.actor() LIKE 'person:%');
CREATE FUNCTION idk.audit_provider_exhaustion_clear() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, idk AS $$
BEGIN
  INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id, detail)
  VALUES (now(), 'person', idk.actor(), 'model.provider-exhaustion-cleared', 'model', OLD.environment, '{}');
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION idk.audit_provider_exhaustion_clear() FROM PUBLIC;
CREATE TRIGGER audited_clear AFTER DELETE ON idk.provider_exhaustion
  FOR EACH ROW EXECUTE FUNCTION idk.audit_provider_exhaustion_clear();
COMMIT;
