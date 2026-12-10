BEGIN;

CREATE TABLE idk.source_registry (
  id text PRIMARY KEY,
  version text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  audience_keys text[] NOT NULL,
  campus_keys text[] NOT NULL,
  covers_central boolean NOT NULL DEFAULT false,
  connector_key text NOT NULL -- maps to separately configured allowlisted connector; no credentials
);
CREATE TABLE idk.revision_sources (
  article_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  source_id text NOT NULL REFERENCES idk.source_registry (id),
  source_version text NOT NULL,
  evidence_id text NOT NULL,
  collected_at timestamptz NOT NULL,
  PRIMARY KEY (article_id, revision_id, source_id, evidence_id),
  FOREIGN KEY (article_id, revision_id) REFERENCES idk.revisions (article_id, id)
);
CREATE TABLE idk.validation_receipts (
  id uuid PRIMARY KEY,
  article_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  policy_version text NOT NULL,
  verdict text NOT NULL CHECK (verdict IN ('eligible', 'blocked', 'exception')),
  checked_at timestamptz NOT NULL,
  review_due_at timestamptz NOT NULL CHECK (review_due_at > checked_at),
  FOREIGN KEY (article_id, revision_id) REFERENCES idk.revisions (article_id, id)
);
CREATE INDEX validation_recency ON idk.validation_receipts (article_id, revision_id, checked_at DESC);

-- Append only under the future runtime role; commit with pointer change and an outbox item.
CREATE TABLE idk.publication_audit (
  id uuid PRIMARY KEY,
  article_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  previous_revision_id uuid,
  generation bigint NOT NULL CHECK (generation > 0),
  action text NOT NULL CHECK (action IN ('publish', 'recover')),
  actor_kind text NOT NULL CHECK (actor_kind IN ('person', 'worker')),
  actor_id text NOT NULL,
  occurred_at timestamptz NOT NULL,
  UNIQUE (article_id, generation),
  UNIQUE (article_id, id),
  FOREIGN KEY (article_id, revision_id) REFERENCES idk.revisions (article_id, id),
  FOREIGN KEY (article_id, previous_revision_id) REFERENCES idk.revisions (article_id, id)
);

CREATE TABLE idk.gap_submissions (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  reviewed_text text NOT NULL CHECK (length(reviewed_text) BETWEEN 1 AND 12000),
  consent_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'researching', 'resolved', 'no-answer', 'escalated')),
  classification text CHECK (classification IN ('not-knowledge', 'informational', 'actionable')),
  article_id uuid REFERENCES idk.articles (id),
  work_item_ref text,
  UNIQUE (owner_id, digest),
  UNIQUE (owner_id, id, digest)
);
CREATE TABLE idk.gap_previews (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  reviewed_text text CHECK (length(reviewed_text) BETWEEN 1 AND 12000),
  expires_at timestamptz NOT NULL,
  confirmed_submission_id uuid,
  CHECK ((confirmed_submission_id IS NULL) = (reviewed_text IS NOT NULL)),
  FOREIGN KEY (owner_id, confirmed_submission_id, digest) REFERENCES idk.gap_submissions (owner_id, id, digest)
);

CREATE TABLE idk.steward_jobs (
  id uuid PRIMARY KEY,
  candidate_key text NOT NULL UNIQUE,
  stage text NOT NULL CHECK (stage IN ('candidate', 'research', 'draft', 'validate', 'publish',
    'maintain', 'recover', 'complete', 'exception')),
  gap_id uuid REFERENCES idk.gap_submissions (id),
  article_id uuid REFERENCES idk.articles (id),
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  next_run_at timestamptz NOT NULL,
  lease_holder text,
  lease_until timestamptz,
  fence bigint NOT NULL DEFAULT 0 CHECK (fence >= 0),
  CHECK ((lease_holder IS NULL) = (lease_until IS NULL))
);
CREATE INDEX steward_due ON idk.steward_jobs (next_run_at) WHERE stage NOT IN ('complete', 'exception');
CREATE TABLE idk.job_audit (
  job_id uuid NOT NULL REFERENCES idk.steward_jobs (id),
  ordinal bigint NOT NULL CHECK (ordinal > 0),
  worker_id text NOT NULL,
  stage text NOT NULL,
  reason_code text NOT NULL,
  occurred_at timestamptz NOT NULL,
  PRIMARY KEY (job_id, ordinal)
);
CREATE TABLE idk.steward_outbox (
  idempotency_key text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('knowledge-publication', 'steward-notice', 'steward-work-item')),
  record_id uuid NOT NULL,
  next_attempt_at timestamptz NOT NULL,
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  delivered_at timestamptz,
  receipt_ref text
);
CREATE TABLE idk.activity_watermarks (
  article_id uuid PRIMARY KEY REFERENCES idk.articles (id),
  sequence bigint NOT NULL CHECK (sequence >= 0),
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  kind text NOT NULL CHECK (kind IN ('drafting', 'revising', 'researching', 'reading',
    'reasoning', 'verifying', 'published', 'uncertain', 'idle')),
  CHECK (expires_at > issued_at AND expires_at <= issued_at + CASE WHEN kind = 'published'
    THEN interval '5 seconds' ELSE interval '30 seconds' END)
);
CREATE TABLE idk.activity_dedupe (
  article_id uuid NOT NULL REFERENCES idk.articles (id),
  event_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  publication_id uuid UNIQUE,
  PRIMARY KEY (article_id, event_id),
  FOREIGN KEY (article_id, publication_id) REFERENCES idk.publication_audit (article_id, id)
);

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
COMMIT;
