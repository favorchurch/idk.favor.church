import type { GapStatus } from '../../../domain/idk/steward.js';
import type { Database } from '../../../ports/idk/database.js';
import type { PersonAccessDirectory } from '../../../ports/idk/steward-runtime.js';
import type { Lease } from '../jobs/queue.js';
import { PermanentJobError, type JobHandler } from '../jobs/runner.js';

/**
 * `gap.follow-up`: Bananabot's answer, written into the conversation the question came from, as
 * the asker. The job carries the asker's identity; it runs under the interactive role with the
 * asker as actor and their access as it is now, so it can only write into their own conversation
 * and can only link an article they may read. A question taken back gets nothing.
 * Wording is the gold-stamped prototype's (prototype/src/services/gapService.ts).
 */

export const FOLLOW_UP_KIND = 'gap.follow-up';

export const FOLLOW_UP_TEXT = {
  answered: 'B3 found the answer, and wrote it down so the next person who asks gets it straight away.\n\nIt is in the article below. B3 checked it against its sources and published it. No person has stamped it.',
  answeredUnreadable: 'B3 found the answer and published it, in an article your access does not include. If you need it, ask the person who leads your area.',
  both: 'B3 looked into this, and it was two things.\n\nThe answer was missing from the knowledge base, so B3 wrote it into the article below.\n\nPart of it needs a person, so B3 also opened a work item for Tech **under its own name**. That is B3’s to-do, not a request from you.',
  working: 'B3 looked into this. It is not a missing article: it is work for a person.\n\nSo B3 opened a work item for Tech, **under its own name**. That is B3’s to-do, not a request from you, and nothing was filed as you.\n\nIf you want your own request about it, you can start one. You confirm it before it is filed.',
  closed: 'B3 looked into this, and it is not something Favor’s knowledge base or Tech covers. B3 did not write anything or open anything.\n\nWhat you shared has been deleted from B3’s side. Your conversation is still here.',
} as const;

export interface FollowUpOptions {
  readonly db: Database;
  readonly people: PersonAccessDirectory;
  readonly clock: () => number;
}

interface Payload {
  readonly receiptId: string;
  readonly status: 'answered' | 'working' | 'closed';
  readonly articleId: string | null;
}

function payloadOf(lease: Lease): Payload {
  const { receiptId, status, articleId } = lease.payload;
  if (typeof receiptId !== 'string' || (status !== 'answered' && status !== 'working' && status !== 'closed')) {
    throw new PermanentJobError('A follow-up job is missing its receipt or outcome.');
  }
  return { receiptId, status, articleId: typeof articleId === 'string' ? articleId : null };
}

export function followUpHandler({ db, people, clock }: FollowUpOptions): JobHandler {
  return async (lease) => {
    if (lease.owner?.kind !== 'person') throw new PermanentJobError('A follow-up acts for the person who asked, and has none.');
    const asker = lease.owner.id;
    const { receiptId, status, articleId } = payloadOf(lease);
    const audiences = await people.audiencesOf(asker);
    // Unknown access is not "no access": try again later rather than guess.
    if (audiences === null) throw new Error('The asker’s access could not be confirmed.');

    await db.transaction({ role: 'app', actorId: asker, audiences: [...audiences] }, async (tx) => {
      const receipt = await tx.query<{ status: GapStatus; conversation_id: string; work_item_reference: string | null }>(
        `SELECT r.status, r.conversation_id, r.work_item_reference FROM idk.gap_receipts r
         JOIN idk.conversations c ON c.owner_id = r.owner_id AND c.id = r.conversation_id
         WHERE r.id = $1 AND r.owner_id = $2 FOR UPDATE OF r`, [receiptId, asker]);
      const row = receipt.rows[0];
      // Taken back, or the conversation is gone: nothing is written.
      if (row === undefined || row.status === 'withdrawn') return;

      let slug: string | null = null;
      if (articleId !== null) {
        const article = await tx.query<{ slug: string }>(
          `SELECT slug FROM idk.articles WHERE id = $1 AND state = 'active' AND published_revision_id IS NOT NULL`, [articleId]);
        slug = article.rows[0]?.slug ?? null;
      }
      let text: string;
      if (status === 'answered') {
        text = slug === null ? FOLLOW_UP_TEXT.answeredUnreadable
          : row.work_item_reference !== null ? FOLLOW_UP_TEXT.both : FOLLOW_UP_TEXT.answered;
      } else {
        text = FOLLOW_UP_TEXT[status];
      }
      const now = new Date(clock()).toISOString();
      const detail = { followUp: receiptId, ...(slug !== null ? { sources: [slug] } : {}) };
      const inserted = await tx.query(
        `INSERT INTO idk.messages (owner_id, conversation_id, id, role, body, sent_at, status, detail, client_key, updated_at)
         VALUES ($1, $2, gen_random_uuid(), 'assistant', $3, $4::timestamptz, 'complete', $5::jsonb, $6, $4::timestamptz)
         ON CONFLICT (owner_id, conversation_id, client_key) WHERE client_key IS NOT NULL DO NOTHING`,
        [asker, row.conversation_id, text, now, JSON.stringify(detail), `follow-up:${lease.id}`]);
      if (inserted.rowCount === 1) {
        // The conversation moves to the top of the asker's list: that is how they find out.
        await tx.query('UPDATE idk.conversations SET updated_at = $3::timestamptz WHERE owner_id = $1 AND id = $2',
          [asker, row.conversation_id, now]);
      }
    });
  };
}
