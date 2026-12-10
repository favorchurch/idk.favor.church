-- Two protection modes for Ask conversations, and a traced way for Favor to read one (founder
-- decision 2026-12-10, docs/architecture/idk-privacy-audit.md section 6a). Forward-only; earlier
-- migrations are not edited. 0017 is another lane's. Synthetic data only in tests.
--
-- standard (the default): what 0013 built. Content is sealed by the service under the
--   environment key. The service opens it for the owner's own requests and the owner's own model
--   turns. Anyone else at Favor can open it only through the traced read below, which writes the
--   person's access log (and, by trigger, idk.audit_log) in the same transaction BEFORE any
--   ciphertext can be selected, and the service decrypts only after that transaction commits.
--
-- device (opt-in): content is sealed in the person's browser with a key derived from their
--   passkey (WebAuthn PRF). The service stores the browser's ciphertext (`client_sealed`,
--   `title_client`) and nothing it can open: no server-sealed body, detail or title is ever written
--   for a device conversation (refused below, for every role, the superuser included). Losing the
--   passkey loses those conversations; there is no escrow.
--
-- What stays in clear, on purpose: ids, times, statuses, the protection mode, which device key a
-- conversation needs, saved-answer provenance (article and revision ids, so permission rechecks
-- still work), and the two fixed markers idk itself writes into a device conversation ("sent to
-- B3", "B3 came back"), which carry a receipt id and no words.
--
-- Honest limit, stated here as well as in the docs: someone with the environment key AND direct
-- database access can open standard content without passing through this trace. The trace binds
-- the application, not a person holding both secrets.
BEGIN;

-- ---------------------------------------------------------------- device keys (passkeys)
-- Only the credential id and its public key. The PRF output that becomes the encryption key never
-- leaves the person's device; nothing here can derive it.
CREATE TABLE idk.device_keys (
  owner_id text NOT NULL,
  id uuid NOT NULL,
  credential_id bytea NOT NULL CHECK (octet_length(credential_id) BETWEEN 16 AND 1023),
  -- The COSE public key as the authenticator registered it. ES256 (-7) or EdDSA (-8).
  public_key bytea NOT NULL CHECK (octet_length(public_key) BETWEEN 32 AND 1024),
  algorithm integer NOT NULL CHECK (algorithm IN (-7, -8)),
  sign_count bigint NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
  created_at timestamptz NOT NULL,
  last_used_at timestamptz,
  -- Disabled, never deleted: conversations sealed under it stay listed as locked.
  disabled_at timestamptz,
  PRIMARY KEY (owner_id, id),
  UNIQUE (credential_id)
);
-- One-time, short-lived challenges for the two ceremonies.
CREATE TABLE idk.device_challenges (
  owner_id text NOT NULL,
  id uuid NOT NULL,
  challenge bytea NOT NULL CHECK (octet_length(challenge) = 32),
  purpose text NOT NULL CHECK (purpose IN ('register', 'assert')),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  PRIMARY KEY (owner_id, id)
);
CREATE INDEX device_challenge_expiry ON idk.device_challenges (expires_at);

REVOKE ALL ON idk.device_keys, idk.device_challenges FROM PUBLIC;
ALTER TABLE idk.device_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE idk.device_keys FORCE ROW LEVEL SECURITY;
ALTER TABLE idk.device_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE idk.device_challenges FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON idk.device_keys TO idk_app;
GRANT UPDATE (sign_count, last_used_at, disabled_at) ON idk.device_keys TO idk_app;
CREATE POLICY own_rows ON idk.device_keys TO idk_app USING (owner_id = idk.actor()) WITH CHECK (owner_id = idk.actor());
GRANT SELECT, INSERT, DELETE ON idk.device_challenges TO idk_app;
GRANT UPDATE (used_at) ON idk.device_challenges TO idk_app;
CREATE POLICY own_rows ON idk.device_challenges TO idk_app USING (owner_id = idk.actor()) WITH CHECK (owner_id = idk.actor());

-- ---------------------------------------------------------------- protection per conversation
ALTER TABLE idk.conversations
  ADD COLUMN protection text NOT NULL DEFAULT 'standard' CHECK (protection IN ('standard', 'device')),
  ADD COLUMN device_key_id uuid,
  ADD COLUMN title_client bytea CHECK (title_client IS NULL OR octet_length(title_client) BETWEEN 29 AND 4096),
  ADD CONSTRAINT conversation_device_key FOREIGN KEY (owner_id, device_key_id) REFERENCES idk.device_keys (owner_id, id),
  ADD CONSTRAINT conversation_protection_shape CHECK (
    (protection = 'standard' AND device_key_id IS NULL AND title_client IS NULL)
    OR (protection = 'device' AND device_key_id IS NOT NULL AND title_enc IS NULL AND title IS NULL));

-- `device` mirrors the conversation's mode on each message (set by the trigger below, never by the
-- caller), so readers know how to treat a row without a join. `marker` is one of idk's two fixed
-- notices in a device conversation; it carries a receipt id and no words.
ALTER TABLE idk.messages
  ADD COLUMN device boolean NOT NULL DEFAULT false,
  ADD COLUMN client_sealed bytea CHECK (client_sealed IS NULL OR octet_length(client_sealed) BETWEEN 29 AND 262144),
  ADD COLUMN marker text CHECK (marker IN ('gap-sent', 'follow-up')),
  ADD COLUMN marker_ref uuid,
  ADD CONSTRAINT message_marker_shape CHECK ((marker IS NULL) = (marker_ref IS NULL)),
  ADD CONSTRAINT message_device_shape CHECK (
    (NOT device AND client_sealed IS NULL AND marker IS NULL)
    OR (device AND body IS NULL AND detail IS NULL AND body_enc IS NULL AND detail_enc IS NULL
        AND NOT (marker IS NOT NULL AND client_sealed IS NOT NULL))),
  ADD CONSTRAINT message_device_markers_by_idk CHECK (marker IS NULL OR role = 'assistant');

-- The mode is fixed when the conversation is made: a standard conversation is never turned into a
-- device one (its server-sealed history would stay openable) or back (the browser's ciphertext
-- would be orphaned). Messages and files take their conversation's mode; a device conversation
-- takes no files (they would be sealed by the server). Refused for every role, superuser included.
CREATE FUNCTION idk.protection_fixed() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, idk AS $$
BEGIN
  IF NEW.protection IS DISTINCT FROM OLD.protection OR NEW.device_key_id IS DISTINCT FROM OLD.device_key_id THEN
    RAISE EXCEPTION 'idk.conversations: protection is fixed when a conversation is started' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION idk.protection_fixed() FROM PUBLIC;
CREATE TRIGGER protection_fixed BEFORE UPDATE ON idk.conversations
  FOR EACH ROW EXECUTE FUNCTION idk.protection_fixed();

CREATE FUNCTION idk.conversation_is_device(owner text, conversation uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, idk AS
  $$ SELECT coalesce((SELECT protection = 'device' FROM idk.conversations WHERE owner_id = owner AND id = conversation), false) $$;
REVOKE ALL ON FUNCTION idk.conversation_is_device(text, uuid) FROM PUBLIC;

CREATE FUNCTION idk.message_takes_mode() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, idk AS $$
BEGIN
  NEW.device := idk.conversation_is_device(NEW.owner_id, NEW.conversation_id);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION idk.message_takes_mode() FROM PUBLIC;
CREATE TRIGGER takes_mode BEFORE INSERT OR UPDATE ON idk.messages
  FOR EACH ROW EXECUTE FUNCTION idk.message_takes_mode();

CREATE FUNCTION idk.no_files_in_device() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, idk AS $$
BEGIN
  IF NEW.conversation_id IS NOT NULL AND idk.conversation_is_device(NEW.owner_id, NEW.conversation_id) THEN
    RAISE EXCEPTION 'idk.attachments: a device-protected conversation takes no files' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION idk.no_files_in_device() FROM PUBLIC;
CREATE TRIGGER no_files_in_device BEFORE INSERT ON idk.attachments
  FOR EACH ROW EXECUTE FUNCTION idk.no_files_in_device();

-- ---------------------------------------------------------------- the traced read
-- One row per time someone at Favor opened (or tried to open) a person's conversation. The person
-- reads their own rows ("Favor accessed this conversation on <date>: <reason>"). Append-only for
-- the operator; the outcome is set in the same transaction, once the row it names is known.
CREATE TABLE idk.privacy_access_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id text NOT NULL,
  conversation_id uuid NOT NULL,
  actor_id text NOT NULL CHECK (actor_id LIKE 'person:%'),
  -- Why, in the operator's words. Never conversation content: the person reads this.
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 10 AND 500),
  outcome text NOT NULL DEFAULT 'pending' CHECK (outcome IN ('pending', 'read', 'device-locked', 'not-found')),
  occurred_at timestamptz NOT NULL,
  xact xid8 NOT NULL DEFAULT pg_current_xact_id()
);
CREATE INDEX privacy_access_owner ON idk.privacy_access_log (owner_id, occurred_at DESC);
CREATE INDEX privacy_access_actor ON idk.privacy_access_log (actor_id, occurred_at DESC);
REVOKE ALL ON idk.privacy_access_log FROM PUBLIC;
ALTER TABLE idk.privacy_access_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE idk.privacy_access_log FORCE ROW LEVEL SECURITY;
GRANT SELECT ON idk.privacy_access_log TO idk_app;
CREATE POLICY own_log ON idk.privacy_access_log FOR SELECT TO idk_app USING (owner_id = idk.actor());
-- The operator path runs as idk_worker with the operator's own person id as actor (as the operator's
-- view of questions does, 0010). It may append in its own name and read its own entries (the rate
-- limit), and settle the outcome of an entry from this same transaction only.
GRANT SELECT, INSERT ON idk.privacy_access_log TO idk_worker;
GRANT UPDATE (outcome) ON idk.privacy_access_log TO idk_worker;
CREATE POLICY operator_appends ON idk.privacy_access_log FOR INSERT TO idk_worker
  WITH CHECK (actor_id = idk.actor() AND idk.actor() LIKE 'person:%' AND outcome = 'pending'
    AND xact = pg_current_xact_id());
CREATE POLICY operator_reads_own ON idk.privacy_access_log FOR SELECT TO idk_worker USING (actor_id = idk.actor());
CREATE POLICY operator_settles ON idk.privacy_access_log FOR UPDATE TO idk_worker
  USING (actor_id = idk.actor() AND outcome = 'pending' AND xact = pg_current_xact_id_if_assigned())
  WITH CHECK (actor_id = idk.actor());

-- Every access-log row is also an audit row, written by the database in the same statement, so the
-- service cannot write one without the other.
CREATE FUNCTION idk.audit_traced_read() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, idk AS $$
BEGIN
  INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id, detail)
  VALUES (NEW.occurred_at, 'person', NEW.actor_id, 'privacy.admin-read', 'conversation',
    NEW.owner_id || '/' || NEW.conversation_id::text, jsonb_build_object('reason', NEW.reason, 'access', NEW.id));
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION idk.audit_traced_read() FROM PUBLIC;
CREATE TRIGGER audited AFTER INSERT ON idk.privacy_access_log
  FOR EACH ROW EXECUTE FUNCTION idk.audit_traced_read();

-- Whether the current transaction has written the trace for this conversation, as this actor.
-- The operator's row policies below are this function: no trace, no rows.
CREATE FUNCTION idk.traced(owner text, conversation uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, idk AS $$
  SELECT idk.actor() LIKE 'person:%' AND EXISTS (
    SELECT 1 FROM idk.privacy_access_log l
    WHERE l.owner_id = owner AND l.conversation_id = conversation AND l.actor_id = idk.actor()
      AND l.xact = pg_current_xact_id_if_assigned())
$$;
REVOKE ALL ON FUNCTION idk.traced(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION idk.traced(text, uuid) TO idk_worker;

-- Until 0018 the worker role had no grant at all on these personal tables (0005). Now it has
-- SELECT on the columns the traced read needs, and the row policies below give it no row unless the
-- same transaction wrote the trace. Bananabot's own subject is not a person, so it gets none.
GRANT SELECT (owner_id, id, title_enc, protection, started_at, updated_at, deleted_at) ON idk.conversations TO idk_worker;
GRANT SELECT (owner_id, conversation_id, id, role, body_enc, sent_at, status, turn_id, client_key, detail_enc,
  assistant_provenance, updated_at, device, client_sealed, marker, marker_ref) ON idk.messages TO idk_worker;
GRANT SELECT (id, owner_id, conversation_id, name_enc, media_type, size_bytes, state, created_at) ON idk.attachments TO idk_worker;
CREATE POLICY traced_read ON idk.conversations FOR SELECT TO idk_worker USING (idk.traced(owner_id, id));
CREATE POLICY traced_read ON idk.messages FOR SELECT TO idk_worker USING (idk.traced(owner_id, conversation_id));
CREATE POLICY traced_read ON idk.attachments FOR SELECT TO idk_worker USING (idk.traced(owner_id, conversation_id));

COMMIT;
