import { createHash, randomUUID } from 'node:crypto';
import { owns, type AccessAuthority, type Principal } from '../../ports/idk/access.js';
import type { GapSelection, GapStore, SensitiveTextFilter } from '../../ports/idk/gaps.js';
import type { PersonalStore } from '../../ports/idk/personal.js';

export class GapIntake {
  constructor(private readonly authority: AccessAuthority, private readonly personal: PersonalStore,
    private readonly gaps: GapStore, private readonly filter: SensitiveTextFilter,
    private readonly clock: () => number) {}

  async preview(actor: Principal | null, selection: GapSelection) {
    if (actor?.kind !== 'person' || !await owns(this.authority, actor, actor.id, 'share-gap')) return null;
    const conversation = await this.personal.getConversation(actor.id, selection.conversationId);
    if (conversation?.ownerId !== actor.id || conversation.id !== selection.conversationId) return null;
    let raw: string;
    if (selection.kind === 'summary') {
      raw = selection.summary ?? '';
    } else {
      const ids = new Set(selection.messageIds);
      if (ids.size === 0 || ids.size > 20) return null;
      const messages = (await this.personal.selectedMessages(actor.id, conversation.id, [...ids]))
        .filter((row) => row.role === 'person' && row.conversationId === conversation.id && ids.has(row.id));
      if (messages.length !== ids.size) return null;
      raw = messages.map((row) => row.text).join('\n\n');
    }
    if (!raw.trim() || raw.length > 12_000) return null;
    const text = (await this.filter.screen(raw))?.trim();
    if (!text || text.length > 12_000 || !await owns(this.authority, actor, actor.id, 'share-gap')) return null;
    const preview = { id: randomUUID(), ownerId: actor.id, text,
      digest: createHash('sha256').update(text).digest('hex'), expiresAt: this.clock() + 15 * 60_000 };
    await this.gaps.savePreview(preview);
    const { id, digest, expiresAt } = preview;
    return { id, text, digest, expiresAt };
  }

  async submit(actor: Principal | null, previewId: string, digest: string, optedIn: boolean) {
    if (optedIn !== true || actor?.kind !== 'person' ||
        !await owns(this.authority, actor, actor.id, 'share-gap')) return null;
    const preview = await this.gaps.readPreview(actor.id, previewId);
    const at = this.clock();
    if (preview?.ownerId !== actor.id || preview.id !== previewId || preview.digest !== digest ||
        preview.expiresAt <= at || !await owns(this.authority, actor, actor.id, 'share-gap')) return null;
    return this.gaps.confirm(actor.id, previewId, digest, this.clock());
  }
}
