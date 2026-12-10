-- Knowledge lane (ADR 0019, docs/architecture/idk-knowledge.md). What the knowledge routes and the
-- publisher need on top of 0004 and 0005:
--   1. Search over plain renderable text, with snippets, never over raw JSON.
--   2. Display labels for cited sources, readable only where a visible revision cites them.
--   3. Unpublished text (a person's contribution, B3's proposal) is not readable by other readers.
--   4. A person may store their own contribution, and the owner of a section may publish a decided
--      proposal there. Nothing else a person does writes shared knowledge.
--   5. Owners of a section see and decide the escalations raised there.
--   6. Readers may see who published each version (for the "Published by" line and history).
-- Invariant the service keeps: a revision whose change is not 'contribution' was created by the
-- publisher in the same transaction that published it. Unpublished text is always 'contribution'.
BEGIN;

-- 1. Search text: the plain words of title, summary and blocks, written by the publisher.
ALTER TABLE idk.revisions ADD COLUMN search_text text NOT NULL DEFAULT '';

-- Citations are numbered ([^1] is the first source), so a revision's sources have an order.
ALTER TABLE idk.revision_sources ADD COLUMN position integer NOT NULL DEFAULT 0 CHECK (position >= 0);

-- 2. Source labels.
ALTER TABLE idk.source_registry
  ADD COLUMN title text NOT NULL DEFAULT '' CHECK (length(title) <= 200),
  ADD COLUMN kind text NOT NULL DEFAULT 'Guidelines'
    CHECK (kind IN ('Basecamp', 'Decision record', 'Rock', 'A person', 'Guidelines'));
GRANT SELECT (id, title, kind) ON idk.source_registry TO idk_app;
CREATE POLICY cited ON idk.source_registry FOR SELECT TO idk_app
  USING (EXISTS (SELECT 1 FROM idk.revision_sources rs WHERE rs.source_id = source_registry.id));

-- Ownership of the section an article sits in (a subtopic's owner is its section's).
CREATE FUNCTION idk.owns_article(a uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT idk.actor() IS NOT NULL AND EXISTS (
    SELECT 1 FROM idk.articles ar
    JOIN idk.taxonomy_nodes n ON n.id = ar.node_id
    LEFT JOIN idk.taxonomy_nodes p ON p.id = n.parent_id
    WHERE ar.id = a AND ar.audience = ANY (idk.audiences())
      AND (n.owner_person_id = idk.actor() OR (n.kind = 'subtopic' AND p.owner_person_id = idk.actor())))
$$;
GRANT EXECUTE ON FUNCTION idk.owns_article(uuid) TO idk_app;
-- An owner may write knowledge only while deciding an open escalation about the article.
CREATE FUNCTION idk.owner_deciding(a uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT idk.owns_article(a) AND EXISTS (
    SELECT 1 FROM idk.escalations e WHERE e.article_id = a AND e.status = 'open')
$$;
GRANT EXECUTE ON FUNCTION idk.owner_deciding(uuid) TO idk_app;

-- 5. Escalations, for the owner of the section only.
GRANT SELECT ON idk.escalations TO idk_app;
GRANT UPDATE (status, decided_by, decided_at, decision, decision_note, decided_against_revision_id)
  ON idk.escalations TO idk_app;
CREATE POLICY owner ON idk.escalations TO idk_app
  USING (audience = ANY (idk.audiences()) AND idk.owns_article(article_id))
  WITH CHECK (audience = ANY (idk.audiences()) AND idk.owns_article(article_id) AND decided_by = idk.actor());

-- 3. Unpublished text: its writer, and the owner deciding an escalation about it, and nobody else.
DROP POLICY readable ON idk.revisions;
CREATE POLICY readable ON idk.revisions FOR SELECT TO idk_app
  USING (idk.article_visible(article_id) AND (change <> 'contribution'
    OR (author_kind = 'person' AND author_id = idk.actor())
    OR (idk.owns_article(article_id) AND EXISTS (SELECT 1 FROM idk.escalations e
               WHERE e.article_id = revisions.article_id AND e.proposal_revision_id = revisions.id))));

-- 4. A person's contribution: their own words, against an article they may read.
GRANT INSERT ON idk.revisions TO idk_app;
CREATE POLICY contribute ON idk.revisions FOR INSERT TO idk_app
  WITH CHECK (change = 'contribution' AND author_kind = 'person' AND author_id = idk.actor()
    AND idk.article_visible(article_id));
-- An owner publishing a decided proposal in their own section.
CREATE POLICY owner_publish ON idk.revisions FOR INSERT TO idk_app
  WITH CHECK (change <> 'contribution' AND idk.owner_deciding(article_id));
GRANT UPDATE (published_revision_id, generation, current_version, first_published_at, watch_state, watch_reason)
  ON idk.articles TO idk_app;
CREATE POLICY owner_publish ON idk.articles FOR UPDATE TO idk_app
  USING (idk.owner_deciding(id)) WITH CHECK (idk.owner_deciding(id));
GRANT INSERT ON idk.revision_sources, idk.revision_contributors TO idk_app;
CREATE POLICY owner_publish ON idk.revision_sources FOR INSERT TO idk_app WITH CHECK (idk.owner_deciding(article_id));
CREATE POLICY owner_publish ON idk.revision_contributors FOR INSERT TO idk_app WITH CHECK (idk.owner_deciding(article_id));
GRANT SELECT, INSERT, UPDATE ON idk.section_aliases TO idk_app;
CREATE POLICY owner_publish ON idk.section_aliases TO idk_app
  USING (idk.owner_deciding(article_id)) WITH CHECK (idk.owner_deciding(article_id));

-- 6. Who published each version. The actor of a publication is a writer or B3, never a reader.
GRANT SELECT, INSERT ON idk.publication_audit TO idk_app;
CREATE POLICY readable ON idk.publication_audit FOR SELECT TO idk_app USING (idk.article_visible(article_id));
CREATE POLICY owner_publish ON idk.publication_audit FOR INSERT TO idk_app
  WITH CHECK (actor_kind = 'person' AND actor_id = idk.actor() AND idk.owner_deciding(article_id));

COMMIT;
