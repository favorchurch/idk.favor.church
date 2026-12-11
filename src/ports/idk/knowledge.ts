import type { Article, Revision, RevisionKey, ValidationRecord } from '../../domain/idk/knowledge.js';
import type { Principal } from './access.js';

export interface PublicationChange {
  readonly articleId: string;
  readonly expectedGeneration: number;
  readonly revisionId: string;
  readonly actor: Principal;
  readonly action: 'publish' | 'recover';
  readonly at: number;
}

export interface KnowledgeStore {
  /** Server-side access metadata only; never serialized to a client. */
  findArticle(idOrSlug: string): Promise<Article | null>;
  listActiveArticles(): Promise<readonly Article[]>;
  loadRevision(key: RevisionKey): Promise<Revision | null>;
  /** Trusted validator receipt, current for the exact immutable revision and policy/evidence versions.
   * Return null if sources have since been revoked or policy changed. No worker-supplied verdicts. */
  currentValidation(key: RevisionKey): Promise<ValidationRecord | null>;
  /** Atomic generation and policy/evidence checks + pointer update + audit/outbox.
   * Recovery only to a previously published revision of this article. Stale generation must not
   * write anything; reclassification must advance generation and invalidate queued publication. */
  commitPublication(change: PublicationChange): Promise<boolean>;
  insertDraft(revision: Revision): Promise<void>;
}

export interface KnowledgeHit {
  readonly revision: RevisionKey;
  readonly title: string;
  readonly snippet: string;
}

export interface KnowledgeIndex {
  /** Only these exact revision keys may enter the searchable relation, before scoring,
   * counting, snippets or selecting results. Includes no drafts or stale publications.
   * Return at most limit. No side channel via facets, global statistics or counts. */
  search(allowed: readonly RevisionKey[], query: string, limit: number): Promise<readonly KnowledgeHit[]>;
}
