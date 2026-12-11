import type { Article, Revision, RevisionKey, ValidationRecord } from '../domain/idk/knowledge.js';
import type { GapReceipt, GapStore, ReviewedGap } from '../ports/idk/gaps.js';
import type { KnowledgeStore, PublicationChange } from '../ports/idk/knowledge.js';

const revisionKey = (key: RevisionKey) => JSON.stringify([key.articleId, key.id]);

/** Single-process test double. Maps are setup seams for synthetic tests, not runtime APIs. */
export class MemoryKnowledge implements KnowledgeStore {
  readonly articles = new Map<string, Article>();
  readonly revisions = new Map<string, Revision>();
  readonly validations = new Map<string, ValidationRecord>();
  readonly audit: PublicationChange[] = [];

  async findArticle(key: string) {
    return this.articles.get(key) ?? [...this.articles.values()].find((row) => row.slug === key) ?? null;
  }
  async listActiveArticles() { return [...this.articles.values()].filter((row) => row.state === 'active'); }
  async loadRevision(key: RevisionKey) { return structuredClone(this.revisions.get(revisionKey(key)) ?? null); }
  async currentValidation(key: RevisionKey) { return structuredClone(this.validations.get(revisionKey(key)) ?? null); }
  async insertDraft(revision: Revision) {
    const key = revisionKey(revision);
    if (this.revisions.has(key) || !this.articles.has(revision.articleId)) throw new Error('Invalid draft key');
    this.revisions.set(key, structuredClone(revision));
  }
  check(validation: ValidationRecord) { this.validations.set(revisionKey(validation.revision), structuredClone(validation)); }

  async commitPublication(change: PublicationChange) {
    const article = this.articles.get(change.articleId);
    const key = revisionKey({ articleId: change.articleId, id: change.revisionId });
    const check = this.validations.get(key);
    if (!article || article.state !== 'active' || article.publication.generation !== change.expectedGeneration ||
        !this.revisions.has(key) || check?.verdict !== 'eligible' ||
        check.checkedAt > change.at || check.reviewDueAt <= change.at) return false;
    if (change.action === 'recover' && !this.audit.some((entry) =>
      entry.articleId === change.articleId && entry.revisionId === change.revisionId)) return false;
    this.articles.set(article.id, {
      ...article, publication: { revisionId: change.revisionId, generation: change.expectedGeneration + 1 },
    });
    this.audit.push(structuredClone(change));
    return true;
  }
}

export class MemoryGaps implements GapStore {
  readonly previews = new Map<string, Omit<ReviewedGap, 'text'> & { readonly text?: string }>();
  readonly submissions = new Map<string, { readonly text: string; readonly receipt: GapReceipt }>();

  async savePreview(preview: ReviewedGap) { this.previews.set(preview.id, structuredClone(preview)); }
  async readPreview(ownerId: string, id: string) {
    const preview = this.previews.get(id);
    if (preview?.ownerId !== ownerId) return null;
    return { id: preview.id, ownerId: preview.ownerId, digest: preview.digest, expiresAt: preview.expiresAt };
  }
  async confirm(ownerId: string, id: string, digest: string, at: number) {
    const preview = this.previews.get(id);
    if (preview?.ownerId !== ownerId || preview.digest !== digest || preview.expiresAt <= at) return null;
    const key = JSON.stringify([ownerId, digest]);
    const previous = this.submissions.get(key);
    this.previews.set(id, { id, ownerId, digest, expiresAt: preview.expiresAt });
    if (previous) return previous.receipt;
    if (preview.text === undefined) return null;
    const receipt = { id, submittedAt: at };
    this.submissions.set(key, { text: preview.text, receipt });
    return receipt;
  }
}
