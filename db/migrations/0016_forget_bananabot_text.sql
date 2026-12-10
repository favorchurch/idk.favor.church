-- Traceable, not recorded (founder, 2026-12-10): when a person takes a question back, the jobs it
-- cancels drop Bananabot's wording for a digest and a length. The asker's role may already cancel
-- its own jobs (0009, policy cancel_own); it now may also rewrite their payload while doing so.
BEGIN;
GRANT UPDATE (payload) ON idk.jobs TO idk_app;
COMMIT;
