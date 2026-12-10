BEGIN;
ALTER TABLE idk.usage_cache ADD COLUMN vendor_limit_usd numeric(18,6) CHECK (vendor_limit_usd IS NULL OR vendor_limit_usd > 0);
COMMIT;
