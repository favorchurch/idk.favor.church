import { z } from 'zod';
import type { RockPersonStanding } from '../../ports/idk/identity.js';
import { RockAccessError } from './internal-access.js';
import { createRockGet, ROCK_PERSON_ID, type RockReaderOptions } from './rest.js';

/**
 * Rock's stock "Active" record status (DefinedValue Guid, the same in every Rock install). Matched
 * by Guid inside the query, so the service needs no read of DefinedValues and never assumes an id,
 * which differs between Rock environments.
 */
export const ROCK_ACTIVE_RECORD_STATUS_GUID = '618f906c-c33d-4fa3-8aef-e58cb7b63f1e';

const Row = z.object({ Id: z.number().int() });

/**
 * Whether a Rock person is active and living now: one `GET People` filtered by the person's id,
 * `IsDeceased eq false` and the Active record status, selecting `Id` only. One row for that id:
 * active. No row (inactive, pending, deceased, merged away): not. Anything else throws, and the
 * caller denies.
 *
 * Rock v1 cannot limit a key to some People fields, so the key that may make this read could read
 * any person's record; idk asks only for the id, of one person, and keeps nothing.
 */
export function createRockPersonStanding(options: RockReaderOptions): RockPersonStanding {
  const get = createRockGet(options);
  return {
    async isActivePerson(rockPersonId) {
      if (!ROCK_PERSON_ID.test(rockPersonId)) throw new RockAccessError('Not a Rock person id.');
      const rows = await get('People', {
        $filter: `Id eq ${rockPersonId} and IsDeceased eq false and RecordStatusValue/Guid eq guid'${ROCK_ACTIVE_RECORD_STATUS_GUID}'`,
        $select: 'Id',
      }, Row);
      if (rows.length > 1) throw new RockAccessError('Rock returned more than one person for one id.');
      return rows.length === 1 && String(rows[0]?.Id) === rockPersonId;
    },
  };
}
