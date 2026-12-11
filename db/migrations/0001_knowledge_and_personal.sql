-- Proposed offline schema. No hosting bindings, app credentials, automatic grants or data.
BEGIN;
CREATE SCHEMA idk;
REVOKE ALL ON SCHEMA idk FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA idk REVOKE ALL ON TABLES FROM PUBLIC;

CREATE TABLE idk.articles (
  id uuid PRIMARY KEY,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  audience text NOT NULL CHECK (audience <> ''),
  campus text,
  category text NOT NULL,
  section text NOT NULL,
  topics text[] NOT NULL DEFAULT '{}',
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'deprecated', 'superseded')),
  replacement_id uuid REFERENCES idk.articles (id),
  CHECK (replacement_id IS NULL OR replacement_id <> id),
  CHECK (state <> 'superseded' OR replacement_id IS NOT NULL),
  published_revision_id uuid,
  generation bigint NOT NULL DEFAULT 0 CHECK (generation >= 0)
);

CREATE TABLE idk.revisions (
  article_id uuid NOT NULL REFERENCES idk.articles (id),
  id uuid NOT NULL,
  title text NOT NULL,
  schema_version integer NOT NULL CHECK (schema_version > 0),
  blocks jsonb NOT NULL CHECK (jsonb_typeof(blocks) = 'array'),
  author_kind text NOT NULL CHECK (author_kind IN ('person', 'worker')),
  author_id text NOT NULL,
  created_at timestamptz NOT NULL,
  -- Produced from renderable/searchable text only, never raw JSON or a prompt.
  search_document tsvector NOT NULL DEFAULT ''::tsvector,
  PRIMARY KEY (article_id, id)
);
ALTER TABLE idk.articles ADD FOREIGN KEY (id, published_revision_id) REFERENCES idk.revisions (article_id, id);
CREATE INDEX revision_fts ON idk.revisions USING gin (search_document);

CREATE TABLE idk.revision_contributors (
  article_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  contributor_kind text NOT NULL CHECK (contributor_kind IN ('person', 'worker')),
  contributor_id text NOT NULL,
  PRIMARY KEY (article_id, revision_id, contributor_kind, contributor_id),
  FOREIGN KEY (article_id, revision_id) REFERENCES idk.revisions (article_id, id)
);
CREATE TABLE idk.endorsements (
  article_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  person_id text NOT NULL,
  endorsed_at timestamptz NOT NULL,
  PRIMARY KEY (article_id, revision_id, person_id),
  FOREIGN KEY (article_id, revision_id) REFERENCES idk.revisions (article_id, id)
);

CREATE TABLE idk.conversations (
  owner_id text NOT NULL,
  id uuid NOT NULL,
  title text NOT NULL,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, id)
);
CREATE INDEX conversation_recency ON idk.conversations (owner_id, updated_at DESC);
CREATE TABLE idk.messages (
  owner_id text NOT NULL,
  conversation_id uuid NOT NULL,
  id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('person', 'assistant')),
  body text NOT NULL,
  sent_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, conversation_id, id),
  FOREIGN KEY (owner_id, conversation_id) REFERENCES idk.conversations (owner_id, id) ON DELETE CASCADE
);
CREATE TABLE idk.preferences (
  owner_id text PRIMARY KEY,
  rock_usage_personalization boolean NOT NULL DEFAULT false
);
CREATE TABLE idk.stars (
  owner_id text NOT NULL,
  article_id uuid NOT NULL REFERENCES idk.articles (id),
  PRIMARY KEY (owner_id, article_id)
);
CREATE TABLE idk.bookmarks (
  owner_id text NOT NULL,
  article_id uuid NOT NULL REFERENCES idk.articles (id),
  section_key text NOT NULL,
  PRIMARY KEY (owner_id, article_id, section_key)
);
CREATE TABLE idk.reading_history (
  owner_id text NOT NULL,
  article_id uuid NOT NULL REFERENCES idk.articles (id),
  section_key text,
  viewed_at timestamptz NOT NULL,
  id uuid PRIMARY KEY
);
CREATE INDEX reading_recency ON idk.reading_history (owner_id, viewed_at DESC);
-- Private contribution history is projected by actor ID from revisions / revision_contributors;
-- only include resources still readable by the viewer. There is no communal history table.

CREATE TABLE idk.attachments (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  conversation_id uuid NOT NULL,
  object_key text NOT NULL UNIQUE,
  media_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at = created_at + interval '720 hours'),
  state text NOT NULL CHECK (state IN ('pending', 'quarantined', 'ready', 'rejected', 'purged')),
  cleanup_verified_at timestamptz,
  CHECK ((state = 'purged') = (cleanup_verified_at IS NOT NULL)),
  -- Keep inventory if a conversation is deleted: purge/tombstone first; do not cascade keys away.
  FOREIGN KEY (owner_id, conversation_id) REFERENCES idk.conversations (owner_id, id)
);
CREATE INDEX attachments_purge ON idk.attachments (expires_at) WHERE cleanup_verified_at IS NULL;
CREATE TABLE idk.attachment_objects (
  attachment_id uuid NOT NULL REFERENCES idk.attachments (id),
  object_key text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('preview', 'extraction', 'temporary', 'quarantine'))
);

-- No permissive policies and no application grants in this draft.
DO $$
DECLARE table_name regclass;
BEGIN
  FOR table_name IN SELECT oid::regclass FROM pg_class WHERE relnamespace = 'idk'::regnamespace AND relkind = 'r'
  LOOP
    EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', table_name);
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', table_name);
  END LOOP;
END $$;
COMMIT;
