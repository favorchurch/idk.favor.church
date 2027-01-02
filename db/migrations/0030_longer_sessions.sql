-- An assistant a person connected to idk stays connected between uses, so its sealed entry in
-- idk.sessions must outlive a day. Additive only; earlier migrations are not edited.
--
-- Only the ceiling moves. Entries are still sealed, still reached one exact key hash at a time through
-- migration 0017's functions, still expire, and are still purged by the same job. Browser sessions
-- keep their one-day limit in the service, which picks the limit per store.
BEGIN;

DO $$
DECLARE ceiling text;
BEGIN
  SELECT conname INTO STRICT ceiling FROM pg_constraint
    WHERE conrelid = 'idk.sessions'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%created_at%';
  EXECUTE format('ALTER TABLE idk.sessions DROP CONSTRAINT %I', ceiling);
END $$;
ALTER TABLE idk.sessions ADD CONSTRAINT sessions_lifetime
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '90 days');

COMMIT;
