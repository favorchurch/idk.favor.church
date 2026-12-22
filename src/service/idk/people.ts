import type { Database, Queryable } from '../../ports/idk/database.js';
import type { PeopleNames, PersonName } from '../../ports/idk/people.js';

/**
 * The names directory (migration 0017). A person writes only their own row, at sign-in; a reader
 * gets names only through `idk.people_named`, which answers for ids named on knowledge records the
 * reader may read now. The service also passes only ids it took from records it has just read.
 */

const MAX_NAME = 120;

/**
 * Characters that change how a name reads without showing: direction overrides and isolates (which
 * can make "Ana" read as another name, or a byline seem to be B3's), zero-width spaces and the
 * byte-order mark. The zero-width joiner stays, since emoji sequences need it.
 */
const INVISIBLE = /[\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]+/g;

/**
 * One line, no control or invisible formatting characters, at most 120 characters (never half of
 * one). Empty when nothing is left.
 */
export function cleanName(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const line = raw.replace(INVISIBLE, '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(line).slice(0, MAX_NAME).join('').trim();
}

export const firstNameOf = (name: string): string => name.split(' ')[0] ?? name;

const PERSON_ID = /^person:[A-Za-z0-9:_-]{1,100}$/;

export function namesDirectory(db: Database, now: () => number): PeopleNames {
  return {
    async record(personId, displayName) {
      const name = cleanName(displayName);
      if (name === '' || !PERSON_ID.test(personId)) return;
      await db.transaction({ role: 'app', actorId: personId, audiences: [] }, (tx) => tx.query(
        `INSERT INTO idk.people (person_id, display_name, first_name, updated_at) VALUES ($1, $2, $3, $4::timestamptz)
         ON CONFLICT (person_id) DO UPDATE SET display_name = EXCLUDED.display_name, first_name = EXCLUDED.first_name,
           updated_at = EXCLUDED.updated_at`,
        [personId, name, firstNameOf(name), new Date(now()).toISOString()]));
    },
  };
}

/**
 * Names for the person ids a response names, in the reader's own transaction. B3, blanks and
 * anything that is not a person id are skipped. Someone with no recorded name is simply absent.
 */
export async function namesFor(tx: Queryable, ids: Iterable<string | null | undefined>): Promise<PersonName[]> {
  const wanted = [...new Set([...ids].filter((id): id is string => typeof id === 'string' && PERSON_ID.test(id)))].sort();
  if (wanted.length === 0) return [];
  const rows = await tx.query<{ person_id: string; display_name: string }>(
    'SELECT person_id, display_name FROM idk.people_named($1::text[])', [wanted.slice(0, 500)]);
  return rows.rows.map((r) => ({ id: r.person_id, name: r.display_name }));
}
