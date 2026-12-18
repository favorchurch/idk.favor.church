// Which recorded migration checksums scripts/db-migrate.mjs accepts. Kept apart so it can be tested.
// Migrations whose text was shortened after they were applied: the checksum of the earlier text a
// database may have recorded, and the checksum of the one current text that replaced it. Both must
// match, so a later edit to the file still fails here. Only for text with no effect on a current
// database. Everything else needs a new migration.
const EARLIER_TEXT = new Map([
  ['0011_capability_grants_proposed.sql', {
    earlier: 'aa60f2c1cee8e6724845666f8d56836108322b7c9d5167739310635093f5d094',
    current: 'fa6c6ce62048bfa6ba6eda615733bf1894f096433e86b95dc33aa946d549151b',
  }],
]);
/** True when the recorded checksum matches this text, or is the known earlier text of exactly this text. */
export function acceptsApplied(name, recorded, sha) {
  if (recorded === sha) return true;
  const known = EARLIER_TEXT.get(name);
  return known !== undefined && recorded === known.earlier && sha === known.current;
}
