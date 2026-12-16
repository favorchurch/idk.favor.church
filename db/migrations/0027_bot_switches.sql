-- One on and off switch per bot (founder, 2026-12-17): a bot stays connected until an operator turns
-- it off. The switch is a row in idk.kill_switches named `bot-<name>`; no row means on. 0019 let the
-- operator path change only `model-calls`. It may now also set a bot's switch, as a person, in their
-- own name. Never `steward` or `knowledge-publish`, and never by a bot. The application audits each
-- change (`admin.bot.on`, `admin.bot.off`) in the same transaction.
BEGIN;
CREATE POLICY operator_sets_bot ON idk.kill_switches FOR INSERT TO idk_worker
  WITH CHECK (name LIKE 'bot-%' AND idk.actor() LIKE 'person:%' AND set_by = idk.actor());
CREATE POLICY operator_changes_bot ON idk.kill_switches FOR UPDATE TO idk_worker
  USING (name LIKE 'bot-%' AND idk.actor() LIKE 'person:%')
  WITH CHECK (name LIKE 'bot-%' AND idk.actor() LIKE 'person:%' AND set_by = idk.actor());
COMMIT;
