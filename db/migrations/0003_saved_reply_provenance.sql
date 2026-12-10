-- Saved knowledge-derived replies must not outlive their view entitlement.
BEGIN;
ALTER TABLE idk.messages
  ADD COLUMN assistant_provenance text NOT NULL DEFAULT 'unclassified',
  ADD CHECK (assistant_provenance IN ('unclassified', 'independent', 'knowledge')),
  ADD CHECK (role = 'assistant' OR assistant_provenance = 'unclassified'),
  ADD UNIQUE (owner_id, conversation_id, id, assistant_provenance);

CREATE TABLE idk.saved_reply_dependencies (
  owner_id text NOT NULL,
  conversation_id uuid NOT NULL,
  message_id uuid NOT NULL,
  assistant_provenance text NOT NULL DEFAULT 'knowledge' CHECK (assistant_provenance = 'knowledge'),
  article_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  PRIMARY KEY (owner_id, conversation_id, message_id, article_id, revision_id),
  FOREIGN KEY (owner_id, conversation_id, message_id, assistant_provenance)
    REFERENCES idk.messages (owner_id, conversation_id, id, assistant_provenance) ON DELETE CASCADE,
  FOREIGN KEY (article_id, revision_id) REFERENCES idk.revisions (article_id, id)
);
REVOKE ALL ON idk.saved_reply_dependencies FROM PUBLIC;
ALTER TABLE idk.saved_reply_dependencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE idk.saved_reply_dependencies FORCE ROW LEVEL SECURITY;
-- A knowledge row with zero dependencies fails closed at projection. Record replies and all
-- their (including inherited) dependencies in one trusted app transaction, never from a client.
COMMIT;
