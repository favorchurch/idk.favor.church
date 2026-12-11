-- idk access policy: which capabilities a grant row may carry.
-- `read-signed-in`, `ask` and `request` are decided in code, so a row naming one of them is refused.
-- The rows this migration once added were retired by 0020 and are not kept here. A database that
-- applied the earlier text is accepted by scripts/db-migrate.mjs (EARLIER_TEXT).
BEGIN;

ALTER TABLE idk.capability_grants ADD CONSTRAINT capability_grants_grantable
  CHECK (capability NOT IN ('read-signed-in', 'ask', 'request'));

COMMIT;
