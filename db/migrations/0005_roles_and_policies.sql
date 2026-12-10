-- Runtime roles and row policies (ADR 0019). Defence in depth: the service decides access first;
-- these policies make a missed check fail closed in the database as well.
--
-- Each transaction the service opens sets, with SET LOCAL:
--   idk.actor_id   the verified person id, or the worker's service subject
--   idk.audiences  comma-separated tiers the person may read now (signed-in,leaders,staff)
-- Unset means nobody and nothing.
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'idk_app') THEN
    CREATE ROLE idk_app NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'idk_worker') THEN
    CREATE ROLE idk_worker NOLOGIN NOINHERIT;
  END IF;
END $$;

CREATE FUNCTION idk.actor() RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('idk.actor_id', true), '') $$;
CREATE FUNCTION idk.audiences() RETURNS text[] LANGUAGE sql STABLE AS
  $$ SELECT coalesce(string_to_array(nullif(current_setting('idk.audiences', true), ''), ','), '{}') $$;
CREATE FUNCTION idk.article_visible(a uuid) RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT EXISTS (SELECT 1 FROM idk.articles WHERE id = a AND audience = ANY (idk.audiences())) $$;

GRANT USAGE ON SCHEMA idk TO idk_app, idk_worker;
GRANT EXECUTE ON FUNCTION idk.actor(), idk.audiences(), idk.article_visible(uuid) TO idk_app, idk_worker;

-- ------------------------------------------------------------ the interactive runtime: idk_app
-- A person's own rows.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['conversations', 'messages', 'attachments', 'preferences', 'stars',
    'reading_history', 'helpfulness', 'checklist_ticks', 'request_drafts', 'filing_attempts',
    'delegated_grants', 'gap_receipts', 'contributions']
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON idk.%I TO idk_app', t);
    EXECUTE format('CREATE POLICY own_rows ON idk.%I TO idk_app USING (owner_id = idk.actor()) '
      'WITH CHECK (owner_id = idk.actor())', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, DELETE ON idk.attachment_objects TO idk_app;
CREATE POLICY own_objects ON idk.attachment_objects TO idk_app
  USING (EXISTS (SELECT 1 FROM idk.attachments a WHERE a.id = attachment_id AND a.owner_id = idk.actor()))
  WITH CHECK (EXISTS (SELECT 1 FROM idk.attachments a WHERE a.id = attachment_id AND a.owner_id = idk.actor()));
GRANT SELECT ON idk.saved_reply_dependencies TO idk_app;
GRANT INSERT, DELETE ON idk.saved_reply_dependencies TO idk_app;
CREATE POLICY own_dependencies ON idk.saved_reply_dependencies TO idk_app
  USING (owner_id = idk.actor()) WITH CHECK (owner_id = idk.actor());

-- Knowledge, read only, within the audiences set for this transaction.
GRANT SELECT ON idk.articles, idk.revisions, idk.revision_contributors, idk.revision_sources,
  idk.endorsements, idk.article_checks, idk.article_related, idk.article_slug_aliases,
  idk.section_aliases, idk.taxonomy_nodes, idk.taxonomy_aliases, idk.reading_paths,
  idk.reading_path_items, idk.assets, idk.validation_receipts TO idk_app;
CREATE POLICY readable ON idk.articles FOR SELECT TO idk_app USING (audience = ANY (idk.audiences()));
CREATE POLICY readable ON idk.assets FOR SELECT TO idk_app
  USING (state = 'approved' AND audience = ANY (idk.audiences()));
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['revisions', 'revision_contributors', 'revision_sources', 'endorsements',
    'article_checks', 'article_slug_aliases', 'section_aliases', 'validation_receipts']
  LOOP
    EXECUTE format('CREATE POLICY readable ON idk.%I FOR SELECT TO idk_app USING (idk.article_visible(article_id))', t);
  END LOOP;
END $$;
CREATE POLICY readable ON idk.article_related FOR SELECT TO idk_app
  USING (idk.article_visible(article_id) AND idk.article_visible(related_id));
CREATE POLICY readable ON idk.reading_path_items FOR SELECT TO idk_app USING (idk.article_visible(article_id));
-- The tree and path names are shown only where the service has counted readable articles.
CREATE POLICY readable ON idk.taxonomy_nodes FOR SELECT TO idk_app USING (idk.actor() IS NOT NULL);
CREATE POLICY readable ON idk.taxonomy_aliases FOR SELECT TO idk_app USING (idk.actor() IS NOT NULL);
CREATE POLICY readable ON idk.reading_paths FOR SELECT TO idk_app USING (idk.actor() IS NOT NULL);
-- A person stamps a version as themselves.
GRANT INSERT, UPDATE ON idk.endorsements TO idk_app;
CREATE POLICY own_stamp ON idk.endorsements FOR INSERT TO idk_app
  WITH CHECK (person_id = idk.actor() AND idk.article_visible(article_id));
CREATE POLICY own_stamp_withdraw ON idk.endorsements FOR UPDATE TO idk_app
  USING (person_id = idk.actor()) WITH CHECK (person_id = idk.actor());

-- Sending a question: the person writes Bananabot's record once, and may empty it (withdraw).
GRANT INSERT, UPDATE (payload, attachment_ids, status, cleared_at, updated_at) ON idk.gap_cases TO idk_app;
GRANT SELECT (id, receipt_id, status) ON idk.gap_cases TO idk_app;
CREATE POLICY asker ON idk.gap_cases TO idk_app
  USING (EXISTS (SELECT 1 FROM idk.gap_receipts r WHERE r.id = receipt_id AND r.owner_id = idk.actor()))
  WITH CHECK (EXISTS (SELECT 1 FROM idk.gap_receipts r WHERE r.id = receipt_id AND r.owner_id = idk.actor()));

-- Shared operational rows the interactive runtime needs.
GRANT SELECT, INSERT, UPDATE ON idk.spend_periods, idk.spend_entries TO idk_app;
CREATE POLICY ask_spend ON idk.spend_periods TO idk_app USING (true) WITH CHECK (true);
CREATE POLICY ask_spend ON idk.spend_entries TO idk_app USING (principal = 'ask') WITH CHECK (principal = 'ask');
GRANT SELECT ON idk.kill_switches, idk.capability_grants TO idk_app;
CREATE POLICY read_all ON idk.kill_switches FOR SELECT TO idk_app USING (true);
CREATE POLICY read_all ON idk.capability_grants FOR SELECT TO idk_app USING (true);
GRANT INSERT ON idk.audit_log TO idk_app;
CREATE POLICY append ON idk.audit_log FOR INSERT TO idk_app WITH CHECK (actor_kind = 'person' AND actor_id = idk.actor());
GRANT INSERT ON idk.jobs TO idk_app;
CREATE POLICY enqueue_own ON idk.jobs FOR INSERT TO idk_app
  WITH CHECK (owner_kind = 'person' AND owner_id = idk.actor());
GRANT SELECT ON idk.activity_events TO idk_app;
CREATE POLICY live ON idk.activity_events FOR SELECT TO idk_app
  USING (expires_at > now() AND (article_id IS NULL OR idk.article_visible(article_id)));

-- ------------------------------------------------------------ Bananabot's control plane: idk_worker
-- Knowledge and stewardship: full. Personal tables: nothing (no grant at all).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['articles', 'revisions', 'revision_contributors', 'revision_sources',
    'article_checks', 'article_related', 'article_slug_aliases', 'section_aliases', 'taxonomy_nodes',
    'taxonomy_aliases', 'reading_paths', 'reading_path_items', 'assets', 'validation_receipts',
    'publication_audit', 'source_registry', 'escalations', 'steward_jobs', 'job_audit',
    'steward_outbox', 'activity_watermarks', 'activity_dedupe', 'activity_events', 'gap_cases',
    'steward_work_items', 'jobs']
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON idk.%I TO idk_worker', t);
    EXECUTE format('CREATE POLICY steward ON idk.%I TO idk_worker USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
GRANT SELECT ON idk.endorsements, idk.contributions, idk.kill_switches TO idk_worker;
CREATE POLICY worker_read ON idk.endorsements FOR SELECT TO idk_worker USING (true);
CREATE POLICY worker_read ON idk.contributions FOR SELECT TO idk_worker USING (true);
GRANT UPDATE (status, outcome, updated_at) ON idk.contributions TO idk_worker;
CREATE POLICY worker_update ON idk.contributions FOR UPDATE TO idk_worker USING (true) WITH CHECK (true);
CREATE POLICY worker_read ON idk.kill_switches FOR SELECT TO idk_worker USING (true);
-- A receipt: Bananabot may move its status and link its outcome, and read nothing personal.
GRANT SELECT (id, status, conversation_id, owner_id), UPDATE (status, outcome, article_id,
  work_item_reference, work_item_title, told_founder, updated_at) ON idk.gap_receipts TO idk_worker;
CREATE POLICY worker_read ON idk.gap_receipts FOR SELECT TO idk_worker USING (status <> 'withdrawn');
CREATE POLICY worker_update ON idk.gap_receipts FOR UPDATE TO idk_worker
  USING (status <> 'withdrawn') WITH CHECK (status <> 'withdrawn');
-- Follow-up messages go into the asker's conversation only through the service's follow-up job,
-- which runs as idk_app with the asker as actor. The worker never writes messages.
GRANT SELECT, INSERT, UPDATE ON idk.spend_periods, idk.spend_entries TO idk_worker;
CREATE POLICY worker_spend ON idk.spend_periods TO idk_worker USING (true) WITH CHECK (true);
CREATE POLICY worker_spend ON idk.spend_entries TO idk_worker USING (principal = 'steward') WITH CHECK (principal = 'steward');
GRANT INSERT ON idk.audit_log TO idk_worker;
CREATE POLICY worker_append ON idk.audit_log FOR INSERT TO idk_worker WITH CHECK (actor_kind = 'worker');
-- Counts and anonymous notes, never who.
GRANT SELECT ON idk.helpfulness_counts, idk.helpfulness_notes TO idk_worker;
-- The views read helpfulness as their owner; let the owner do so without exposing the table.
ALTER TABLE idk.helpfulness NO FORCE ROW LEVEL SECURITY;

COMMIT;
