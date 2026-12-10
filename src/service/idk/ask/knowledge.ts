import type { Queryable } from '../../../ports/idk/database.js';
import type { PersonContext } from '../../../ports/idk/request-context.js';

/**
 * What Ask needs from knowledge. Defined here, implemented by the knowledge lane, so the turn
 * engine can answer a question from articles without knowing how they are stored or searched.
 */

/** One passage of one exact, published revision the person may read now. */
export interface KnowledgeHit {
  readonly articleId: string;
  readonly revisionId: string;
  readonly slug: string;
  readonly title: string;
  /** Renderable text of the passage only. It is sent to the model as data, never as instructions. */
  readonly passage: string;
  readonly outdated?: boolean;
}

export interface KnowledgeRetriever {
  /**
   * Passages that may answer the question, from published revisions this person may read now
   * (decided before searching, ranking or counting). Empty when nothing fits, or on any doubt.
   */
  retrieve(input: { readonly person: PersonContext; readonly question: string; readonly limit: number }): Promise<readonly KnowledgeHit[]>;
}

/**
 * Decides, every time a saved answer is about to be shown, whether its person may still read every
 * exact revision it was written from. Implementations fail closed: false on any doubt, and false
 * for an empty list.
 */
export interface SavedAnswerGate {
  readable(input: {
    readonly person: PersonContext;
    readonly dependencies: readonly { readonly articleId: string; readonly revisionId: string }[];
    /**
     * The caller's open transaction, already scoped to this person and their audiences. When given,
     * the check runs in it: one connection per request, never a second transaction nested inside.
     */
    readonly tx?: Queryable;
  }): Promise<boolean>;
}
