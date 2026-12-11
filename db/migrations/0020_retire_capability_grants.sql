-- Rock's idk Access Map is the capability source. Retain the old rows for audit and rollback,
-- but remove runtime access so a stale database table cannot silently grant capabilities.
REVOKE SELECT ON idk.capability_grants FROM idk_app;
DROP POLICY IF EXISTS read_all ON idk.capability_grants;
COMMENT ON TABLE idk.capability_grants IS 'Retired grant source; Rock idk Access Map is authoritative.';
