import type { ArticleScope } from '../../domain/idk/access-v2.js';
import type { Principal } from './access.js';

export type Authorship = 'fully-ai' | 'partially-ai' | 'human';
export type ArticleState = 'active' | 'inactive' | 'proposed' | 'outdated';
export interface AgentVersion {
  readonly repo: 'favorchurch/favor-skills';
  readonly path: string;
  readonly commit: string;
}
export interface VariantSettings extends ArticleScope {
  readonly kind: string;
  readonly state: ArticleState;
  readonly authorship?: Authorship | null | undefined;
  readonly agentVersion?: AgentVersion | null | undefined;
}

/**
 * The one door through which any text reaches readers: Bananabot's update, a rollback, an owner's
 * decision, a person's contribution. Implemented by the knowledge service; called by stewardship.
 * Validates at the boundary whoever asks, and publishes only against the version the writer read.
 */
export interface PublishInput {
  readonly actor: Principal;
  readonly gapCaseId?: string | undefined;
  readonly settings?: VariantSettings | undefined;
  readonly create?: { readonly slug: string; readonly familyOf?: string | undefined; readonly nodeId?: string | undefined; readonly proposerId?: string | undefined } | undefined;
  readonly articleId: string;
  /** The revision the writer had open. Null only for a new article. */
  readonly baseRevisionId: string | null;
  readonly title: string;
  readonly summary: string;
  readonly blocks: readonly unknown[];
  readonly change: 'published' | 'updated' | 'corrected' | 'rolled-back';
  readonly note: string;
  readonly sources: readonly { readonly sourceId: string; readonly sourceVersion: string; readonly evidenceId: string }[];
}

export type PublishOutcome =
  | { readonly ok: true; readonly revisionId: string; readonly version: number }
  | { readonly ok: false; readonly reason: 'stale' | 'invalid' | 'forbidden' | 'not-found' | 'switched-off';
      readonly detail: readonly string[] };

export interface KnowledgePublisher {
  publish(input: PublishInput): Promise<PublishOutcome>;
  rollback(input: { actor: Principal; articleId: string; expectedRevisionId: string; reason: string }): Promise<PublishOutcome>;
}
