import { randomUUID } from 'node:crypto';
import { attachmentLifetimeMs, attachmentLive, validUpload } from '../../domain/idk/attachments.js';
import { owns, type AccessAuthority, type Principal } from '../../ports/idk/access.js';
import type { AttachmentsStore, PrivateObjects } from '../../ports/idk/attachments.js';
import type { PersonalStore } from '../../ports/idk/personal.js';

export class Attachments {
  constructor(private readonly store: AttachmentsStore, private readonly objects: PrivateObjects,
    private readonly conversations: PersonalStore, private readonly authority: AccessAuthority,
    private readonly clock: () => number) {}

  async reserve(actor: Principal | null, conversationId: string, size: number, mediaType: string) {
    if (actor?.kind !== 'person' || !validUpload(size, mediaType) ||
        !await owns(this.authority, actor, actor.id, 'ask')) return null;
    const conversation = await this.conversations.getConversation(actor.id, conversationId);
    if (conversation?.ownerId !== actor.id || conversation.id !== conversationId ||
        !await owns(this.authority, actor, actor.id, 'ask')) return null;
    const createdAt = this.clock();
    const id = randomUUID();
    const expiresAt = createdAt + attachmentLifetimeMs;
    await this.store.reserve({
      id, ownerId: actor.id, conversationId, objectKey: id, createdAt, expiresAt, mediaType, size, status: 'pending',
    });
    return { id, expiresAt }; // No bytes, object key, or upload credentials.
  }

  async download(actor: Principal | null, id: string): Promise<Uint8Array | null> {
    if (actor?.kind !== 'person' || !await owns(this.authority, actor, actor.id, 'read')) return null;
    const row = await this.store.get(actor.id, id);
    if (row?.ownerId !== actor.id || row.id !== id || row.status !== 'ready' || !attachmentLive(row, this.clock())) {
      return null;
    }
    const bytes = await this.objects.readReady(row.objectKey);
    return await owns(this.authority, actor, actor.id, 'read') && attachmentLive(row, this.clock()) ? bytes : null;
  }
}
