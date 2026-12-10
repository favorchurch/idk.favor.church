BEGIN;
ALTER TABLE idk.delegated_grant_starts DROP CONSTRAINT delegated_grant_starts_return_path_check;
ALTER TABLE idk.delegated_grant_starts ADD CHECK (return_path ~ '^/([^/]|$)');
GRANT SELECT (expires_at), DELETE ON idk.delegated_grant_starts TO idk_system;
CREATE POLICY expire_select ON idk.delegated_grant_starts FOR SELECT TO idk_system USING (expires_at <= now());
CREATE POLICY expire_delete ON idk.delegated_grant_starts FOR DELETE TO idk_system USING (expires_at <= now());
CREATE TABLE idk.delegated_secrets (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  value_enc bytea NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX delegated_secrets_expiry ON idk.delegated_secrets (expires_at);
ALTER TABLE idk.delegated_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE idk.delegated_secrets FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, DELETE ON idk.delegated_secrets TO idk_app;
CREATE POLICY own ON idk.delegated_secrets TO idk_app USING (owner_id = idk.actor())
  WITH CHECK (owner_id = idk.actor());
GRANT SELECT (expires_at), DELETE ON idk.delegated_secrets TO idk_system;
CREATE POLICY expire_select ON idk.delegated_secrets FOR SELECT TO idk_system USING (expires_at <= now());
CREATE POLICY expire_delete ON idk.delegated_secrets FOR DELETE TO idk_system USING (expires_at <= now());
COMMIT;
