BEGIN;
INSERT INTO idk.articles (id, slug, audience, category, section) VALUES
  ('00000000-0000-0000-0000-000000000001', 'synthetic-one', 'signed-in', 'test', 'test'),
  ('00000000-0000-0000-0000-000000000002', 'synthetic-two', 'signed-in', 'test', 'test');
INSERT INTO idk.revisions (article_id, id, title, schema_version, blocks, author_kind, author_id, created_at)
  VALUES ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003',
    'Synthetic title', 1, '[]', 'worker', 'synthetic-agent', now());
INSERT INTO idk.conversations VALUES ('synthetic-one', '00000000-0000-0000-0000-000000000010', 'Synthetic', now());
INSERT INTO idk.preferences (owner_id) VALUES ('synthetic-one');
INSERT INTO idk.messages (owner_id, conversation_id, id, role, body, sent_at, assistant_provenance)
  VALUES ('synthetic-one', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000011',
    'assistant', 'Synthetic reply', now(), 'knowledge');
INSERT INTO idk.saved_reply_dependencies (owner_id, conversation_id, message_id, article_id, revision_id)
  VALUES ('synthetic-one', '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000011',
    '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003');
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_class WHERE relnamespace = 'idk'::regnamespace AND relkind = 'r'
    AND NOT (relrowsecurity AND relforcerowsecurity)
    -- The one exception (0005): helpfulness keeps RLS for every role but is not forced on its
    -- owner, so the counts-only views can read it. No runtime role owns it.
    AND NOT (relname = 'helpfulness' AND relrowsecurity)) THEN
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
    INSERT INTO idk.messages (owner_id, conversation_id, id, role, body, sent_at)
      VALUES ('synthetic-two', '00000000-0000-0000-0000-000000000010',
        '00000000-0000-0000-0000-000000000011', 'person', 'Synthetic', now());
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
    INSERT INTO idk.attachments (id, owner_id, conversation_id, object_key, media_type, size_bytes,
      created_at, expires_at, state) VALUES ('00000000-0000-0000-0000-000000000012', 'synthetic-one',
      '00000000-0000-0000-0000-000000000010', 'synthetic-key', 'text/plain', 4, now(),
      now() + interval '721 hours', 'ready');
    RAISE EXCEPTION 'Unexpected attachment retention accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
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
