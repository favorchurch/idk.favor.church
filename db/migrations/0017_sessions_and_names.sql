-- idk's own person sessions in Postgres, and a minimal directory of names (ADR 0019: authoritative
-- state is Postgres). Additive only; 0001 to 0016 are not edited. PostgreSQL 17 compatible.
--
-- 1. idk.sessions holds idk's person sessions and pending sign-ins, so the deployment needs no
--    Redis for idk (Ask Rock's Upstash store is untouched). Sessions are read before anyone is
--    known, so no row policy can name an actor. Instead:
--      - No runtime role has any grant on the table. `SELECT * FROM idk.sessions` is refused for
--        idk_app, idk_worker and idk_system alike; nothing can list, count or scan sessions.
--      - idk_app reaches it only through the SECURITY DEFINER functions below, each of which takes
--        the exact key hash it is about and the environment, and touches that one row. A caller
--        must already hold the session id (the cookie) to compute the hash, which is itself a hash
--        of a hash: the row never holds the id.
--      - The value is sealed by the service with the environment's key (IDK_DATA_KEYS), bound to
--        the row's key hash, so a database administrator sees neither the Rock person, the name,
--        nor a pending sign-in's PKCE verifier, and a value copied to another row does not open.
--      - Every row expires within a day, names its environment, and every function filters on it.
--      - Only idk_system may purge expired rows (the `sessions.purge` job), and it reads nothing.
--    Conditional writes (one-use sign-in state, the StateStore fence) take a transaction-scoped
--    advisory lock per key, so a check and the writes that follow it are one atomic step.
--
-- 2. idk.people is a names directory: person id to the name they signed in with. Only names: no
--    email, no Rock id beyond what the person id already is, no role. idk_app writes only its own
--    row (the actor), reads only its own row directly, and gets other people's names only through
--    idk.people_named(), which answers for people named on knowledge records the actor may read
--    now (writers, publishers, stamps). idk_worker and idk_system have no grant at all: Bananabot
--    and the operator's gap views (which run on the worker login) cannot read a name.
BEGIN;

-- ---------------------------------------------------------------- sessions
CREATE TABLE idk.sessions (
  environment text NOT NULL CHECK (environment IN ('preview', 'production')),
  key_hash text NOT NULL CHECK (key_hash ~ '^[a-f0-9]{64}$'),
  value_header bytea NOT NULL CHECK (octet_length(value_header) BETWEEN 1 AND 1024),
  value_body bytea NOT NULL CHECK (octet_length(value_body) BETWEEN 1 AND 16384),
  key_id text NOT NULL CHECK (key_id ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (environment, key_hash),
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '1 day')
);
CREATE INDEX sessions_expiry ON idk.sessions (expires_at);
REVOKE ALL ON idk.sessions FROM PUBLIC;
ALTER TABLE idk.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE idk.sessions FORCE ROW LEVEL SECURITY;
-- No policy and no grant: the functions below run as the table's owner (the migrator, which
-- bypasses row security, db/README.md) and are the only way in.

CREATE FUNCTION idk.session_check(p_environment text, p_hashes text[]) RETURNS void
  LANGUAGE plpgsql SET search_path = pg_catalog, idk AS $$
BEGIN
  IF p_environment IS NULL OR p_environment NOT IN ('preview', 'production') THEN
    RAISE EXCEPTION 'unknown environment' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_hashes IS NULL OR cardinality(p_hashes) NOT BETWEEN 1 AND 16
     OR EXISTS (SELECT 1 FROM unnest(p_hashes) AS h WHERE h IS NULL OR h !~ '^[a-f0-9]{64}$') THEN
    RAISE EXCEPTION 'a session key is one to sixteen exact hashes' USING ERRCODE = 'invalid_parameter_value';
  END IF;
END $$;
REVOKE ALL ON FUNCTION idk.session_check(text, text[]) FROM PUBLIC;

-- Serialises every writer of these keys until the transaction ends. Always in sorted order, so two
-- callers locking overlapping keys cannot deadlock.
CREATE FUNCTION idk.session_lock(p_environment text, p_hashes text[]) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, idk AS $$
DECLARE h text;
BEGIN
  PERFORM idk.session_check(p_environment, p_hashes);
  FOR h IN SELECT DISTINCT x FROM unnest(p_hashes) AS x ORDER BY x LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('idk.sessions:' || p_environment || ':' || h, 0));
  END LOOP;
END $$;

-- The live rows for exactly these hashes. Nothing else can be asked for.
CREATE FUNCTION idk.session_read(p_environment text, p_hashes text[], p_now timestamptz)
  RETURNS TABLE (key_hash text, value_header bytea, value_body bytea)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, idk AS $$
BEGIN
  PERFORM idk.session_check(p_environment, p_hashes);
  RETURN QUERY SELECT s.key_hash, s.value_header, s.value_body FROM idk.sessions s
    WHERE s.environment = p_environment AND s.key_hash = ANY (p_hashes) AND s.expires_at > p_now;
END $$;

CREATE FUNCTION idk.session_put(p_environment text, p_hash text, p_header bytea, p_body bytea, p_key_id text,
    p_now timestamptz, p_expires_at timestamptz) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, idk AS $$
BEGIN
  PERFORM idk.session_lock(p_environment, ARRAY[p_hash]);
  INSERT INTO idk.sessions AS s (environment, key_hash, value_header, value_body, key_id, created_at, expires_at)
    VALUES (p_environment, p_hash, p_header, p_body, p_key_id, p_now, p_expires_at)
  ON CONFLICT (environment, key_hash) DO UPDATE SET value_header = EXCLUDED.value_header,
    value_body = EXCLUDED.value_body, key_id = EXCLUDED.key_id, created_at = EXCLUDED.created_at,
    expires_at = EXCLUDED.expires_at;
END $$;

CREATE FUNCTION idk.session_remove(p_environment text, p_hash text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, idk AS $$
BEGIN
  PERFORM idk.session_lock(p_environment, ARRAY[p_hash]);
  DELETE FROM idk.sessions s WHERE s.environment = p_environment AND s.key_hash = p_hash;
END $$;

-- Expired rows, oldest first, at most p_limit. Reads nothing back.
CREATE FUNCTION idk.session_purge(p_now timestamptz, p_limit integer) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, idk AS $$
DECLARE removed integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10000 THEN
    RAISE EXCEPTION 'a purge removes 1 to 10000 rows' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  WITH due AS (
    SELECT s.environment, s.key_hash FROM idk.sessions s WHERE s.expires_at <= p_now
    ORDER BY s.expires_at LIMIT p_limit FOR UPDATE SKIP LOCKED
  )
  DELETE FROM idk.sessions s USING due WHERE s.environment = due.environment AND s.key_hash = due.key_hash;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END $$;

REVOKE ALL ON FUNCTION idk.session_lock(text, text[]), idk.session_read(text, text[], timestamptz),
  idk.session_put(text, text, bytea, bytea, text, timestamptz, timestamptz), idk.session_remove(text, text),
  idk.session_purge(timestamptz, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION idk.session_lock(text, text[]), idk.session_read(text, text[], timestamptz),
  idk.session_put(text, text, bytea, bytea, text, timestamptz, timestamptz), idk.session_remove(text, text) TO idk_app;
GRANT EXECUTE ON FUNCTION idk.session_purge(timestamptz, integer) TO idk_system;

-- ---------------------------------------------------------------- names
CREATE TABLE idk.people (
  person_id text PRIMARY KEY CHECK (person_id ~ '^person:[A-Za-z0-9:_-]{1,100}$'),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120 AND display_name !~ '[[:cntrl:]]'),
  first_name text NOT NULL CHECK (length(first_name) BETWEEN 1 AND 120 AND first_name !~ '[[:cntrl:]]'),
  updated_at timestamptz NOT NULL
);
REVOKE ALL ON idk.people FROM PUBLIC;
ALTER TABLE idk.people ENABLE ROW LEVEL SECURITY;
ALTER TABLE idk.people FORCE ROW LEVEL SECURITY;

-- A person records their own name when they sign in. SELECT on the own row only: an upsert reads
-- the row it would replace.
GRANT SELECT, INSERT, UPDATE (display_name, first_name, updated_at) ON idk.people TO idk_app;
CREATE POLICY own_name ON idk.people FOR SELECT TO idk_app USING (person_id = idk.actor());
CREATE POLICY own_name_insert ON idk.people FOR INSERT TO idk_app WITH CHECK (person_id = idk.actor());
CREATE POLICY own_name_update ON idk.people FOR UPDATE TO idk_app
  USING (person_id = idk.actor()) WITH CHECK (person_id = idk.actor());

-- Names for the ids asked about, only where the actor may already read a knowledge record that
-- names them (within the audiences set for this transaction), or the id is the actor's own.
CREATE FUNCTION idk.people_named(p_ids text[]) RETURNS TABLE (person_id text, display_name text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, idk AS $$
  SELECT p.person_id, p.display_name FROM idk.people p
  WHERE idk.actor() IS NOT NULL AND cardinality(p_ids) <= 500 AND p.person_id = ANY (p_ids)
    AND (p.person_id = idk.actor()
      OR EXISTS (SELECT 1 FROM idk.revisions r JOIN idk.articles a ON a.id = r.article_id
                 WHERE r.author_kind = 'person' AND r.author_id = p.person_id AND a.audience = ANY (idk.audiences()))
      OR EXISTS (SELECT 1 FROM idk.publication_audit pa JOIN idk.articles a ON a.id = pa.article_id
                 WHERE pa.actor_kind = 'person' AND pa.actor_id = p.person_id AND a.audience = ANY (idk.audiences()))
      OR EXISTS (SELECT 1 FROM idk.endorsements e JOIN idk.articles a ON a.id = e.article_id
                 WHERE e.person_id = p.person_id AND a.audience = ANY (idk.audiences())))
  ORDER BY p.person_id
$$;
REVOKE ALL ON FUNCTION idk.people_named(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION idk.people_named(text[]) TO idk_app;

COMMIT;
