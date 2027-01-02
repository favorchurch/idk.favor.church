-- One off switch per bot (holiday list, b3-private #173): an operator can turn one bot off, and
-- on again, without cutting its link or stopping every bot. The switch is a row in
-- idk.kill_switches named `bot-<name>` (worker:duet is `bot-duet`); no row means on. 0019 let the
-- operator path change only `model-calls`. It may now also set a bot's switch, as a person, in their
-- own name. Never `steward`, never `model-calls` by this policy, and never by a bot. The application
-- audits each change (`admin.bot.on`, `admin.bot.off`) in the same transaction. A bot switch is never
-- deleted: turning a bot on sets `engaged = false`, so the row keeps who set it last.
--
-- Additive only: two policies. The worker's INSERT and UPDATE on the table come from 0019.
BEGIN;
CREATE POLICY operator_sets_bot ON idk.kill_switches FOR INSERT TO idk_worker
  WITH CHECK (name LIKE 'bot-%' AND idk.actor() LIKE 'person:%' AND set_by = idk.actor());
CREATE POLICY operator_changes_bot ON idk.kill_switches FOR UPDATE TO idk_worker
  USING (name LIKE 'bot-%' AND idk.actor() LIKE 'person:%')
  WITH CHECK (name LIKE 'bot-%' AND idk.actor() LIKE 'person:%' AND set_by = idk.actor());
COMMIT;
