BEGIN;
DO $$ BEGIN
  IF (SELECT count(*) FROM idk.articles WHERE
    (slug = 'scope-wide' AND campuses = '{MNL,BNE,SEL}' AND audiences = '{signed-in,leaders,staff}' AND state = 'active') OR
    (slug = 'scope-mnl' AND campuses = '{MNL}' AND audiences = '{leaders,staff}' AND state = 'active') OR
    (slug = 'scope-bne' AND campuses = '{BNE}' AND audiences = '{staff}' AND state = 'inactive') OR
    (slug = 'scope-sel' AND campuses = '{SEL}' AND audiences = '{staff}' AND state = 'inactive') OR
    (slug = 'scope-unknown' AND campuses = '{}' AND state = 'inactive')) <> 5 THEN
    RAISE EXCEPTION 'v2 article migration drifted';
  END IF;
  IF NOT EXISTS (SELECT FROM idk.article_related WHERE article_id = '10000000-0000-0000-0000-000000000004'
    AND related_id = '10000000-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'Replacement link lost'; END IF;
  IF NOT EXISTS (SELECT FROM idk.revisions WHERE title = 'Synthetic wide' AND authorship IS NULL)
    OR NOT EXISTS (SELECT FROM idk.revisions WHERE title = 'Synthetic MNL' AND authorship = 'partially-ai') THEN
    RAISE EXCEPTION 'v2 authorship migration drifted'; END IF;
  IF NOT EXISTS (SELECT FROM idk.assets WHERE id = 'synthetic-asset' AND audiences = '{staff}' AND article_id IS NULL)
    OR NOT EXISTS (SELECT FROM idk.escalations WHERE audiences = '{leaders,staff}' AND campuses = '{MNL}') THEN
    RAISE EXCEPTION 'v2 asset or escalation migration drifted'; END IF;
END $$;
-- Variants keep independent identities, revisions and scope even within one family.
INSERT INTO idk.articles (id, slug, audience, category, section, family_id, audiences, campuses)
SELECT '10000000-0000-0000-0000-000000000006', 'scope-admin', 'staff', category, section, family_id,
  ARRAY['admins'], ARRAY['MNL'] FROM idk.articles WHERE slug = 'scope-mnl';
DO $$ BEGIN
  IF (SELECT count(DISTINCT kb_number) FROM idk.articles WHERE family_id = '10000000-0000-0000-0000-000000000002') <> 2
    THEN RAISE EXCEPTION 'Variants must have separate KB numbers'; END IF;
END $$;
UPDATE idk.articles SET kind = 'custom kind', state = 'outdated' WHERE slug = 'scope-mnl';
SET LOCAL ROLE idk_app;
SET LOCAL idk.actor_id = 'person:tester';
-- Legacy scalar tier GUC deliberately alone first. It is not proof of the actor's campus.
SET LOCAL idk.audiences = 'staff,leaders,signed-in';
DO $$ BEGIN
  IF EXISTS (SELECT FROM idk.articles) THEN RAISE EXCEPTION 'Unset scope opened the wall'; END IF;
END $$;
SET LOCAL idk.view_pairs = 'SEL:leaders';
SET LOCAL idk.view_wide = '0';
SET LOCAL idk.knowledge_bot = '0';
SET LOCAL idk.edit_campuses = '';
DO $$ BEGIN
  IF EXISTS (SELECT FROM idk.articles WHERE slug <> 'scope-wide') OR EXISTS (SELECT FROM idk.assets)
    OR EXISTS (SELECT FROM idk.people_named(ARRAY['person:narrow'])) THEN RAISE EXCEPTION 'View wall leaked'; END IF;
END $$;
SET LOCAL idk.view_pairs = 'MNL:leaders,invalid';
DO $$ BEGIN
  IF EXISTS (SELECT FROM idk.articles) THEN RAISE EXCEPTION 'Malformed scope opened the wall'; END IF;
END $$;
SET LOCAL idk.view_pairs = 'MNL:leaders';
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM idk.articles WHERE slug = 'scope-mnl' AND state = 'outdated')
    OR NOT EXISTS (SELECT FROM idk.people_named(ARRAY['person:narrow'])) THEN RAISE EXCEPTION 'In-scope View refused'; END IF;
  IF EXISTS (SELECT FROM idk.articles WHERE slug = 'scope-admin') THEN RAISE EXCEPTION 'Hidden variant leaked'; END IF;
  IF has_table_privilege(current_user, 'idk.endorsements', 'INSERT') THEN RAISE EXCEPTION 'Person can endorse'; END IF;
END $$;
SET LOCAL idk.view_pairs = 'MNL:admins,MNL:staff';
DO $$ BEGIN
  IF (SELECT count(*) FROM idk.articles WHERE family_id = '10000000-0000-0000-0000-000000000002') <> 2
    THEN RAISE EXCEPTION 'A reader should see both variants they can View'; END IF;
END $$;
SET LOCAL idk.view_pairs = '';
SET LOCAL idk.view_wide = '1';
DO $$ BEGIN
  IF (SELECT count(*) FROM idk.articles) <> 1 OR NOT EXISTS (SELECT FROM idk.articles WHERE slug = 'scope-wide') THEN
    RAISE EXCEPTION 'No-campus targeting drifted'; END IF;
END $$;
ROLLBACK;
