import { z } from 'zod';
import type { RockTokenOwner } from '../../ports/idk/identity.js';
import { RockAccessError, type RockTransport } from './internal-access.js';
import { ROCK_PERSON_ID } from './rest.js';

const Person = z.object({
  Id: z.number().int().positive(),
  NickName: z.string().nullish(),
  FirstName: z.string().nullish(),
  LastName: z.string().nullish(),
});

/**
 * Asks Rock whose token this is (`GET People/GetCurrentPerson`), with that token and nothing else:
 * idk's own key is never sent here, so the answer can only be about the person who signed in. What
 * they may read is then decided exactly as it is for someone signed in to idk.
 */
export function createRockTokenOwner(options: {
  readonly apiUrl: string;
  readonly transport: RockTransport;
  readonly timeoutMs?: number;
}): RockTokenOwner {
  const base = new URL(options.apiUrl.endsWith('/') ? options.apiUrl : `${options.apiUrl}/`);
  if (base.protocol !== 'https:') throw new RockAccessError('The Rock API URL must use https.');
  const url = new URL('People/GetCurrentPerson', base).toString();
  return {
    async ownerOf(token) {
      let response: Response;
      try {
        response = await options.transport(url, {
          method: 'GET',
          redirect: 'error',
          headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
          signal: AbortSignal.timeout(options.timeoutMs ?? 5_000),
        });
      } catch {
        throw new RockAccessError('Rock People/GetCurrentPerson could not be reached.');
      }
      if (response.status === 401 || response.status === 403) return null;
      if (!response.ok) throw new RockAccessError(`Rock People/GetCurrentPerson answered HTTP ${String(response.status)}.`);
      const person = Person.safeParse(await response.json().catch(() => null));
      if (!person.success) throw new RockAccessError('Rock People/GetCurrentPerson returned something unexpected.');
      const { Id, NickName, FirstName, LastName } = person.data;
      const rockPersonId = String(Id);
      if (!ROCK_PERSON_ID.test(rockPersonId)) throw new RockAccessError('Rock People/GetCurrentPerson returned something unexpected.');
      return { rockPersonId, displayName: [NickName ?? FirstName, LastName].filter(Boolean).join(' ') || 'Someone at Favor' };
    },
  };
}
