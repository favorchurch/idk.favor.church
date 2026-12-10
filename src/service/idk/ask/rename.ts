import { z } from 'zod';
import type { Database } from '../../../ports/idk/database.js';
import type { PersonContext } from '../../../ports/idk/request-context.js';
import { ownedConversation, scopeOf } from './conversations.js';

/**
 * `PATCH /v1/conversations/:id` `{ title }`: the person renames their own conversation. Additive to
 * the ask lane's routes (the web client's rename, web/FIDELITY.md). Another person's conversation,
 * or one that was deleted, answers exactly like one that does not exist.
 */
export const RenameBodySchema = z.object({ title: z.string().trim().min(1).max(120) }).strict();

export type RenameOutcome =
  | { readonly kind: 'renamed'; readonly id: string; readonly title: string; readonly updatedAt: string }
  | { readonly kind: 'not_found' };

export async function renameConversation(
  db: Database, person: PersonContext, id: string, title: string, now: number,
): Promise<RenameOutcome> {
  return db.transaction(scopeOf(person), async (tx) => {
    const owner = person.principal.id;
    if ((await ownedConversation(tx, owner, id)) === null) return { kind: 'not_found' as const };
    const at = new Date(now).toISOString();
    await tx.query(`UPDATE idk.conversations SET title = $3, updated_at = $4 WHERE owner_id = $1 AND id = $2 AND deleted_at IS NULL`,
      [owner, id, title, at]);
    return { kind: 'renamed' as const, id, title, updatedAt: at };
  });
}
