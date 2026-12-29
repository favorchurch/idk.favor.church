import { z } from 'zod';
import type { Database } from '../../../ports/idk/database.js';
import type { PersonContext } from '../../../ports/idk/request-context.js';
import { at as bind, type Sealer } from '../sealing.js';
import { ownedConversation, scopeOf } from './conversations.js';

/**
 * `PATCH /v1/conversations/:id` `{ title }`: the person renames their own conversation. Additive to
 * the ask lane's routes (the web client's rename, web/FIDELITY.md). Another person's conversation,
 * or one that was deleted, answers exactly like one that does not exist.
 */
export const RenameBodySchema = z.object({ title: z.string().trim().min(1).max(120) }).strict();

export type RenameOutcome =
  | { readonly kind: 'renamed'; readonly id: string; readonly title: string; readonly updatedAt: string }
  | { readonly kind: 'not_found' }
  /** A device-protected title is the browser's to seal: it goes through `PUT …/sealed`. */
  | { readonly kind: 'device_protected' };

export async function renameConversation(
  db: Database, sealer: Sealer, person: PersonContext, id: string, title: string, now: number,
): Promise<RenameOutcome> {
  return db.transaction(scopeOf(person), async (tx) => {
    const owner = person.principal.id;
    // Held for the rename, so a delete that lands meanwhile waits for it, or wins and this finds nothing.
    const conversation = await ownedConversation(tx, sealer, owner, id, 'write');
    if (conversation === null) return { kind: 'not_found' as const };
    if (conversation.protection === 'device') return { kind: 'device_protected' as const };
    const at = new Date(now).toISOString();
    // The title is sealed like every other title (0013); a plaintext title is refused by the database.
    const updated = await tx.query(`UPDATE idk.conversations SET title_enc = $3, key_id = $4, updated_at = $5
      WHERE owner_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [owner, id, await sealer.text(title, bind.conversationTitle(owner, id)), sealer.keyId, at]);
    if (updated.rowCount !== 1) return { kind: 'not_found' as const };
    return { kind: 'renamed' as const, id, title, updatedAt: at };
  });
}
