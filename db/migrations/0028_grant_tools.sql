-- A bot link keeps the tools its operator approved (holiday list, b3-private #173). Until now a
-- link gained every tool added to its bot's configured list, with no new approval. Each grant now
-- records the tool names shown on the consent page when it was approved; a link may use only those
-- that its bot is still configured for. A grant from before this change has no list (NULL) and
-- follows the configured list as before, so no link loses or gains anything by this migration.
--
-- Additive only. The worker's table-level INSERT on idk.oauth_grants (0014) covers the new column,
-- and there is no UPDATE grant on it, so a grant's list never changes after approval: a wider list
-- needs a new approval, which supersedes the old grant.
BEGIN;
ALTER TABLE idk.oauth_grants ADD COLUMN tools text[]
  CHECK (tools IS NULL OR (cardinality(tools) <= 200 AND array_position(tools, NULL) IS NULL));
COMMIT;
