import { z } from 'zod';
import { CAMPUSES, type Campus } from '../../domain/idk/access-v2.js';
import { RockAccessError } from './internal-access.js';
import { createRockGet, ROCK_PERSON_ID, type RockReaderOptions } from './rest.js';

const id = z.number().int().positive();
const person = z.object({ Id: id, PrimaryCampusId: id.nullable() });
const campus = z.object({ Id: id, ShortCode: z.string().nullable() });

/** Rock maintains PrimaryCampusId from the person's primary family. */
export function createRockFamilyCampus(options: RockReaderOptions): (personId: string) => Promise<Campus | null> {
  const get = createRockGet(options);
  return async (personId) => {
    if (!ROCK_PERSON_ID.test(personId)) throw new RockAccessError('Not a Rock person id.');
    const people = await get('People', {
      $filter: `Id eq ${personId}`, $select: 'Id,PrimaryCampusId', $top: '2',
    }, person);
    const record = people[0];
    if (people.length !== 1 || record === undefined || String(record.Id) !== personId) throw new RockAccessError('Rock person changed.');
    if (record.PrimaryCampusId === null) return null;
    const campuses = await get('Campuses', {
      $filter: `Id eq ${record.PrimaryCampusId}`, $select: 'Id,ShortCode', $top: '2',
    }, campus);
    const match = campuses[0];
    if (campuses.length !== 1 || match?.Id !== record.PrimaryCampusId) throw new RockAccessError('Rock campus unavailable.');
    return CAMPUSES.find((code) => code === match.ShortCode?.trim().toUpperCase()) ?? null;
  };
}
