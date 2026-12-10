import { defaultPreferences } from '../../domain/idk/personal.js';
import { owns, type AccessAuthority, type Principal } from '../../ports/idk/access.js';
import type { PersonalStore } from '../../ports/idk/personal.js';

export class Personal {
  constructor(private readonly store: PersonalStore, private readonly authority: AccessAuthority) {}

  async conversation(actor: Principal | null, id: string) {
    if (actor?.kind !== 'person' || !await owns(this.authority, actor, actor.id, 'read')) return null;
    const row = await this.store.getConversation(actor.id, id);
    if (row?.ownerId !== actor.id || row.id !== id) return null;
    const messages = await this.store.messages(actor.id, row.id);
    return await owns(this.authority, actor, actor.id, 'read') ? { row, messages } : null;
  }

  async search(actor: Principal | null, query: string) {
    if (actor?.kind !== 'person' || query.length > 300 ||
        !await owns(this.authority, actor, actor.id, 'read')) return [];
    const rows = await this.store.searchConversations(actor.id, query.trim(), 25);
    return await owns(this.authority, actor, actor.id, 'read') ? rows.filter((r) => r.ownerId === actor.id) : [];
  }

  async preferences(actor: Principal | null) {
    if (actor?.kind !== 'person' || !await owns(this.authority, actor, actor.id, 'read')) return null;
    const prefs = await this.store.preferences(actor.id);
    return await owns(this.authority, actor, actor.id, 'read') ? prefs ?? defaultPreferences : null;
  }
}
