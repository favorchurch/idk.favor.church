import { liveSignal, type ActivitySignal, type B3Snapshot } from '../../domain/idk/activity.js';
import { permitted, type AccessAuthority, type Principal } from '../../ports/idk/access.js';
import type { ActivityStore } from '../../ports/idk/activity.js';
import type { KnowledgeStore } from '../../ports/idk/knowledge.js';
import { articleTarget } from './knowledge.js';

export class Activity {
  constructor(private readonly store: ActivityStore, private readonly knowledge: KnowledgeStore,
    private readonly authority: AccessAuthority, private readonly clock: () => number) {}

  async emit(actor: Principal | null, signal: ActivitySignal): Promise<boolean> {
    const now = this.clock();
    if (actor?.kind !== 'worker' || !liveSignal(signal, now) || !signal.eventId || signal.eventId.length > 128) return false;
    const article = await this.knowledge.findArticle(signal.articleId);
    if (article?.id !== signal.articleId || article.state !== 'active' ||
        !await permitted(this.authority, actor, 'signal-activity', articleTarget(article))) return false;
    // The store atomically checks the job's scope, lease and eligibility for this audience.
    // General worker authority alone does not make private work eligible for a signal.
    if (signal.kind === 'published' && (!signal.publicationReceiptId ||
      !await this.store.verifiedPublication(actor, signal.articleId, signal.publicationReceiptId, now))) return false;
    const { articleId, eventId, jobId, fence, sequence, kind, issuedAt, expiresAt, publicationReceiptId } = signal;
    const acceptedAt = this.clock();
    if (!liveSignal(signal, acceptedAt)) return false;
    return this.store.accept(actor, { articleId, eventId, jobId, fence, sequence, kind, issuedAt, expiresAt,
      ...(kind === 'published' && publicationReceiptId ? { publicationReceiptId } : {}),
    }, acceptedAt);
  }

  /** null means use generic idle (also used for unavailable, private and expired). */
  async snapshot(actor: Principal | null, articleId: string, viewSequence: number): Promise<B3Snapshot | null> {
    if (actor?.kind !== 'person' || !Number.isSafeInteger(viewSequence) || viewSequence < 0) return null;
    try {
      // Auth first: the activity store isn't queried for viewers without article access.
      const article = await this.knowledge.findArticle(articleId);
      if (article?.id !== articleId || article.state !== 'active' || article.publication.revisionId === null ||
          !await permitted(this.authority, actor, 'read', articleTarget(article))) return null;
      const signal = await this.store.current(article.id);
      const latest = await this.knowledge.findArticle(article.id);
      if (latest?.id !== articleId || latest.state !== 'active' || latest.publication.revisionId === null ||
          !await permitted(this.authority, actor, 'read', articleTarget(latest)) ||
          signal?.articleId !== articleId || !liveSignal(signal, this.clock())) return null;
      return { version: 1, sequence: viewSequence, kind: signal.kind, expiresAt: signal.expiresAt };
    } catch {
      return null;
    }
  }
}
