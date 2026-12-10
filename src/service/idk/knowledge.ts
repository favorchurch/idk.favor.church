import type { Article, Revision, RevisionKey } from '../../domain/idk/knowledge.js';
import { permitted, type AccessAuthority, type AccessTarget, type Person, type Principal } from '../../ports/idk/access.js';
import type { KnowledgeIndex, KnowledgeStore } from '../../ports/idk/knowledge.js';

export const articleTarget = (article: Article): AccessTarget => ({
  kind: 'article', id: article.id, audience: article.audience, campus: article.campus, section: article.section,
});

const sameRevision = (a: RevisionKey, b: RevisionKey): boolean => a.articleId === b.articleId && a.id === b.id;

export class Knowledge {
  constructor(private readonly store: KnowledgeStore, private readonly authority: AccessAuthority,
    private readonly index: KnowledgeIndex) {}

  private async readable(actor: Principal | null, article: Article): Promise<RevisionKey | null> {
    const id = article.publication.revisionId;
    if (id === null || article.state !== 'active' ||
        !await permitted(this.authority, actor, 'read', articleTarget(article))) return null;
    return { articleId: article.id, id };
  }

  async readPublished(actor: Principal | null, idOrSlug: string): Promise<Revision | null> {
    if (actor === null) return null;
    const article = await this.store.findArticle(idOrSlug);
    const key = article && await this.readable(actor, article);
    const revision = key && await this.store.loadRevision(key);
    return revision && key && sameRevision(key, revision) &&
      await this.stillReadable(actor, key) ? revision : null;
  }

  private async stillReadable(actor: Principal, key: RevisionKey): Promise<boolean> {
    const current = await this.store.findArticle(key.articleId);
    const allowed = current && await this.readable(actor, current);
    return allowed !== null && sameRevision(key, allowed);
  }

  async search(actor: Principal | null, query: string) {
    if (actor === null || !query.trim() || query.length > 300) return [];
    const allowed: RevisionKey[] = [];
    for (const article of await this.store.listActiveArticles()) {
      const key = await this.readable(actor, article);
      if (key !== null) allowed.push(key);
    }
    if (allowed.length === 0) return [];
    const hits = await this.index.search(allowed, query.trim(), 25);
    const visible = [];
    for (const hit of hits.slice(0, 25)) {
      if (allowed.some((key) => sameRevision(key, hit.revision)) && await this.stillReadable(actor, hit.revision)) {
        visible.push(hit);
      }
    }
    return visible;
  }

  /** Recheck exact provenance without reading or showing any revision body. If a source has been
   * superseded/replaced, the historical reply stays hidden until a separate safe refresh. */
  async mayReadDependencies(actor: Person, keys: readonly RevisionKey[]): Promise<boolean> {
    if (actor.kind !== 'person' || keys.length === 0) return false;
    for (const key of keys) if (!await this.stillReadable(actor, key)) return false;
    return true;
  }

  /** Interactive retrieval has exactly the reader's publication boundary. No service account proxy. */
  async retrieveForAsk(actor: Principal | null, idOrSlug: string): Promise<Revision | null> {
    if (actor?.kind !== 'person' || !await permitted(this.authority, actor, 'ask', { kind: 'personal', ownerId: actor.id })) {
      return null;
    }
    const revision = await this.readPublished(actor, idOrSlug);
    return await permitted(this.authority, actor, 'ask', { kind: 'personal', ownerId: actor.id }) ? revision : null;
  }

  async saveDraft(actor: Principal, revision: Omit<Revision, 'author'>): Promise<boolean> {
    const article = await this.store.findArticle(revision.articleId);
    if (article?.id !== revision.articleId || !await permitted(this.authority, actor, 'draft', articleTarget(article))) {
      return false;
    }
    await this.store.insertDraft({ ...revision, author: actor });
    return true;
  }

  /** 'now' is the server clock. A human endorsement is intentionally not a gate. */
  async publish(actor: Principal, key: RevisionKey, expectedGeneration: number, now: number,
    action: 'publish' | 'recover' = 'publish'): Promise<boolean> {
    const article = await this.store.findArticle(key.articleId);
    if (article?.id !== key.articleId || article.state !== 'active' ||
        article.publication.generation !== expectedGeneration) return false;
    const target = articleTarget(article);
    if (!await permitted(this.authority, actor, action, target)) return false;
    const validation = await this.store.currentValidation(key);
    if (validation?.verdict !== 'eligible' || !sameRevision(key, validation.revision) ||
        validation.checkedAt > now || validation.reviewDueAt <= now) return false;
    if (!await permitted(this.authority, actor, action, target)) return false;
    return this.store.commitPublication({
      articleId: key.articleId, revisionId: key.id, expectedGeneration, actor, action, at: now,
    });
  }
}
