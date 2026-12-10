-- Article access v2 (#55/#73/#75). Not deployable until the v2 identity and service are wired.
BEGIN;

CREATE FUNCTION idk.fixed_set(values_ text[], known text[]) RETURNS boolean
  LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT coalesce(array_ndims(values_), 1) = 1
    AND values_ <@ known
    AND cardinality(values_) = (SELECT count(DISTINCT entry) FROM unnest(values_) AS v(entry))
$$;

CREATE FUNCTION idk.expand_audience(previous text) RETURNS text[]
  LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT CASE previous
    WHEN 'signed-in' THEN ARRAY['signed-in', 'leaders', 'staff']
    WHEN 'leaders' THEN ARRAY['leaders', 'staff']
    WHEN 'staff' THEN ARRAY['staff']
    ELSE ARRAY[]::text[] END
$$;

ALTER TABLE idk.articles DROP CONSTRAINT articles_state_check, DROP CONSTRAINT articles_check1,
  DROP CONSTRAINT articles_kind_check,
  ADD COLUMN campuses text[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD COLUMN audiences text[] NOT NULL DEFAULT ARRAY[]::text[],
  -- An article row is one variant; the family key groups variants without exposing inaccessible rows.
  ADD COLUMN family_id uuid,
  ADD COLUMN kb_number integer GENERATED ALWAYS AS IDENTITY UNIQUE,
  ADD COLUMN proposer_id text,
  ADD COLUMN reviewed_at timestamptz;
ALTER TABLE idk.revisions ADD COLUMN audiences text[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD COLUMN campuses text[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD COLUMN article_kind text,
  ADD COLUMN article_state text,
  ADD COLUMN agent_path text,
  ADD COLUMN agent_commit text,
  ADD CONSTRAINT revision_agent_version CHECK (
    (agent_path IS NULL AND agent_commit IS NULL) OR
    (agent_path IS NOT NULL AND agent_commit IS NOT NULL AND length(agent_path) <= 500
      AND agent_path ~ '^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$'
      AND agent_path !~ '(^|/)\.{1,2}(/|$)'
      AND agent_commit ~ '^[0-9a-f]{40}$')
  ),
  ADD COLUMN authorship text CHECK (authorship IN ('fully-ai', 'partially-ai', 'human'));
ALTER TABLE idk.escalations ADD COLUMN audiences text[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD COLUMN campuses text[] NOT NULL DEFAULT ARRAY[]::text[];
ALTER TABLE idk.assets ADD COLUMN audiences text[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD COLUMN article_id uuid REFERENCES idk.articles (id);
CREATE INDEX assets_article ON idk.assets (article_id);

-- Tables are FORCE RLS for the runtime. The deployment migrator may own them but is not assumed
-- to have BYPASSRLS. Relax FORCE only during this transaction (not RLS or any runtime grant).
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['articles','revisions','assets','escalations','article_related','contributions','gap_cases'] LOOP
    EXECUTE format('ALTER TABLE idk.%I NO FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
INSERT INTO idk.article_related (article_id, related_id)
  SELECT id, replacement_id FROM idk.articles WHERE state = 'superseded' AND replacement_id IS NOT NULL
  ON CONFLICT DO NOTHING;
UPDATE idk.articles SET family_id = id, audiences = idk.expand_audience(audience),
  campuses = CASE lower(btrim(campus))
    WHEN 'mnl' THEN ARRAY['MNL'] WHEN 'manila' THEN ARRAY['MNL']
    WHEN 'bne' THEN ARRAY['BNE'] WHEN 'brisbane' THEN ARRAY['BNE']
    WHEN 'sel' THEN ARRAY['SEL'] WHEN 'seoul' THEN ARRAY['SEL']
    ELSE CASE WHEN campus IS NULL THEN ARRAY['MNL','BNE','SEL'] ELSE ARRAY[]::text[] END END,
  state = CASE WHEN state = 'active' AND (campus IS NULL OR lower(btrim(campus)) IN
      ('mnl','manila','bne','brisbane','sel','seoul')) THEN 'active' ELSE 'inactive' END;
UPDATE idk.revisions r SET audiences = a.audiences, campuses = a.campuses, article_kind = a.kind,
  article_state = a.state, authorship = CASE WHEN r.ai_authored THEN 'partially-ai' ELSE NULL END
  FROM idk.articles a WHERE a.id = r.article_id;
UPDATE idk.escalations e SET audiences = idk.expand_audience(e.audience), campuses = a.campuses
  FROM idk.articles a WHERE a.id = e.article_id;
UPDATE idk.assets SET audiences = idk.expand_audience(audience);
-- Old assets had no trustworthy owning article. Their migrated exact audiences are retained;
-- until B3 explicitly binds an asset to an article via publication, it is not served to readers.

ALTER TABLE idk.articles ALTER COLUMN family_id SET NOT NULL,
  ALTER COLUMN family_id SET DEFAULT gen_random_uuid();
CREATE INDEX articles_family ON idk.articles (family_id);
ALTER TABLE idk.articles
  ADD CONSTRAINT article_audiences_v2 CHECK (cardinality(audiences) > 0 AND idk.fixed_set(audiences, ARRAY['signed-in','leaders','staff','admins'])),
  ADD CONSTRAINT article_campuses_v2 CHECK (idk.fixed_set(campuses, ARRAY['MNL','BNE','SEL']) AND (state = 'inactive' OR cardinality(campuses) > 0)),
  ADD CONSTRAINT article_state_v2 CHECK (state IN ('active','inactive','proposed','outdated')),
  ADD CONSTRAINT article_proposer_v2 CHECK (state <> 'proposed' OR proposer_id IS NOT NULL),
  ADD CONSTRAINT article_kind_v2 CHECK (kind ~ '^[a-z][a-z0-9 -]{0,63}$');
ALTER TABLE idk.revisions
  ADD CONSTRAINT revision_audiences_v2 CHECK (idk.fixed_set(audiences, ARRAY['signed-in','leaders','staff','admins'])),
  ADD CONSTRAINT revision_campuses_v2 CHECK (idk.fixed_set(campuses, ARRAY['MNL','BNE','SEL']));
ALTER TABLE idk.assets ADD CONSTRAINT asset_audiences_v2 CHECK (idk.fixed_set(audiences, ARRAY['signed-in','leaders','staff','admins']));
ALTER TABLE idk.escalations
  ADD CONSTRAINT escalation_audiences_v2 CHECK (idk.fixed_set(audiences, ARRAY['signed-in','leaders','staff','admins'])),
  ADD CONSTRAINT escalation_campuses_v2 CHECK (idk.fixed_set(campuses, ARRAY['MNL','BNE','SEL']));
DROP INDEX idk.article_node;
CREATE INDEX article_node ON idk.articles (node_id) WHERE state IN ('active','outdated');

-- The complete, resolved View at intake; missing (older rows) denies publishing a scoped result.
ALTER TABLE idk.gap_cases ADD COLUMN view_scope jsonb;
ALTER TABLE idk.gap_answers ADD COLUMN view_scope jsonb;
ALTER TABLE idk.contributions ADD COLUMN view_scope jsonb,
  ADD COLUMN proposed_audiences text[], ADD COLUMN proposed_campuses text[],
  ADD CONSTRAINT proposal_audiences CHECK (idk.fixed_set(proposed_audiences, ARRAY['signed-in','leaders','staff','admins'])),
  ADD CONSTRAINT proposal_campuses CHECK (idk.fixed_set(proposed_campuses, ARRAY['MNL','BNE','SEL']));
REVOKE UPDATE, DELETE ON idk.contributions FROM idk_app;
CREATE INDEX contributions_limit ON idk.contributions (owner_id, created_at DESC);

-- Use exact allowlists, not ranking or fallbacks. Scope is set locally from the verified actor.
-- A malformed entry invalidates the whole scope (and an unset scope allows nothing).
CREATE FUNCTION idk.view_pairs() RETURNS text[] LANGUAGE sql STABLE SET search_path = pg_catalog, idk AS $$
  SELECT CASE WHEN idk.fixed_set(pairs, ARRAY['MNL:signed-in','MNL:leaders','MNL:staff','MNL:admins',
    'BNE:signed-in','BNE:leaders','BNE:staff','BNE:admins','SEL:signed-in','SEL:leaders','SEL:staff','SEL:admins']) THEN pairs ELSE NULL END
    FROM (SELECT coalesce(string_to_array(nullif(current_setting('idk.view_pairs', true), ''), ','), '{}') AS pairs) x
$$;
CREATE FUNCTION idk.scope_valid() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, idk AS $$
  SELECT coalesce(idk.actor() IS NOT NULL AND idk.view_pairs() IS NOT NULL
    AND current_setting('idk.view_wide', true) IN ('0','1') AND current_setting('idk.knowledge_bot', true) IN ('0','1')
    AND idk.fixed_set(coalesce(string_to_array(nullif(current_setting('idk.edit_campuses', true), ''), ','), '{}'),
      ARRAY['MNL','BNE','SEL']), false)
$$;
CREATE FUNCTION idk.is_knowledge_bot() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, idk AS $$
  SELECT idk.scope_valid() AND current_setting('idk.knowledge_bot', true) = '1'
$$;
CREATE FUNCTION idk.can_view(campuses text[], audiences text[]) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, idk AS $$
  SELECT coalesce(idk.scope_valid() AND cardinality(campuses) > 0 AND cardinality(audiences) > 0 AND
    (idk.is_knowledge_bot() OR (cardinality(campuses) = 3 AND 'signed-in' = ANY(audiences)
      AND current_setting('idk.view_wide', true) = '1')
      OR EXISTS (SELECT 1 FROM unnest(campuses) c CROSS JOIN unnest(audiences) t WHERE c || ':' || t = ANY(idk.view_pairs()))), false)
$$;
CREATE FUNCTION idk.can_edit(campuses text[], audiences text[]) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, idk AS $$
  SELECT coalesce(idk.is_knowledge_bot() OR (idk.can_view(campuses, audiences) AND campuses <@
    coalesce(string_to_array(nullif(current_setting('idk.edit_campuses', true), ''), ','), '{}')), false)
$$;
CREATE FUNCTION idk.article_view(campuses text[], audiences text[], state text, proposer text) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, idk AS $$
  SELECT CASE state
    WHEN 'proposed' THEN idk.scope_valid() AND (idk.is_knowledge_bot() OR coalesce(proposer = idk.actor(), false))
    WHEN 'inactive' THEN idk.is_knowledge_bot()
    WHEN 'active' THEN idk.can_view(campuses, audiences)
    WHEN 'outdated' THEN idk.can_view(campuses, audiences)
    ELSE false END
$$;

DROP POLICY readable ON idk.articles;
CREATE POLICY readable ON idk.articles FOR SELECT TO idk_app USING (idk.article_view(campuses, audiences, state, proposer_id));
CREATE OR REPLACE FUNCTION idk.article_visible(a uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, idk AS $$
  SELECT EXISTS (SELECT 1 FROM idk.articles WHERE id = a AND idk.article_view(campuses, audiences, state, proposer_id))
$$;
CREATE FUNCTION idk.article_editable(a uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, idk AS $$
  SELECT EXISTS (SELECT 1 FROM idk.articles WHERE id = a AND idk.article_view(campuses, audiences, state, proposer_id)
    AND idk.can_edit(campuses, audiences))
$$;

CREATE FUNCTION idk.revision_uses_asset(blocks jsonb, asset text) RETURNS boolean
  LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT blocks @> jsonb_build_array(jsonb_build_object('t','figure','asset',asset))
    OR blocks @> jsonb_build_array(jsonb_build_object('t','gallery','items',jsonb_build_array(jsonb_build_object('asset',asset))))
    OR blocks @> jsonb_build_array(jsonb_build_object('t','downloads','items',jsonb_build_array(jsonb_build_object('asset',asset))))
    OR blocks @> jsonb_build_array(jsonb_build_object('t','steps','items',jsonb_build_array(
      jsonb_build_object('figure',jsonb_build_object('asset',asset)))))
$$;
DROP POLICY readable ON idk.assets;
CREATE POLICY readable ON idk.assets FOR SELECT TO idk_app USING (state = 'approved' AND article_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM idk.articles a JOIN idk.revisions r ON r.article_id = a.id AND r.id = a.published_revision_id
    WHERE a.id = assets.article_id AND a.state IN ('active','outdated')
      AND idk.can_view(a.campuses, a.audiences) AND idk.can_view(r.campuses, r.audiences)
      AND (idk.revision_uses_asset(r.blocks, assets.id) OR (idk.can_edit(a.campuses, a.audiences) AND EXISTS (
        SELECT 1 FROM idk.revisions history WHERE history.article_id = a.id AND history.change <> 'contribution'
          AND idk.can_view(history.campuses, history.audiences) AND idk.revision_uses_asset(history.blocks, assets.id)
      )))));

DROP POLICY live ON idk.activity_events;
CREATE POLICY live ON idk.activity_events FOR SELECT TO idk_app USING (expires_at > now() AND EXISTS (
  SELECT 1 FROM idk.articles a WHERE a.id = article_id AND a.state IN ('active','outdated')
    AND idk.can_view(a.campuses, a.audiences)));

-- Suggestions are private even when a section owner receives a separate escalation.
DROP POLICY readable ON idk.revisions;
CREATE POLICY readable ON idk.revisions FOR SELECT TO idk_app USING (idk.article_visible(article_id) AND (
  (change = 'contribution' AND author_kind = 'person' AND author_id = idk.actor()) OR
  (change = 'contribution' AND author_kind = 'worker' AND idk.can_view(campuses, audiences) AND EXISTS (
    SELECT 1 FROM idk.escalations e WHERE e.article_id = revisions.article_id AND e.proposal_revision_id = revisions.id
  )) OR
  (change <> 'contribution' AND (idk.is_knowledge_bot()
    OR idk.can_view(campuses, audiences) OR EXISTS (SELECT 1 FROM idk.articles a WHERE a.id = article_id
      AND a.state = 'proposed' AND a.proposer_id = idk.actor())))));
CREATE FUNCTION idk.revision_visible(a uuid, r uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, idk AS $$
  SELECT EXISTS (SELECT 1 FROM idk.revisions WHERE article_id = a AND id = r)
$$;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['revision_contributors','revision_sources','endorsements','article_checks','publication_audit','validation_receipts'] LOOP
    EXECUTE format('DROP POLICY readable ON idk.%I', t);
    EXECUTE format('CREATE POLICY readable ON idk.%I FOR SELECT TO idk_app USING (idk.revision_visible(article_id, revision_id))', t);
  END LOOP;
END $$;

-- Every direct publication uses scoped Edit. Section ownership still determines who may decide
-- escalations, but no longer gives authority to publish outside that person's Edit scope.
GRANT UPDATE (audiences, campuses, state, kind) ON idk.articles TO idk_app;
GRANT SELECT (enabled, audience_keys, campus_keys) ON idk.source_registry TO idk_app;
DROP POLICY owner_publish ON idk.articles;
CREATE POLICY scoped_edit ON idk.articles FOR UPDATE TO idk_app
  USING (idk.can_edit(campuses, audiences)) WITH CHECK (idk.can_edit(campuses, audiences));

CREATE FUNCTION idk.check_variant_move() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, idk AS $$
BEGIN
  IF current_user = 'idk_app' AND NOT idk.is_knowledge_bot() AND EXISTS (
    SELECT 1 FROM unnest(NEW.campuses) c CROSS JOIN unnest(NEW.audiences) t
    WHERE (c <> ALL(OLD.campuses) OR t <> ALL(OLD.audiences)) AND c || ':' || t <> ALL(idk.view_pairs())
  ) THEN
    RAISE EXCEPTION 'Variant move is outside Edit scope' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER scoped_variant_move BEFORE UPDATE OF audiences, campuses ON idk.articles
  FOR EACH ROW EXECUTE FUNCTION idk.check_variant_move();

DROP POLICY owner_publish ON idk.revisions;
CREATE POLICY scoped_edit ON idk.revisions FOR INSERT TO idk_app
  WITH CHECK (change <> 'contribution' AND idk.article_editable(article_id) AND idk.can_edit(campuses, audiences)
    AND ((author_kind = 'person' AND author_id = idk.actor()) OR
      (change = 'rolled-back' AND rollback_of_revision_id IS NOT NULL)));
DROP POLICY owner_publish ON idk.revision_sources;
CREATE POLICY scoped_edit ON idk.revision_sources FOR INSERT TO idk_app WITH CHECK (idk.article_editable(article_id));
DROP POLICY owner_publish ON idk.revision_contributors;
CREATE POLICY scoped_edit ON idk.revision_contributors FOR INSERT TO idk_app WITH CHECK (idk.article_editable(article_id));
DROP POLICY owner_publish ON idk.section_aliases;
CREATE POLICY scoped_edit ON idk.section_aliases TO idk_app
  USING (idk.article_editable(article_id)) WITH CHECK (idk.article_editable(article_id));
DROP POLICY owner_publish ON idk.publication_audit;
CREATE POLICY scoped_edit ON idk.publication_audit FOR INSERT TO idk_app
  WITH CHECK (actor_kind = 'person' AND actor_id = idk.actor() AND idk.article_editable(article_id));

-- No person can stamp. Legacy person stamps remain historical records, not bot endorsements.
DROP POLICY own_stamp ON idk.endorsements;
DROP POLICY own_stamp_withdraw ON idk.endorsements;
REVOKE INSERT, UPDATE ON idk.endorsements FROM idk_app;
ALTER TABLE idk.endorsements RENAME COLUMN person_id TO endorser_id;
ALTER TABLE idk.endorsements ADD COLUMN endorser_kind text NOT NULL DEFAULT 'legacy-person'
  CHECK (endorser_kind IN ('legacy-person','bot'));
GRANT INSERT, UPDATE (withdrawn_at) ON idk.endorsements TO idk_worker;
CREATE POLICY bot_stamps ON idk.endorsements FOR INSERT TO idk_worker WITH CHECK (endorser_kind = 'bot' AND endorser_id = idk.actor());
CREATE POLICY bot_withdraws ON idk.endorsements FOR UPDATE TO idk_worker USING (endorser_kind = 'bot' AND endorser_id = idk.actor())
  WITH CHECK (endorser_kind = 'bot' AND endorser_id = idk.actor());

CREATE OR REPLACE FUNCTION idk.owns_article(a uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, idk AS $$
  SELECT idk.article_visible(a) AND EXISTS (SELECT 1 FROM idk.articles ar
    JOIN idk.taxonomy_nodes n ON n.id = ar.node_id LEFT JOIN idk.taxonomy_nodes p ON p.id = n.parent_id
    WHERE ar.id = a AND (n.owner_person_id = idk.actor() OR (n.kind = 'subtopic' AND p.owner_person_id = idk.actor())))
$$;
DROP POLICY owner ON idk.escalations;
CREATE POLICY owner ON idk.escalations TO idk_app
  USING (idk.can_view(campuses, audiences) AND idk.owns_article(article_id))
  WITH CHECK (idk.can_view(campuses, audiences) AND idk.owns_article(article_id) AND decided_by = idk.actor());

-- Revocation and moves must affect SD projections, not just queries run directly as idk_app.
CREATE OR REPLACE FUNCTION idk.people_named(p_ids text[]) RETURNS TABLE (person_id text, display_name text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, idk AS $$
  SELECT p.person_id, p.display_name FROM idk.people p
  WHERE idk.actor() IS NOT NULL AND cardinality(p_ids) <= 500 AND p.person_id = ANY (p_ids)
    AND (p.person_id = idk.actor()
      OR EXISTS (SELECT 1 FROM idk.revisions r JOIN idk.articles a ON a.id = r.article_id
        WHERE r.author_kind = 'person' AND r.author_id = p.person_id AND r.change <> 'contribution'
          AND idk.article_view(a.campuses, a.audiences, a.state, a.proposer_id) AND idk.can_view(r.campuses, r.audiences))
      OR EXISTS (SELECT 1 FROM idk.publication_audit pa JOIN idk.articles a ON a.id = pa.article_id
        JOIN idk.revisions r ON r.article_id = pa.article_id AND r.id = pa.revision_id
        WHERE pa.actor_kind = 'person' AND pa.actor_id = p.person_id
          AND idk.article_view(a.campuses, a.audiences, a.state, a.proposer_id) AND idk.can_view(r.campuses, r.audiences)))
  ORDER BY p.person_id
$$;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['articles','revisions','assets','escalations','article_related','contributions','gap_cases'] LOOP
    EXECUTE format('ALTER TABLE idk.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
ALTER TABLE idk.articles DROP COLUMN campus, DROP COLUMN audience, DROP COLUMN replacement_id;
ALTER TABLE idk.revisions DROP COLUMN ai_authored;
ALTER TABLE idk.assets DROP COLUMN audience;
ALTER TABLE idk.escalations DROP COLUMN audience;
COMMIT;
