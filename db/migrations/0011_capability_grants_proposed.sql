-- idk access policy (founder, 2026-12-10, idk #55 and #63) and the proposed Rock Security mapping.
-- Forward-only; 0004 and 0005 are not edited. See docs/architecture/idk-authorization.md for the
-- evidence behind every id below.
--
-- 1. Policy capabilities are not grant rows. `read-signed-in` belongs to every active Rock person
--    who signs in, with no group. `ask` and `request` follow Ask Rock's rule (anyone Rock lets see
--    internal Rock: Internal Homepage, Page 12, then the Rock RMS site, Site 1), decided in code
--    from Rock's own View rules. A row naming one of them could only confuse, so it is refused.
-- 2. The internal (`read-leaders`) and staff (`read-staff`) tiers map to Rock Security roles.
--    Ids were read on rock-preview on 2026-12-10 and differ from production for one role.
-- 3. `contribute`, `endorse`, `decide-escalation` and `operate` stay explicit: no row until the
--    groups are named (proposed: new `GLB | idk ...` roles). Until then nobody holds them.
--
-- Preview rows only. Production rows are the commented block at the end, applied only through
-- production activation, which is a separate gate.
BEGIN;

ALTER TABLE idk.capability_grants ADD CONSTRAINT capability_grants_grantable
  CHECK (capability NOT IN ('read-signed-in', 'ask', 'request'));

INSERT INTO idk.capability_grants (capability, rock_group_id, environment, note, added_by, added_at) VALUES
  -- Staff tier: actual staff and executive-level roles (the Org Chart's staff nodes). Not
  -- volunteers, not leaders, not "staff-like" access.
  ('read-staff', 46,     'preview', 'GLB Executive Staff (Global Staff root, Org Chart)', 'migration 0011 (idk #55)', '2026-12-10T00:00:00Z'),
  ('read-staff', 171691, 'preview', 'MNL Executive Staff (production id 224744)',        'migration 0011 (idk #55)', '2026-12-10T00:00:00Z'),
  ('read-staff', 103370, 'preview', 'GLB Senior Pastors',                                 'migration 0011 (idk #55)', '2026-12-10T00:00:00Z'),
  ('read-staff', 32894,  'preview', 'MNL Staff',                                          'migration 0011 (idk #55)', '2026-12-10T00:00:00Z'),
  ('read-staff', 32899,  'preview', 'BNE Staff',                                          'migration 0011 (idk #55)', '2026-12-10T00:00:00Z'),
  ('read-staff', 32903,  'preview', 'SEL Staff',                                          'migration 0011 (idk #55)', '2026-12-10T00:00:00Z'),
  ('read-staff', 32895,  'preview', 'MNL Pastors',                                        'migration 0011 (idk #55)', '2026-12-10T00:00:00Z'),
  ('read-staff', 32900,  'preview', 'BNE Pastors',                                        'migration 0011 (idk #55)', '2026-12-10T00:00:00Z'),
  ('read-staff', 33131,  'preview', 'SEL Pastors',                                        'migration 0011 (idk #55)', '2026-12-10T00:00:00Z'),
  -- Internal tier: ministry-team leaders and captains (the Team Rosters bridge roles, synced
  -- from Overall Head / Unit Head / Team Lead / Captain / Potential Captain), and volunteers or
  -- admins with staff-like Rock access who are not staff.
  ('read-leaders', 24379,  'preview', 'MNL Team Rosters (ministry-team leaders and captains)', 'migration 0011 (idk #55)', '2026-12-10T00:00:00Z'),
  ('read-leaders', 34441,  'preview', 'BNE Team Rosters (ministry-team leaders and captains)', 'migration 0011 (idk #55)', '2026-12-10T00:00:00Z'),
  ('read-leaders', 34442,  'preview', 'SEL Team Rosters (ministry-team leaders and captains)', 'migration 0011 (idk #55)', '2026-12-10T00:00:00Z'),
  ('read-leaders', 33130,  'preview', 'BNE Volunteer Staff (volunteers, staff-level access)',  'migration 0011 (idk #55)', '2026-12-10T00:00:00Z'),
  ('read-leaders', 33132,  'preview', 'SEL Volunteer Staff (volunteers, staff-level access)',  'migration 0011 (idk #55)', '2026-12-10T00:00:00Z'),
  ('read-leaders', 57919,  'preview', 'MNL Department Admins (staff-like access)',             'migration 0011 (idk #55)', '2026-12-10T00:00:00Z'),
  ('read-leaders', 57920,  'preview', 'BNE Department Admins (staff-like access)',             'migration 0011 (idk #55)', '2026-12-10T00:00:00Z'),
  ('read-leaders', 57921,  'preview', 'SEL Department Admins (staff-like access)',             'migration 0011 (idk #55)', '2026-12-10T00:00:00Z'),
  ('read-leaders', 103375, 'preview', 'GLB Department Admins (staff-like access)',             'migration 0011 (idk #55)', '2026-12-10T00:00:00Z')
ON CONFLICT (capability, rock_group_id, environment) DO NOTHING;

COMMIT;

-- ---------------------------------------------------------------- production (GATED, not applied)
-- Production activation is a separate gate (idk #55). Ids read on rock.favor.church on 2026-12-10,
-- security-role groups only. Re-read them at activation: a role renamed or re-created changes its
-- id. Apply as a new reviewed migration, never by uncommenting this one (its text is checksummed).
--
-- INSERT INTO idk.capability_grants (capability, rock_group_id, environment, note, added_by, added_at) VALUES
--   ('read-staff',   46,     'production', 'GLB Executive Staff (Global Staff root)', ...),
--   ('read-staff',   224744, 'production', 'MNL Executive Staff (preview id 171691)', ...),
--   ('read-staff',   103370, 'production', 'GLB Senior Pastors', ...),
--   ('read-staff',   32894,  'production', 'MNL Staff', ...),
--   ('read-staff',   32899,  'production', 'BNE Staff', ...),
--   ('read-staff',   32903,  'production', 'SEL Staff', ...),
--   ('read-staff',   32895,  'production', 'MNL Pastors', ...),
--   ('read-staff',   32900,  'production', 'BNE Pastors', ...),
--   ('read-staff',   33131,  'production', 'SEL Pastors', ...),
--   ('read-leaders', 24379,  'production', 'MNL Team Rosters', ...),
--   ('read-leaders', 34441,  'production', 'BNE Team Rosters', ...),
--   ('read-leaders', 34442,  'production', 'SEL Team Rosters', ...),
--   ('read-leaders', 33130,  'production', 'BNE Volunteer Staff', ...),
--   ('read-leaders', 33132,  'production', 'SEL Volunteer Staff', ...),
--   ('read-leaders', 57919,  'production', 'MNL Department Admins', ...),
--   ('read-leaders', 57920,  'production', 'BNE Department Admins', ...),
--   ('read-leaders', 57921,  'production', 'SEL Department Admins', ...),
--   ('read-leaders', 103375, 'production', 'GLB Department Admins', ...);
