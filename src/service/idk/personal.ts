import { defaultPreferences, type Conversation, type Message } from '../../domain/idk/personal.js';
import { owns, type AccessAuthority, type Person, type Principal } from '../../ports/idk/access.js';
import type { PersonalStore, SavedReplyAuthority } from '../../ports/idk/personal.js';

export class Personal {
  constructor(private readonly store: PersonalStore, private readonly authority: AccessAuthority,
    private readonly replyAccess: SavedReplyAuthority) {}

  private async messageVisible(actor: Person, message: Message): Promise<boolean> {
    if (message.role === 'person') return true;
    // Old or malformed assistant rows without explicit provenance are not independent replies.
    const provenance = message.provenance;
    if (provenance?.kind === 'independent') return true;
    if (provenance?.kind !== 'knowledge' || !provenance.revisions?.length) return false;
    try {
      return await this.replyAccess.mayReadDependencies(actor, provenance.revisions) === true;
    } catch {
      return false;
    }
  }

  async conversation(actor: Principal | null, id: string): Promise<{
    readonly row: Conversation;
    readonly messages: readonly Message[];
  } | null> {
    if (actor?.kind !== 'person' || !await owns(this.authority, actor, actor.id, 'read')) return null;
    const row = await this.store.getConversation(actor.id, id);
    if (row?.ownerId !== actor.id || row.id !== id) return null;
    const messages = [];
    for (const message of await this.store.messages(actor.id, row.id)) {
      if (message.conversationId === row.id && await this.messageVisible(actor, message)) messages.push(message);
    }
    return await owns(this.authority, actor, actor.id, 'read') ? { row, messages } : null;
  }

  async search(actor: Principal | null, query: string) {
    if (actor?.kind !== 'person' || query.length > 300 ||
        !await owns(this.authority, actor, actor.id, 'read')) return [];
    const rows = await this.store.searchConversationTitles(actor.id, query.trim(), 25);
    return await owns(this.authority, actor, actor.id, 'read') ? rows.filter((r) => r.ownerId === actor.id) : [];
  }

  async preferences(actor: Principal | null) {
    if (actor?.kind !== 'person' || !await owns(this.authority, actor, actor.id, 'read')) return null;
    const prefs = await this.store.preferences(actor.id);
    return await owns(this.authority, actor, actor.id, 'read') ? prefs ?? defaultPreferences : null;
  }
}
