BEGIN;
INSERT INTO idk.articles (id, slug, audience, category, section, audiences, campuses) VALUES
  ('00000000-0000-0000-0000-000000000001', 'synthetic-one', 'signed-in', 'test', 'test', '{signed-in}', '{MNL}'),
  ('00000000-0000-0000-0000-000000000002', 'synthetic-two', 'signed-in', 'test', 'test', '{signed-in}', '{MNL}');
INSERT INTO idk.revisions (article_id, id, title, schema_version, blocks, author_kind, author_id, created_at)
  VALUES ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003',
    'Synthetic title', 1, '[]', 'worker', 'synthetic-agent', now());
-- Private columns are sealed by the application (0013); an opaque stand-in is enough for constraints.
INSERT INTO idk.conversations (owner_id, id, title_enc, key_id, updated_at)
  VALUES ('synthetic-one', '00000000-0000-0000-0000-000000000010', '\x01', 'test-2026a', now());
INSERT INTO idk.preferences (owner_id) VALUES ('synthetic-one');
INSERT INTO idk.messages (owner_id, conversation_id, id, role, body_enc, detail_enc, key_id, sent_at, assistant_provenance)
  VALUES ('synthetic-one', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000011',
    'assistant', '\x01', '\x01', 'test-2026a', now(), 'knowledge');
INSERT INTO idk.saved_reply_dependencies (owner_id, conversation_id, message_id, article_id, revision_id)
  VALUES ('synthetic-one', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000011',
    '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003');
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_class WHERE relnamespace = 'idk'::regnamespace AND relkind = 'r'
    AND NOT (relrowsecurity AND relforcerowsecurity)
    -- The exceptions keep RLS for every role but are not forced on their owner, which reads them
    -- as a definer: helpfulness (0005, the counts-only views), gap_answers (0010, the purge
    -- trigger) and sealing_policy (0013, the plaintext guard). No runtime role owns any of them.
    AND NOT (relname IN ('helpfulness', 'gap_answers', 'sealing_policy') AND relrowsecurity)) THEN
    RAISE EXCEPTION 'An idk table does not force RLS';
  END IF;
  IF (SELECT rock_usage_personalization FROM idk.preferences WHERE owner_id = 'synthetic-one') THEN
    RAISE EXCEPTION 'Personalization default drifted';
  END IF;
  BEGIN
    UPDATE idk.articles SET published_revision_id = '00000000-0000-0000-0000-000000000003'
      WHERE slug = 'synthetic-two';
    RAISE EXCEPTION 'Cross-article revision could be published';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO idk.messages (owner_id, conversation_id, id, role, body_enc, detail_enc, key_id, sent_at)
      VALUES ('synthetic-two', '00000000-0000-0000-0000-000000000010',
        '00000000-0000-0000-0000-000000000011', 'person', '\x01', '\x01', 'test-2026a', now());
    RAISE EXCEPTION 'Cross-owner message accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO idk.saved_reply_dependencies (owner_id, conversation_id, message_id, article_id, revision_id)
      VALUES ('synthetic-two', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000011',
        '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003');
    RAISE EXCEPTION 'Cross-owner knowledge dependency accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO idk.messages (owner_id, conversation_id, id, role, body, sent_at)
      VALUES ('synthetic-one', '00000000-0000-0000-0000-000000000010',
        '00000000-0000-0000-0000-000000000013', 'person', 'Synthetic plaintext', now());
    RAISE EXCEPTION 'Plaintext private content accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO idk.attachments (id, owner_id, conversation_id, object_key, media_type, size_bytes,
      created_at, expires_at, state) VALUES ('00000000-0000-0000-0000-000000000012', 'synthetic-one',
      '00000000-0000-0000-0000-000000000010', 'synthetic-key', 'text/plain', 4, now(),
      now() + interval '721 hours', 'ready');
    RAISE EXCEPTION 'Unexpected attachment retention accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;
-- Model credential (0019): shape, who may read the key, and the audit by trigger. Synthetic bytes.
DO $$
BEGIN
  BEGIN
    INSERT INTO idk.model_credential (environment, api_key_enc, key_id, set_at, set_by)
      VALUES ('staging', decode(repeat('ab', 40), 'hex'), 'k1', now(), 'person:synthetic');
    RAISE EXCEPTION 'An unknown environment was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO idk.model_credential (environment, api_key_enc, key_id, set_at, set_by)
      VALUES ('preview', decode('00', 'hex'), 'k1', now(), 'person:synthetic');
    RAISE EXCEPTION 'A key too short to be sealed was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO idk.model_credential (environment, api_key_enc, key_id, set_at, set_by)
    VALUES ('preview', decode(repeat('ab', 40), 'hex'), 'k1', now(), 'person:synthetic');
  IF (SELECT count(*) FROM idk.audit_log WHERE action = 'model.credential-set') <> 1 THEN
    RAISE EXCEPTION 'Setting the key was not audited';
  END IF;
  IF EXISTS (SELECT FROM idk.audit_log WHERE detail::text LIKE '%abab%') THEN
    RAISE EXCEPTION 'Key bytes reached the audit log';
  END IF;
END $$;
SET LOCAL ROLE idk_app;
SET LOCAL idk.actor_id = 'person:synthetic';
DO $$
BEGIN
  IF EXISTS (SELECT FROM idk.model_credential) THEN RAISE EXCEPTION 'A person read the stored key'; END IF;
END $$;
SET LOCAL idk.actor_id = 'service:model-credential';
DO $$
BEGIN
  IF NOT EXISTS (SELECT api_key_enc FROM idk.model_credential) THEN RAISE EXCEPTION 'The answering runtime cannot read the key'; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE idk_worker;
SET LOCAL idk.actor_id = 'person:synthetic';
DO $$
BEGIN
  IF NOT EXISTS (SELECT environment, set_at, set_by FROM idk.model_credential) THEN RAISE EXCEPTION 'The operator path cannot see that a key is set'; END IF;
  BEGIN
    PERFORM api_key_enc FROM idk.model_credential;
    RAISE EXCEPTION 'The operator path read the key';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
-- Use the real mutation roles on PostgreSQL 17 as well as the PGlite application tests.
UPDATE idk.model_credential SET api_key_enc = decode(repeat('cd', 40), 'hex'), set_at = now()
  WHERE environment = 'preview';
INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at)
  VALUES ('model-calls', false, '', idk.actor(), now())
  ON CONFLICT (name) DO UPDATE SET engaged = false, reason = '', set_by = EXCLUDED.set_by, set_at = EXCLUDED.set_at
  WHERE idk.kill_switches.engaged;
DELETE FROM idk.model_credential WHERE environment = 'preview';
DELETE FROM idk.kill_switches WHERE name = 'model-calls' AND NOT engaged;
RESET ROLE;
DO $$
BEGIN
  IF (SELECT array_agg(action ORDER BY id) FROM idk.audit_log WHERE action LIKE 'model.%')
    IS DISTINCT FROM ARRAY['model.credential-set', 'model.credential-set', 'model.live-on', 'model.credential-cleared', 'model.live-off'] THEN
    RAISE EXCEPTION 'Unexpected model settings audit sequence';
  END IF;
END $$;
CREATE ROLE idk_fixture_browser;
SET LOCAL ROLE idk_fixture_browser;
DO $$
BEGIN
  BEGIN
    PERFORM id FROM idk.articles;
    RAISE EXCEPTION 'An ungranted role can read idk';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
-- Even explicit table and schema access don't grant rows without a policy.
GRANT USAGE ON SCHEMA idk TO idk_fixture_browser;
GRANT SELECT ON idk.articles TO idk_fixture_browser;
SET LOCAL ROLE idk_fixture_browser;
DO $$
BEGIN
  IF EXISTS (SELECT FROM idk.articles) THEN RAISE EXCEPTION 'RLS unexpectedly allowed fallback access'; END IF;
END $$;
ROLLBACK;
