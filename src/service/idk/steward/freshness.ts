import type { ActorScope, Database } from '../../../ports/idk/database.js';
import type { JobQueue } from '../jobs/queue.js';
import { switchedOff } from './control-plane.js';

/**
 * `steward.freshness-scan`: a scheduled, deterministic batch. Every published article whose last
 * validation is due (or that was never validated) gets one `steward.freshness` job for
 * Bananabot's runtime, owned by Bananabot's own subject. Deduplicated per revision and due date,
 * so running the scan again queues nothing new.
 */
export interface FreshnessOptions {
  readonly db: Database;
  readonly queue: JobQueue;
  readonly scope: ActorScope;
  readonly stewardSubject: string;
}

export async function scanFreshness({ db, queue, scope, stewardSubject }: FreshnessOptions, limit = 50) {
  return db.transaction(scope, async (tx) => {
    if (await switchedOff(tx)) return { switchedOff: true, queued: 0 };
    const due = await tx.query<{ article_id: string; revision_id: string; due: string | Date | null }>(
      `SELECT a.id AS article_id, a.published_revision_id AS revision_id, v.review_due_at AS due
       FROM idk.articles a
       LEFT JOIN LATERAL (SELECT review_due_at FROM idk.validation_receipts
         WHERE article_id = a.id AND revision_id = a.published_revision_id ORDER BY checked_at DESC LIMIT 1) v ON true
       WHERE a.state = 'active' AND a.published_revision_id IS NOT NULL
         AND (v.review_due_at IS NULL OR v.review_due_at <= $1::timestamptz)
       ORDER BY v.review_due_at NULLS FIRST, a.id LIMIT $2`,
      [new Date(queue.now()).toISOString(), limit]);
    let queued = 0;
    for (const row of due.rows) {
      const dueKey = row.due === null ? 'never-checked' : new Date(row.due).toISOString();
      const { created } = await queue.enqueue(tx, {
        kind: 'steward.freshness',
        dedupeKey: `${row.article_id}:${row.revision_id}:${dueKey}`,
        payload: { articleId: row.article_id, revisionId: row.revision_id },
        owner: { kind: 'worker', id: stewardSubject },
      });
      if (created) queued += 1;
    }
    return { switchedOff: false, queued };
  });
}
