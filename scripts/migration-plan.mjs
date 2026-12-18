// How scripts/db-migrate.mjs runs one migration file so that its record is written in the same
// transaction as its changes. Kept apart so it can be tested. The files themselves never change:
// their checksums are recorded (see migration-checksums.mjs).

const CONTROL = /^\s*(BEGIN|COMMIT|END|ROLLBACK|START\s+TRANSACTION|ABORT)\b[^;]*;\s*(--.*)?$/i;
const BLANK_OR_COMMENT = /^\s*(--.*)?$/;

/**
 * The statements of a migration without its own `BEGIN;` and `COMMIT;`, so the runner can add the
 * record before committing. A file that is one transaction (first statement `BEGIN;`, last
 * `COMMIT;`, no other transaction control) or none at all qualifies. Anything else, or anything
 * that cannot run in a transaction (`CONCURRENTLY`), returns null, and the runner applies the file
 * as it is, as before.
 * @param {string} text
 * @returns {string | null}
 */
export function inOneTransaction(text) {
  if (/\bCONCURRENTLY\b/i.test(text)) return null;
  const lines = text.split('\n');
  // A function body between dollar quotes has BEGIN and END lines of its own. Those are not the
  // file's transaction, so only lines outside dollar quotes count.
  const control = [];
  let quote = null;
  lines.forEach((line, index) => {
    if (quote === null && CONTROL.test(line)) control.push(index);
    for (const [tag] of line.replace(/--.*$/, '').matchAll(/\$[A-Za-z_]*\$/g)) {
      if (quote === null) quote = tag;
      else if (quote === tag) quote = null;
    }
  });
  if (quote !== null) return null;
  if (control.length === 0) return text;
  if (control.length !== 2) return null;
  const [open, close] = control;
  if (!/^\s*BEGIN\b/i.test(lines[open]) || !/^\s*COMMIT\b/i.test(lines[close])) return null;
  // Nothing but blank lines and comments around the transaction.
  if (!lines.slice(0, open).every((line) => BLANK_OR_COMMENT.test(line))) return null;
  if (!lines.slice(close + 1).every((line) => BLANK_OR_COMMENT.test(line))) return null;
  return lines.slice(open + 1, close).join('\n');
}
