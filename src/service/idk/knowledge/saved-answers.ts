// Saved grounded answers (migration 0003, Sol's provenance projection). A reply idk gave from
// knowledge is shown again only while every revision it was grounded in is still the published
// text of an article the owner may read now. A replaced source or a revoked permission withholds
// the reply. No article body is read for this check. For the ask lane to call before it returns a
// conversation, inside its own transaction or through `savedAnswerVisibility`.
import type { Database, Queryable } from '../../../ports/idk/database.js';
import type { PersonContext } from '../../../ports/idk/request-context.js';
import { personScope } from './http.js';

export interface SavedAnswerVisibility {
  /** Knowledge replies that may be shown. */
  readonly displayable: ReadonlySet<string>;
  /** Knowledge replies that must be withheld now. Includes ones with no recorded dependency. */
  readonly withheld: ReadonlySet<string>;
}

/**
 * Of the given message ids, which knowledge-grounded replies of this owner may be shown. Messages
 * that are not knowledge replies (or not the owner's) are in neither set; the caller decides them.
 */
export async function savedAnswersInTx(tx: Queryable, ownerId: string, messageIds: readonly string[]): Promise<SavedAnswerVisibility> {
  const displayable = new Set<string>();
  const withheld = new Set<string>();
  if (messageIds.length === 0) return { displayable, withheld };
  const rows = await tx.query<{ id: string; dependencies: number; current: number }>(
    `SELECT m.id::text AS id,
            count(d.revision_id)::int AS dependencies,
            count(d.revision_id) FILTER (
              WHERE a.state IN ('active','outdated') AND a.published_revision_id = d.revision_id
                AND idk.can_view(a.campuses, a.audiences) AND idk.can_view(r.campuses, r.audiences)
                AND r.change <> 'contribution'
            )::int AS current
     FROM idk.messages m
     LEFT JOIN idk.saved_reply_dependencies d
       ON d.owner_id = m.owner_id AND d.conversation_id = m.conversation_id AND d.message_id = m.id
     LEFT JOIN idk.articles a ON a.id = d.article_id
     LEFT JOIN idk.revisions r ON r.article_id = a.id AND r.id = d.revision_id
     WHERE m.owner_id = $1 AND m.id::text = ANY ($2::text[]) AND m.role = 'assistant'
       AND m.assistant_provenance = 'knowledge'
     GROUP BY m.id`,
    [ownerId, [...messageIds]]);
  for (const row of rows.rows) {
    // Zero dependencies fails closed (0003). Every one must still be the current published text.
    if (row.dependencies > 0 && row.current === row.dependencies) displayable.add(row.id);
    else withheld.add(row.id);
  }
  return { displayable, withheld };
}

export function savedAnswerVisibility(db: Database, person: PersonContext, messageIds: readonly string[]): Promise<SavedAnswerVisibility> {
  return db.transaction(personScope(person), (tx) => savedAnswersInTx(tx, person.principal.id, messageIds));
}
