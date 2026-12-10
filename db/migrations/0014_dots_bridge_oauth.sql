-- The Dots bridge (docs/architecture/idk-dots-bridge.md): a minimal OAuth 2.1 authorization server
-- that lets Bananabot's dot reach idk's MCP endpoint, so the dot never holds a signing key.
-- Additive only. PostgreSQL 17 compatible.
--
-- - Nothing here is a credential: every code and token is stored as its SHA-256 hash (hex).
-- - Every row names its environment, and every lookup filters on it, so a preview token can never
--   be valid in production even if the two ever shared a database.
-- - Worker only. The interactive runtime (idk_app) has no grant on any of these tables. The
--   service reaches them on the worker login: as Bananabot's subject for token work, and as the
--   approving operator's person id for consent (the service has checked `operate` first; the row
--   policy below makes the grant row name that same actor as its approver).
-- - A grant is one consent: one client, one worker subject, an explicit scope list. Its codes and
--   tokens are its family; revoking the grant revokes them all (refresh reuse does exactly that).
BEGIN;

-- An authorization request waiting for an operator's decision. Single use, ten minutes.
CREATE TABLE idk.oauth_requests (
  id_hash text PRIMARY KEY CHECK (id_hash ~ '^[a-f0-9]{64}$'),
  environment text NOT NULL CHECK (environment IN ('preview', 'production')),
  client_id text NOT NULL CHECK (length(client_id) BETWEEN 1 AND 500),
  client_name text NOT NULL CHECK (length(client_name) BETWEEN 1 AND 200),
  redirect_uri text NOT NULL CHECK (length(redirect_uri) BETWEEN 1 AND 500),
  code_challenge text NOT NULL CHECK (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  state text CHECK (state IS NULL OR length(state) <= 500),
  resource text NOT NULL CHECK (length(resource) BETWEEN 1 AND 500),
  scopes text[] NOT NULL,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  decided_at timestamptz,
  decided_by text CHECK (decided_by IS NULL OR decided_by LIKE 'person:%'),
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '15 minutes')
);

-- One consent. Never deleted: revoked, with a reason.
CREATE TABLE idk.oauth_grants (
  id uuid PRIMARY KEY,
  environment text NOT NULL CHECK (environment IN ('preview', 'production')),
  client_id text NOT NULL CHECK (length(client_id) BETWEEN 1 AND 500),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 200 AND subject NOT LIKE 'person:%'),
  scopes text[] NOT NULL CHECK (cardinality(scopes) > 0),
  resource text NOT NULL CHECK (length(resource) BETWEEN 1 AND 500),
  approved_by text NOT NULL CHECK (approved_by LIKE 'person:%'),
  approved_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoked_reason text CHECK (revoked_reason IN ('revoked', 'refresh-reused', 'code-reused', 'superseded', 'operator')),
  CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL))
);
CREATE INDEX oauth_grants_live ON idk.oauth_grants (environment, client_id, subject) WHERE revoked_at IS NULL;

-- Authorization codes: single use, at most two minutes.
CREATE TABLE idk.oauth_codes (
  code_hash text PRIMARY KEY CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  grant_id uuid NOT NULL REFERENCES idk.oauth_grants (id),
  environment text NOT NULL CHECK (environment IN ('preview', 'production')),
  client_id text NOT NULL,
  redirect_uri text NOT NULL,
  code_challenge text NOT NULL CHECK (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '2 minutes')
);
CREATE INDEX oauth_codes_grant ON idk.oauth_codes (grant_id);

-- Access tokens (at most ten minutes) and rotating refresh tokens. A refresh token is used once:
-- `rotated_at` marks it spent, and presenting it again revokes its grant.
CREATE TABLE idk.oauth_tokens (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  grant_id uuid NOT NULL REFERENCES idk.oauth_grants (id),
  environment text NOT NULL CHECK (environment IN ('preview', 'production')),
  kind text NOT NULL CHECK (kind IN ('access', 'refresh')),
  scopes text[] NOT NULL CHECK (cardinality(scopes) > 0),
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  rotated_at timestamptz,
  revoked_at timestamptz,
  CHECK (expires_at > issued_at),
  CHECK (kind = 'refresh' OR expires_at <= issued_at + interval '10 minutes'),
  CHECK (kind = 'refresh' OR rotated_at IS NULL)
);
CREATE INDEX oauth_tokens_grant ON idk.oauth_tokens (grant_id);

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['idk.oauth_requests', 'idk.oauth_grants', 'idk.oauth_codes', 'idk.oauth_tokens'] LOOP
    EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', table_name);
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', table_name);
  END LOOP;
END $$;

-- ------------------------------------------------------------ idk_worker only; nothing for idk_app
GRANT SELECT, INSERT ON idk.oauth_requests, idk.oauth_grants, idk.oauth_codes, idk.oauth_tokens TO idk_worker;
GRANT UPDATE (decided_at, decided_by) ON idk.oauth_requests TO idk_worker;
GRANT UPDATE (revoked_at, revoked_reason) ON idk.oauth_grants TO idk_worker;
GRANT UPDATE (used_at) ON idk.oauth_codes TO idk_worker;
GRANT UPDATE (rotated_at, revoked_at) ON idk.oauth_tokens TO idk_worker;

CREATE POLICY bridge_read ON idk.oauth_requests FOR SELECT TO idk_worker USING (true);
CREATE POLICY bridge_insert ON idk.oauth_requests FOR INSERT TO idk_worker WITH CHECK (decided_at IS NULL AND decided_by IS NULL);
-- Only the operator acting now can record a decision, in their own name.
CREATE POLICY bridge_decide ON idk.oauth_requests FOR UPDATE TO idk_worker
  USING (decided_at IS NULL) WITH CHECK (decided_by = idk.actor());

CREATE POLICY bridge_read ON idk.oauth_grants FOR SELECT TO idk_worker USING (true);
-- A grant is created only by the operator approving it, in their own name, never revoked at birth.
CREATE POLICY bridge_approve ON idk.oauth_grants FOR INSERT TO idk_worker
  WITH CHECK (approved_by = idk.actor() AND revoked_at IS NULL);
-- Revocation only; a revoked grant stays revoked.
CREATE POLICY bridge_revoke ON idk.oauth_grants FOR UPDATE TO idk_worker
  USING (revoked_at IS NULL) WITH CHECK (revoked_at IS NOT NULL);

CREATE POLICY bridge_read ON idk.oauth_codes FOR SELECT TO idk_worker USING (true);
CREATE POLICY bridge_insert ON idk.oauth_codes FOR INSERT TO idk_worker WITH CHECK (used_at IS NULL);
CREATE POLICY bridge_use ON idk.oauth_codes FOR UPDATE TO idk_worker USING (true) WITH CHECK (used_at IS NOT NULL);

CREATE POLICY bridge_read ON idk.oauth_tokens FOR SELECT TO idk_worker USING (true);
CREATE POLICY bridge_insert ON idk.oauth_tokens FOR INSERT TO idk_worker WITH CHECK (rotated_at IS NULL AND revoked_at IS NULL);
CREATE POLICY bridge_spend ON idk.oauth_tokens FOR UPDATE TO idk_worker USING (true)
  WITH CHECK (rotated_at IS NOT NULL OR revoked_at IS NOT NULL);

COMMIT;
