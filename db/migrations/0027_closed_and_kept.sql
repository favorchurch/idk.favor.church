BEGIN;
-- A deployment that keeps what people sent (IDK_STEWARD_KEEP_SUBMISSIONS) closes a question and
-- keeps it, so a closed question may still hold its content. cleared_at still says whether the
-- content is gone (gap_case_content_cleared), and a deployment without that setting still empties
-- a question when it is closed.
ALTER TABLE idk.gap_cases DROP CONSTRAINT gap_case_closed_empty;
-- The asker's receipt says whether B3 kept what they sent after closing it.
GRANT SELECT (cleared_at) ON idk.gap_cases TO idk_app;
COMMIT;
