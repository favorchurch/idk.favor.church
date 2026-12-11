-- Gold-stamped application schema (ADR 0019). Reconciles Sol's proposed 0001-0003 with
-- design pass 3: stars only (no bookmarks), the knowledge tree, reading paths, helpfulness by
-- version, durable requests and spend, gap receipts kept apart from Bananabot's record, jobs,
-- audit and B3 activity. PostgreSQL 17 compatible. Synthetic data only in tests.
BEGIN;

-- Roles are created by the provisioning procedure (db/README.md), not here, because a shared
-- Supabase project needs them created by its owner. Grants below are applied only if they exist.

-- ---------------------------------------------------------------- the design removed bookmarks
DROP TABLE idk.bookmarks;

-- ---------------------------------------------------------------- the knowledge tree
CREATE TABLE idk.taxonomy_nodes (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),  -- stable; survives a rename
  kind text NOT NULL CHECK (kind IN ('category', 'section', 'subtopic')),
  parent_id text REFERENCES idk.taxonomy_nodes (id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  summary text NOT NULL DEFAULT '',
  position integer NOT NULL DEFAULT 0,
  owner_person_id text,               -- the section's owner, for stamps and rare escalations
  retired_at timestamptz,
  CHECK ((kind = 'category') = (parent_id IS NULL))
);
CREATE TABLE idk.taxonomy_aliases (
  alias text PRIMARY KEY,             -- an old address segment that must keep working
  node_id text NOT NULL REFERENCES idk.taxonomy_nodes (id)
);

ALTER TABLE idk.articles
  ADD COLUMN kind text NOT NULL DEFAULT 'guide'
    CHECK (kind IN ('guide', 'sop', 'tutorial', 'troubleshooting', 'policy', 'reference', 'onboarding')),
  ADD COLUMN node_id text REFERENCES idk.taxonomy_nodes (id),
  ADD COLUMN first_published_at timestamptz,
  ADD COLUMN current_version integer NOT NULL DEFAULT 0 CHECK (current_version >= 0),
  ADD COLUMN watch_state text CHECK (watch_state IN ('checking', 'escalated')),
  ADD COLUMN watch_reason text,       -- safe for every reader of the article
  ADD CONSTRAINT article_audience CHECK (audience IN ('signed-in', 'leaders', 'staff'));
CREATE INDEX article_node ON idk.articles (node_id) WHERE state = 'active';

CREATE TABLE idk.article_slug_aliases (
  slug text PRIMARY KEY CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  article_id uuid NOT NULL REFERENCES idk.articles (id)
);

ALTER TABLE idk.revisions
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  ADD COLUMN summary text NOT NULL DEFAULT '',
  ADD COLUMN change text NOT NULL DEFAULT 'published'
    CHECK (change IN ('published', 'updated', 'corrected', 'rolled-back', 'contribution')),
  ADD COLUMN note text NOT NULL DEFAULT '',
  ADD COLUMN base_revision_id uuid,   -- the version the writer had open; null for a new article
  ADD COLUMN rollback_of_revision_id uuid,
  ADD COLUMN ai_authored boolean NOT NULL DEFAULT false,  -- drives the AI line in the frame
  ADD FOREIGN KEY (article_id, base_revision_id) REFERENCES idk.revisions (article_id, id),
  ADD FOREIGN KEY (article_id, rollback_of_revision_id) REFERENCES idk.revisions (article_id, id);
CREATE UNIQUE INDEX revision_version ON idk.revisions (article_id, version)
  WHERE change <> 'contribution';

-- Section links: block ids are the anchors. A reworded heading keeps its id; an id that had to
-- change leaves an alias so a copied link still lands.
CREATE TABLE idk.section_aliases (
  article_id uuid NOT NULL REFERENCES idk.articles (id),
  alias text NOT NULL CHECK (alias ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  anchor text NOT NULL CHECK (anchor ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  PRIMARY KEY (article_id, alias)
);

CREATE TABLE idk.article_related (
  article_id uuid NOT NULL REFERENCES idk.articles (id),
  related_id uuid NOT NULL REFERENCES idk.articles (id),
  position integer NOT NULL DEFAULT 0,
  PRIMARY KEY (article_id, related_id),
  CHECK (article_id <> related_id)
);

-- The last automatic check, one per published revision. Separate from a stamp.
CREATE TABLE idk.article_checks (
  article_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  checked_at timestamptz NOT NULL,
  result text NOT NULL CHECK (result IN ('match', 'changed', 'unreachable')),
  PRIMARY KEY (article_id, revision_id, checked_at),
  FOREIGN KEY (article_id, revision_id) REFERENCES idk.revisions (article_id, id)
);

ALTER TABLE idk.endorsements ADD COLUMN withdrawn_at timestamptz;

CREATE TABLE idk.reading_paths (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title text NOT NULL,
  summary text NOT NULL DEFAULT '',
  position integer NOT NULL DEFAULT 0,
  retired_at timestamptz
);
CREATE TABLE idk.reading_path_items (
  path_id text NOT NULL REFERENCES idk.reading_paths (id) ON DELETE CASCADE,
  ordinal integer NOT NULL CHECK (ordinal > 0),
  article_id uuid NOT NULL REFERENCES idk.articles (id),
  PRIMARY KEY (path_id, ordinal),
  UNIQUE (path_id, article_id)
);

-- Approved article assets: a picture or file is placed by id, never by address.
CREATE TABLE idk.assets (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  kind text NOT NULL CHECK (kind IN ('image', 'file')),
  media_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 26214400),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  object_key text NOT NULL UNIQUE,
  audience text NOT NULL CHECK (audience IN ('signed-in', 'leaders', 'staff')),
  width integer,
  height integer,
  created_by_kind text NOT NULL CHECK (created_by_kind IN ('person', 'worker')),
  created_by_id text NOT NULL,
  created_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'approved', 'rejected', 'retired'))
);

-- Reader flags and contributions.
CREATE TABLE idk.contributions (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  article_id uuid NOT NULL REFERENCES idk.articles (id),
  revision_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('draft', 'checking', 'published', 'escalated', 'returned')),
  outcome text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  FOREIGN KEY (article_id, revision_id) REFERENCES idk.revisions (article_id, id)
);
CREATE INDEX contribution_owner ON idk.contributions (owner_id, updated_at DESC);

CREATE TABLE idk.escalations (
  id uuid PRIMARY KEY,
  article_id uuid NOT NULL REFERENCES idk.articles (id),
  node_id text REFERENCES idk.taxonomy_nodes (id),
  audience text NOT NULL CHECK (audience IN ('signed-in', 'leaders', 'staff')),
  reason text NOT NULL CHECK (reason IN ('conflict', 'restricted-source', 'policy')),
  summary text NOT NULL,
  why text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(evidence) = 'array'),
  proposal_revision_id uuid,
  raised_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'decided')),
  decided_by text,
  decided_at timestamptz,
  decision text CHECK (decision IN ('publish', 'keep')),
  decision_note text,
  decided_against_revision_id uuid,   -- the version the decider had on screen
  FOREIGN KEY (article_id, proposal_revision_id) REFERENCES idk.revisions (article_id, id),
  CHECK ((status = 'decided') = (decided_at IS NOT NULL))
);

-- ---------------------------------------------------------------- a reader's own corner
ALTER TABLE idk.preferences
  ADD COLUMN history_paused boolean NOT NULL DEFAULT false,
  ADD COLUMN campus text,
  ADD COLUMN suggestions boolean NOT NULL DEFAULT true,
  ADD COLUMN quick_links text[],
  ADD COLUMN signals_off text[] NOT NULL DEFAULT '{}',
  ADD COLUMN dismissed text[] NOT NULL DEFAULT '{}',
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE idk.stars ADD COLUMN starred_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE idk.reading_history
  ADD COLUMN version integer,
  ADD COLUMN progress real NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 1);
CREATE UNIQUE INDEX reading_latest ON idk.reading_history (owner_id, article_id);

-- One answer per person per article version. Bananabot reads counts only (helpfulness_counts).
CREATE TABLE idk.helpfulness (
  owner_id text NOT NULL,
  article_id uuid NOT NULL REFERENCES idk.articles (id),
  version integer NOT NULL CHECK (version > 0),
  value text NOT NULL CHECK (value IN ('useful', 'not')),
  note text CHECK (note IS NULL OR length(note) <= 2000),
  answered_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, article_id, version),
  CHECK (value = 'not' OR note IS NULL)
);
CREATE VIEW idk.helpfulness_counts WITH (security_barrier) AS
  SELECT article_id, version,
         count(*) FILTER (WHERE value = 'useful') AS useful,
         count(*) FILTER (WHERE value = 'not') AS not_useful
  FROM idk.helpfulness GROUP BY article_id, version;
-- Notes reach Bananabot without a name through this view only.
CREATE VIEW idk.helpfulness_notes WITH (security_barrier) AS
  SELECT article_id, version, note, date_trunc('day', answered_at) AS answered_on
  FROM idk.helpfulness WHERE note IS NOT NULL;

CREATE TABLE idk.checklist_ticks (
  owner_id text NOT NULL,
  article_id uuid NOT NULL REFERENCES idk.articles (id),
  checklist_id text NOT NULL,
  item integer NOT NULL CHECK (item >= 0),
  ticked_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, article_id, checklist_id, item)
);

-- ---------------------------------------------------------------- conversations and messages
ALTER TABLE idk.conversations
  ADD COLUMN started_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE idk.messages
  ADD COLUMN status text NOT NULL DEFAULT 'complete'
    CHECK (status IN ('streaming', 'complete', 'stopped', 'failed')),
  ADD COLUMN turn_id uuid,            -- a reply is addressed by its own id, never by position
  ADD COLUMN client_key text,         -- the browser's idempotency key for a person's message
  ADD COLUMN detail jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(detail) = 'object'),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
CREATE UNIQUE INDEX message_client_key ON idk.messages (owner_id, conversation_id, client_key)
  WHERE client_key IS NOT NULL;
CREATE INDEX message_order ON idk.messages (owner_id, conversation_id, sent_at, id);
CREATE INDEX conversation_title_search ON idk.conversations (owner_id, lower(title) text_pattern_ops);

ALTER TABLE idk.attachments
  ADD COLUMN name text NOT NULL DEFAULT '' CHECK (length(name) <= 255),
  ADD COLUMN kind text NOT NULL DEFAULT 'file' CHECK (kind IN ('image', 'file')),
  ADD COLUMN sha256 text CHECK (sha256 IS NULL OR sha256 ~ '^[a-f0-9]{64}$'),
  ADD COLUMN message_id uuid;

-- ---------------------------------------------------------------- requests (durable; PR 43)
CREATE TABLE idk.request_drafts (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  conversation_id uuid NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  state text NOT NULL CHECK (state IN ('drafting', 'needs_information', 'ready_for_review',
    'submitting', 'submitted', 'action_required')),
  template_id text NOT NULL,
  template_version text NOT NULL,
  title text NOT NULL DEFAULT '',
  fields jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(fields) = 'array'),
  destination jsonb NOT NULL CHECK (jsonb_typeof(destination) = 'object'),
  attachment_ids uuid[] NOT NULL DEFAULT '{}',
  -- A confirmation covers one revision and one fingerprint; any edit clears it.
  confirmed_revision integer,
  confirmed_fingerprint text CHECK (confirmed_fingerprint IS NULL OR confirmed_fingerprint ~ '^[a-f0-9]{64}$'),
  confirmed_at timestamptz,
  -- A turn holds this claim while it may change the draft; a late turn whose claim is stale
  -- writes nothing.
  turn_claim uuid,
  problem jsonb,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  FOREIGN KEY (owner_id, conversation_id) REFERENCES idk.conversations (owner_id, id),
  CHECK ((confirmed_revision IS NULL) = (confirmed_fingerprint IS NULL)),
  CHECK (confirmed_revision IS NULL OR confirmed_revision = revision OR state IN ('submitting', 'submitted', 'action_required'))
);
CREATE UNIQUE INDEX one_open_draft ON idk.request_drafts (owner_id, conversation_id)
  WHERE state NOT IN ('submitted');

-- Filing: one row per confirmed fingerprint. 'uncertain' blocks another filing until an
-- authoritative reconciliation says what happened (a negative lookup is not proof).
CREATE TABLE idk.filing_attempts (
  id uuid PRIMARY KEY,
  draft_id uuid NOT NULL REFERENCES idk.request_drafts (id),
  owner_id text NOT NULL,
  revision integer NOT NULL,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  idempotency_key text NOT NULL UNIQUE,
  state text NOT NULL CHECK (state IN ('pending', 'filed', 'failed', 'uncertain')),
  destination jsonb NOT NULL,
  acting_as text NOT NULL,            -- the delegated identity named in the confirmation
  started_at timestamptz NOT NULL,
  settled_at timestamptz,
  receipt_reference text,             -- authoritative Basecamp record, read back
  receipt_url text,
  failure_code text,
  reconcile_after timestamptz,
  UNIQUE (draft_id, fingerprint),
  CHECK ((state = 'filed') = (receipt_reference IS NOT NULL))
);
CREATE UNIQUE INDEX one_live_filing ON idk.filing_attempts (draft_id)
  WHERE state IN ('pending', 'uncertain', 'filed');

-- Delegated Basecamp OAuth grants: references only. Token material lives in the secret store.
CREATE TABLE idk.delegated_grants (
  owner_id text NOT NULL,
  provider text NOT NULL CHECK (provider IN ('basecamp')),
  account_ref text NOT NULL,
  display_name text NOT NULL,
  secret_ref text NOT NULL,
  scopes text[] NOT NULL DEFAULT '{}',
  granted_at timestamptz NOT NULL,
  revoked_at timestamptz,
  PRIMARY KEY (owner_id, provider)
);

-- ---------------------------------------------------------------- model spend (durable)
CREATE TABLE idk.spend_periods (
  period_start date PRIMARY KEY,      -- the 23rd that opens the period
  limit_micros bigint NOT NULL CHECK (limit_micros >= 0),
  reserved_micros bigint NOT NULL DEFAULT 0 CHECK (reserved_micros >= 0),
  settled_micros bigint NOT NULL DEFAULT 0 CHECK (settled_micros >= 0)
);
CREATE TABLE idk.spend_entries (
  call_id text PRIMARY KEY,
  period_start date NOT NULL REFERENCES idk.spend_periods (period_start),
  principal text NOT NULL CHECK (principal IN ('ask', 'steward')),
  model text NOT NULL,
  reserved_micros bigint NOT NULL CHECK (reserved_micros >= 0),
  settled_micros bigint,
  state text NOT NULL CHECK (state IN ('reserved', 'settled', 'unknown')),
  created_at timestamptz NOT NULL,
  settled_at timestamptz
);
-- One row every instance reads: a tripped latch stops paid calls everywhere.
CREATE TABLE idk.kill_switches (
  name text PRIMARY KEY CHECK (name ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  engaged boolean NOT NULL,
  reason text NOT NULL DEFAULT '',
  set_by text NOT NULL,
  set_at timestamptz NOT NULL
);

-- ---------------------------------------------------------------- questions sent to Bananabot
-- Sol's preview/submission pair is replaced: the asker's receipt and Bananabot's record are
-- two rows, so Bananabot's copy can be emptied while the asker keeps their receipt.
DROP TABLE idk.gap_previews;
ALTER TABLE idk.steward_jobs DROP COLUMN gap_id;
DROP TABLE idk.gap_submissions;

CREATE TABLE idk.gap_receipts (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  conversation_id uuid NOT NULL,
  message_id uuid,
  sent_at timestamptz NOT NULL,
  shared text NOT NULL CHECK (shared IN ('summary', 'conversation')),
  shared_description text NOT NULL,   -- "You shared a summary you approved, and no files."
  question text NOT NULL CHECK (length(question) BETWEEN 1 AND 2000),  -- the asker's own copy
  status text NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'researching', 'answered', 'working', 'closed', 'withdrawn')),
  outcome text,
  article_id uuid REFERENCES idk.articles (id),
  work_item_reference text,
  work_item_title text,
  told_founder boolean NOT NULL DEFAULT false,
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  updated_at timestamptz NOT NULL,
  UNIQUE (owner_id, digest),
  FOREIGN KEY (owner_id, conversation_id) REFERENCES idk.conversations (owner_id, id),
  CHECK (status <> 'answered' OR article_id IS NOT NULL)
);
CREATE INDEX gap_owner ON idk.gap_receipts (owner_id, updated_at DESC);

CREATE TABLE idk.gap_cases (
  id uuid PRIMARY KEY,
  receipt_id uuid NOT NULL UNIQUE REFERENCES idk.gap_receipts (id),
  -- Exactly the confirmed payload. Null once withdrawn or closed: the content is gone.
  payload jsonb CHECK (payload IS NULL OR jsonb_typeof(payload) = 'object'),
  attachment_ids uuid[] NOT NULL DEFAULT '{}',
  triage text CHECK (triage IN ('knowledge', 'operational', 'both', 'neither')),
  status text NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'researching', 'answered', 'working', 'closed', 'withdrawn')),
  cleared_at timestamptz,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CHECK ((payload IS NULL) = (cleared_at IS NOT NULL)),
  CHECK (status NOT IN ('withdrawn', 'closed') OR payload IS NULL)
);
ALTER TABLE idk.steward_jobs ADD COLUMN gap_case_id uuid REFERENCES idk.gap_cases (id);

-- Bananabot's own Basecamp work items. Never a person's request.
CREATE TABLE idk.steward_work_items (
  id uuid PRIMARY KEY,
  gap_case_id uuid REFERENCES idk.gap_cases (id),
  title text NOT NULL,
  state text NOT NULL CHECK (state IN ('proposed', 'opening', 'opened', 'failed', 'disabled')),
  reference text,
  opened_at timestamptz,
  created_at timestamptz NOT NULL
);

-- ---------------------------------------------------------------- generic jobs, audit, activity
CREATE TABLE idk.jobs (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind ~ '^[a-z0-9]+([.-][a-z0-9]+)*$'),
  dedupe_key text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(payload) = 'object'),
  run_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'done', 'failed', 'dead')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 8 CHECK (max_attempts > 0),
  lease_holder text,
  lease_until timestamptz,
  fence bigint NOT NULL DEFAULT 0,
  last_error text,
  owner_kind text CHECK (owner_kind IN ('person', 'worker')),  -- a job carries its owner
  owner_id text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (kind, dedupe_key),
  CHECK ((lease_holder IS NULL) = (lease_until IS NULL))
);
CREATE INDEX job_due ON idk.jobs (run_at) WHERE state IN ('queued', 'running');

-- Append-only. About actions on records; never a log of what people read.
CREATE TABLE idk.audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL,
  actor_kind text NOT NULL CHECK (actor_kind IN ('person', 'worker', 'system')),
  actor_id text NOT NULL,
  action text NOT NULL,
  target_kind text NOT NULL,
  target_id text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(detail) = 'object')
);
CREATE INDEX audit_target ON idk.audit_log (target_kind, target_id, occurred_at);

-- What B3 shows. Labels are written for every viewer of `audience`; no titles of articles the
-- viewer cannot read are ever resolved from here, only ids filtered at read time.
CREATE TABLE idk.activity_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('drafting', 'revising', 'researching', 'reading',
    'reasoning', 'verifying', 'published', 'uncertain', 'idle')),
  article_id uuid REFERENCES idk.articles (id),
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  CHECK (expires_at > issued_at AND expires_at <= issued_at + interval '10 minutes')
);
CREATE INDEX activity_live ON idk.activity_events (expires_at);

-- Rock Security group -> idk capability. Versioned; every change audited.
CREATE TABLE idk.capability_grants (
  capability text NOT NULL CHECK (capability IN ('read-signed-in', 'read-leaders', 'read-staff',
    'ask', 'request', 'contribute', 'endorse', 'decide-escalation', 'operate')),
  rock_group_id integer NOT NULL CHECK (rock_group_id > 0),
  environment text NOT NULL CHECK (environment IN ('preview', 'production')),
  note text NOT NULL DEFAULT '',
  added_by text NOT NULL,
  added_at timestamptz NOT NULL,
  PRIMARY KEY (capability, rock_group_id, environment)
);

-- Everything new is closed by default, like 0001-0003.
DO $$
DECLARE table_name regclass;
BEGIN
  FOR table_name IN SELECT oid::regclass FROM pg_class WHERE relnamespace = 'idk'::regnamespace
    AND relkind = 'r' AND NOT relrowsecurity
  LOOP
    EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', table_name);
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', table_name);
  END LOOP;
END $$;
REVOKE ALL ON idk.helpfulness_counts, idk.helpfulness_notes FROM PUBLIC;

COMMIT;
