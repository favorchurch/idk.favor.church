import { randomUUID } from 'node:crypto';
import type { GapResolution, GapStatus } from '../../../domain/idk/steward.js';
import type { Database } from '../../../ports/idk/database.js';
import type { PersonAccessDirectory } from '../../../ports/idk/steward-runtime.js';
import type { Lease } from '../jobs/queue.js';
import { PermanentJobError, type JobHandler } from '../jobs/runner.js';
import { at, type Sealer } from '../sealing.js';

/**
 * `gap.follow-up`: a message into the conversation a question came from, queued only when
 * Bananabot chooses to follow up (founder decision #58). The text is Bananabot's own, or, when it
 * gives none, idk's standard sentence for where the question stands. The job carries the asker's
 * identity; it runs under the interactive role with the asker as actor and their access as it is
 * now, so it can only write into their own conversation and can only link an article they may
 * read. A question taken back, or a conversation the asker deleted, gets nothing: their receipt
 * still shows where the question stands.
 */

export const FOLLOW_UP_KIND = 'gap.follow-up';

export const FOLLOW_UP_TEXT = {
  researching: 'B3 is looking into the question you sent. Your receipt shows where it stands.',
  resolved: 'B3 found the answer and wrote it down, so the next person who asks gets it straight away.\n\nIt is in the article below. B3 checked it against its sources and published it.',
  resolvedUnreadable: 'B3 is looking into the question you sent. Your receipt shows where it stands.',
  'insufficient-evidence': 'B3 looked into this, but could not find enough to answer it with confidence yet.\n\nB3 keeps your question and may come back to it. You can take it back at any time from your receipt.',
  closed: 'B3 looked into this, and it is not something Favor’s knowledge base covers. B3 did not write anything.\n\nWhat you shared has been deleted from B3’s side. Your conversation is still here.',
  closedKept: 'B3 looked into this, and it is not something Favor’s knowledge base covers. B3 did not write anything.\n\nB3 has closed it and keeps what you shared. Your conversation is still here.',
} as const;

export interface FollowUpOptions {
  readonly db: Database;
  readonly people: PersonAccessDirectory;
  readonly clock: () => number;
  /** The message is sealed like every other message in the conversation. */
  readonly sealer: Sealer;
}

interface Payload {
  readonly receiptId: string;
  readonly text: string | null;
  readonly articleId: string | null;
  readonly status: GapStatus | null;
  readonly resolution: GapResolution | null;
  /** Whether a closed question kept what was shared. Absent in jobs queued before it existed: not kept. */
  readonly kept: boolean;
}

function payloadOf(lease: Lease): Payload {
  const { receiptId, text, articleId, status, resolution, kept } = lease.payload;
  if (typeof receiptId !== 'string') throw new PermanentJobError('A follow-up job is missing its receipt.');
  return {
    receiptId,
    text: typeof text === 'string' && text.trim() !== '' ? text : null,
    articleId: typeof articleId === 'string' ? articleId : null,
    status: typeof status === 'string' ? status as GapStatus : null,
    resolution: typeof resolution === 'string' ? resolution as GapResolution : null,
    kept: kept === true,
  };
}

function standardText(payload: Payload, linked: boolean): string {
  if (payload.resolution === 'resolved') return linked ? FOLLOW_UP_TEXT.resolved : FOLLOW_UP_TEXT.resolvedUnreadable;
  if (payload.resolution === 'insufficient-evidence') return FOLLOW_UP_TEXT['insufficient-evidence'];
  if (payload.resolution === 'closed') return payload.kept ? FOLLOW_UP_TEXT.closedKept : FOLLOW_UP_TEXT.closed;
  return FOLLOW_UP_TEXT.researching;
}

export function followUpHandler({ db, people, clock, sealer }: FollowUpOptions): JobHandler {
  return async (lease) => {
    if (lease.owner?.kind !== 'person') throw new PermanentJobError('A follow-up acts for the person who asked, and has none.');
    const asker = lease.owner.id;
    const payload = payloadOf(lease);
    const audiences = await people.audiencesOf(asker);
    // Unknown access is not "no access": try again later rather than guess.
    if (audiences === null) throw new Error('The asker’s access could not be confirmed.');

    const knowledge = await people.knowledgeOf?.(asker);
    await db.transaction({ role: 'app', actorId: asker, audiences: [...audiences],
      ...(knowledge == null ? {} : { knowledge }) }, async (tx) => {
      const receipt = await tx.query<{ status: GapStatus; conversation_id: string; article_id: string | null; protection: string }>(
        `SELECT r.status, r.conversation_id, r.article_id, c.protection FROM idk.gap_receipts r
         JOIN idk.conversations c ON c.owner_id = r.owner_id AND c.id = r.conversation_id AND c.deleted_at IS NULL
         WHERE r.id = $1 AND r.owner_id = $2 FOR UPDATE OF r, c`, [payload.receiptId, asker]);
      // The conversation is locked too: a delete that is under way finishes first, and the join's
      // `deleted_at IS NULL` is then checked again on the row it left. Locking only the receipt let a
      // follow-up land in a conversation deleted a moment before, where nothing would ever clear it.
      const row = receipt.rows[0];
      // Taken back, or the conversation is gone: nothing is written.
      if (row === undefined || row.status === 'withdrawn') return;

      // The article Bananabot named, else the one the question was resolved with, if the asker may read it now.
      const articleId = payload.articleId ?? (payload.resolution === 'resolved' ? row.article_id : null);
      let source: { slug: string; revision_id: string } | undefined;
      if (articleId !== null) {
        const article = await tx.query<{ slug: string; revision_id: string }>(
          `SELECT a.slug, r.id AS revision_id FROM idk.articles a
           JOIN idk.revisions r ON r.article_id = a.id AND r.id = a.published_revision_id
           WHERE a.id = $1 AND a.state IN ('active','outdated')
             AND idk.can_view(a.campuses, a.audiences) AND idk.can_view(r.campuses, r.audiences)`, [articleId]);
        source = article.rows[0];
      }
      const text = (articleId !== null && source === undefined ? null : payload.text) ?? standardText(payload, source !== undefined);
      const now = new Date(clock()).toISOString();
      const detail = { followUp: payload.receiptId, ...(source === undefined ? {} : { sources: [source.slug] }) };
      const id = randomUUID();
      // A device-protected conversation holds nothing the service can open: idk's fixed notice, by
      // name only. What B3 said stays with the question, on the person's list of sent questions.
      const inserted = row.protection === 'device' ? await tx.query(
        `INSERT INTO idk.messages (owner_id, conversation_id, id, role, sent_at, status, marker, marker_ref, client_key, updated_at)
         VALUES ($1, $2, $3, 'assistant', $4::timestamptz, 'complete', 'follow-up', $5, $6, $4::timestamptz)
         ON CONFLICT (owner_id, conversation_id, client_key) WHERE client_key IS NOT NULL DO NOTHING`,
        [asker, row.conversation_id, id, now, payload.receiptId, `follow-up:${lease.id}`]) : await tx.query(
        `INSERT INTO idk.messages (owner_id, conversation_id, id, role, body_enc, sent_at, status, detail_enc, key_id, client_key, updated_at, assistant_provenance)
         VALUES ($1, $2, $3, 'assistant', $4, $5::timestamptz, 'complete', $6, $7, $8, $5::timestamptz, $9)
         ON CONFLICT (owner_id, conversation_id, client_key) WHERE client_key IS NOT NULL DO NOTHING`,
        [asker, row.conversation_id, id, await sealer.text(text, at.messageBody(asker, row.conversation_id, id)), now,
          await sealer.json(detail, at.messageDetail(asker, row.conversation_id, id)), sealer.keyId, `follow-up:${lease.id}`, source === undefined ? 'independent' : 'knowledge']);
      if (inserted.rowCount === 1) {
        if (source !== undefined && row.protection !== 'device') {
          await tx.query(`INSERT INTO idk.saved_reply_dependencies (owner_id, conversation_id, message_id, article_id, revision_id)
            VALUES ($1, $2, $3, $4, $5)`, [asker, row.conversation_id, id, articleId, source.revision_id]);
        }
        // The conversation moves to the top of the asker's list: that is how they find out.
        await tx.query('UPDATE idk.conversations SET updated_at = $3::timestamptz WHERE owner_id = $1 AND id = $2',
          [asker, row.conversation_id, now]);
      }
    });
  };
}
