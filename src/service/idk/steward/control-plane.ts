import { parseView, views, type ArticleScope, type Tier } from '../../../domain/idk/access-v2.js';
import { createHash, randomUUID } from 'node:crypto';
import { b3Kinds, maxActivityTtlMs, activityFutureSkewMs, type B3Kind } from '../../../domain/idk/activity.js';
import {
  carriesSharedText, gapIsFinal, resolutionPurges, statusForResolution,
  type GapResolution, type GapStatus, type GapTriage,
} from '../../../domain/idk/steward.js';
import type { Database, Queryable } from '../../../ports/idk/database.js';
import type { ObjectStore, UploadScanner } from '../../../ports/idk/object-store.js';
import type { KnowledgePublisher, PublishInput, PublishOutcome } from '../../../ports/idk/publisher.js';
import type { WorkerContext } from '../../../ports/idk/request-context.js';
import type { ArticleRetirer } from '../../../ports/idk/steward-runtime.js';
import { openAnswers } from '../gaps/admin.js';
import { FOLLOW_UP_KIND } from '../gaps/follow-up.js';
import { at as sealedAt, unlessWithheld, type Sealer } from '../sealing.js';
import type { JobQueue } from '../jobs/queue.js';
import type { StewardConfig } from './config.js';
import { fail, iso, workerScope } from './http.js';
import { CHAT_KIND, type StoredRecipient } from './outbox.js';

/**
 * Bananabot's control plane: the tools idk gives the steward, and the guardrails it keeps whatever
 * the steward decides (founder decisions #57, #58, #59, #64). Bananabot runs in Dots and owns its
 * own queues, schedules, priorities and procedures; nothing here leases work to it, schedules it
 * or tells it what to do next. What idk keeps: permissions (one scope per tool), confidentiality
 * (only what a person chose to send, never their conversation), provenance and revision history
 * (every write through the one publisher, against the version read), rollback, an audit row per
 * write, and the `steward` kill switch, which stops every write.
 *
 * What a person sent is sealed in the database (migration 0013). Bananabot never holds the
 * environment key: idk opens a kept payload here, for this tool call only.
 */

export const KILL_SWITCH = 'steward';

/** At most this many more cases changed at the same instant as a full page's last one join that page. */
const TIED_MAX = 1000;
/**
 * A change takes its time from the clock when its transaction starts, but becomes visible only when
 * it commits. A list that showed changes right up to now could hand out a cursor past a change still
 * committing with an earlier time, and the next page would skip it. So the list shows only changes
 * at least this old: anything newer appears on a later poll, after the cursor.
 */
const SETTLE_MS = 30_000;

export interface ControlPlaneOptions {
  readonly db: Database;
  readonly queue: JobQueue;
  readonly publisher: KnowledgePublisher & Partial<ArticleRetirer> & { publishContribution?(worker: WorkerContext['principal'], id: string): Promise<PublishOutcome> };
  readonly clock: () => number;
  readonly config: Pick<StewardConfig, 'chatMessagesPerDay' | 'followUpsPerQuestion' | 'chatSpaces' | 'keepSubmissions'> & { readonly stewardSubject?: string };
  /** Asset storage. Absent until a private store and a scanner are bound: uploads are refused. */
  readonly objects?: ObjectStore | undefined;
  readonly scanner?: UploadScanner | undefined;
  readonly sealer: Sealer;
}

export interface GapFilter {
  readonly status?: readonly GapStatus[] | undefined;
  readonly resolution?: GapResolution | undefined;
  readonly hasAnswers?: boolean | undefined;
  /** Only cases changed after this instant (exclusive), oldest change first. */
  readonly updatedAfter?: string | undefined;
  readonly limit: number;
}

export interface ProgressUpdate {
  readonly status?: 'researching' | undefined;
  readonly triage?: GapTriage | undefined;
  readonly outcome?: string | undefined;
  /** When Bananabot expects to come back, its own choice. Null clears it. */
  readonly expectedBy?: string | null | undefined;
}

export interface Resolution {
  readonly resolution: GapResolution;
  readonly triage?: GapTriage | undefined;
  readonly outcome?: string | undefined;
  readonly articleId?: string | undefined;
}

export interface FollowUpInput {
  /** Bananabot's own idempotency key. The same key again returns the first follow-up. */
  readonly key: string;
  /** Bananabot's own words. Absent: idk's standard sentence for where the question stands. */
  readonly text?: string | undefined;
  readonly articleId?: string | undefined;
}

export interface ChatInput {
  readonly key: string;
  readonly recipient: { readonly kind: 'asker'; readonly caseId: string } |
    { readonly kind: 'space'; readonly space: string; readonly caseId?: string | undefined };
  readonly text: string;
}

export interface ActivityInput {
  readonly eventId: string;
  readonly kind: B3Kind;
  readonly articleId: string;
  readonly sequence: number;
  readonly issuedAt: number;
  readonly expiresAt: number;
  /** For `published`: the revision now in front of readers. */
  readonly revisionId?: string | undefined;
}

export interface SourceInput {
  /** The version Bananabot read, or null for a new source. A mismatch is `409 stale`. */
  readonly expectedVersion: string | null;
  readonly version: string;
  readonly enabled: boolean;
  readonly audienceKeys: readonly ('signed-in' | 'leaders' | 'staff' | 'admins')[];
  readonly campusKeys: readonly string[];
  readonly coversCentral: boolean;
  readonly connectorKey: string;
  readonly details: Readonly<Record<string, unknown>>;
}

export interface AssetInput {
  readonly id: string;
  readonly kind: 'image' | 'file';
  readonly mediaType: string;
  readonly audience?: 'signed-in' | 'leaders' | 'staff' | undefined;
  readonly audiences?: readonly Tier[] | undefined;
  readonly bytesBase64: string;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
}

const at = (ms: number) => new Date(ms).toISOString();

const DEFAULT_OUTCOME: Record<GapResolution | 'researching', string> = {
  researching: 'B3 is looking into it.',
  resolved: 'B3 found the answer and wrote it into an article, so the next person finds it.',
  'insufficient-evidence': 'B3 looked, but could not find enough to answer this with confidence. It keeps your question and may come back to it.',
  closed: 'B3 looked, and this is not something Favor’s knowledge base covers. What you shared has been deleted from B3’s side.',
};
/** A close in a deployment that keeps what people sent: nothing was deleted. */
const CLOSED_KEPT_OUTCOME = 'B3 looked, and this is not something Favor’s knowledge base covers. B3 has closed it and keeps what you shared.';

export const ASSET_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf'] as const;

interface CaseRow {
  id: string;
  receipt_id: string;
  status: GapStatus;
  resolution: GapResolution | null;
  view_scope: unknown;
  cleared_at: string | Date | null;
}

/** A kept payload, opened for this call. Null when there is none, or when it will not open. */
async function openPayload<T>(sealer: Sealer, row: { id: string; payload_enc: Uint8Array | null; asker_id: string | null }):
  Promise<T | null> {
  if (row.payload_enc === null || row.asker_id === null) return null;
  return unlessWithheld(() => sealer.openJson<T>(row.payload_enc, sealedAt.casePayload(row.asker_id ?? '', row.id)));
}

export class StewardControlPlane {
  constructor(private readonly options: ControlPlaneOptions) {}

  /** A write under the worker's own role, refused while the kill switch is engaged. */
  async #write<T>(worker: WorkerContext, work: (tx: Queryable) => Promise<T>): Promise<T> {
    return this.options.db.transaction(workerScope(worker), async (tx) => {
      if (await switchedOff(tx)) fail(503, 'switched_off');
      return work(tx);
    });
  }

  #read<T>(worker: WorkerContext, work: (tx: Queryable) => Promise<T>): Promise<T> {
    return this.options.db.transaction(workerScope(worker), work);
  }

  // ------------------------------------------------------------------ what is waiting

  /**
   * A read-only summary of what is waiting, for Bananabot's own schedules in Dots to look at. It
   * leases nothing and orders nothing: priorities are Bananabot's.
   */
  async waiting(worker: WorkerContext) {
    const now = this.options.clock();
    return this.#read(worker, async (tx) => {
      const byState = await tx.query<{ status: GapStatus; resolution: GapResolution | null; n: number | string;
        oldest: string | Date }>(
        `SELECT status, resolution, count(*) AS n, min(updated_at) AS oldest FROM idk.gap_cases
         WHERE cleared_at IS NULL GROUP BY status, resolution ORDER BY status, resolution`);
      const answered = await tx.query<{ n: number | string }>(
        `SELECT count(DISTINCT a.case_id) AS n FROM idk.gap_answers a JOIN idk.gap_cases c ON c.id = a.case_id
         WHERE c.cleared_at IS NULL`);
      const due = await tx.query<{ n: number | string }>(
        `SELECT count(*) AS n FROM idk.articles a
         JOIN idk.revisions r ON r.article_id = a.id AND r.id = a.published_revision_id
         WHERE a.state IN ('active','outdated')
           AND greatest(r.created_at, a.reviewed_at) <= $1::timestamptz - interval '6 months'`, [at(now)]);
      return {
        questions: byState.rows.map((r) => ({ status: r.status, resolution: r.resolution, count: Number(r.n),
          oldestUpdate: iso(r.oldest) })),
        questionsWithOperatorAnswers: Number(answered.rows[0]?.n ?? 0),
        articlesDueForReview: Number(due.rows[0]?.n ?? 0),
      };
    });
  }

  // ------------------------------------------------------------------ questions

  /**
   * Cases, newest change last, without their content. Read one to see what was shared. A full page
   * never ends between cases changed at the same instant: it takes the rest of them too, so the
   * next page, asked for with `updatedAfter` set to `next`, misses none.
   */
  async listGaps(worker: WorkerContext, filter: GapFilter) {
    const settled = at(this.options.clock() - SETTLE_MS);
    return this.#read(worker, async (tx) => {
      type Row = { id: string; status: GapStatus; resolution: GapResolution | null; triage: GapTriage | null;
        cleared: boolean; created_at: string | Date; updated_at: string | Date; expected_by: string | Date | null;
        answers: number | string };
      const select = (where: string, limit: number, values: unknown[]) => tx.query<Row>(
        `SELECT c.id, c.status, c.resolution, c.triage, c.cleared_at IS NOT NULL AS cleared, c.created_at, c.updated_at,
           c.expected_by, (SELECT count(*) FROM idk.gap_answers a WHERE a.case_id = c.id) AS answers
         FROM idk.gap_cases c
         WHERE ($1::text[] IS NULL OR c.status = ANY ($1::text[]))
           AND ($2::text IS NULL OR c.resolution = $2)
           AND ($3::boolean IS NULL OR EXISTS (SELECT 1 FROM idk.gap_answers a WHERE a.case_id = c.id) = $3)
           AND c.updated_at <= $4::timestamptz
           AND ${where}
         ORDER BY c.updated_at, c.id LIMIT ${limit}`,
        [filter.status === undefined ? null : [...filter.status], filter.resolution ?? null, filter.hasAnswers ?? null, settled, ...values]);
      const page = (await select('($5::timestamptz IS NULL OR c.updated_at > $5::timestamptz)', filter.limit,
        [filter.updatedAfter ?? null])).rows;
      const full = page.length === filter.limit;
      const last = page.at(-1);
      if (full && last !== undefined) {
        const tied = await select('c.updated_at = $5::timestamptz AND c.id > $6', TIED_MAX, [last.updated_at, last.id]);
        page.push(...tied.rows);
      }
      const cases = page.map((r) => ({
        id: r.id, status: r.status, resolution: r.resolution, triage: r.triage, kept: !r.cleared,
        createdAt: iso(r.created_at), updatedAt: iso(r.updated_at), expectedBy: iso(r.expected_by), answers: Number(r.answers),
      }));
      return { cases, next: full ? cases.at(-1)?.updatedAt ?? null : null };
    });
  }

  /** The confirmed payload and any operator answers, only while the submission is kept. */
  async readGap(worker: WorkerContext, caseId: string) {
    return this.#read(worker, async (tx) => {
      const found = await tx.query<{ id: string; status: GapStatus; resolution: GapResolution | null; triage: GapTriage | null;
        payload_enc: Uint8Array | null; asker_id: string | null; attachment_ids: string[]; created_at: string | Date; view_scope: unknown;
        updated_at: string | Date; expected_by: string | Date | null }>(
        `SELECT c.id, c.status, c.resolution, c.triage, c.payload_enc, r.owner_id AS asker_id, c.attachment_ids, c.created_at,
           c.updated_at, c.expected_by, c.view_scope
         FROM idk.gap_cases c LEFT JOIN idk.gap_receipts r ON r.id = c.receipt_id
         WHERE c.id = $1 AND c.cleared_at IS NULL AND c.payload_enc IS NOT NULL`, [caseId]);
      const row = found.rows[0];
      const payload = row === undefined ? null : await openPayload<unknown>(this.options.sealer, row);
      // Not kept, or kept but it will not open (moved, tampered): either way there is nothing to read.
      if (row === undefined || payload === null) return fail(404, 'not_found');
      const answers = await openAnswers(tx, this.options.sealer, caseId);
      return {
        id: row.id, status: row.status, resolution: row.resolution, triage: row.triage, payload,
        viewScope: parseView(row.view_scope), attachmentIds: row.attachment_ids, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
        expectedBy: iso(row.expected_by),
        operatorAnswers: answers.map((a) => ({ id: a.id, contributorId: a.contributor_id, body: a.body, links: a.links,
          createdAt: iso(a.created_at) })),
      };
    });
  }

  /** Progress: researching, a triage, a short outcome line, and Bananabot's own expected timing. */
  async updateGap(worker: WorkerContext, caseId: string, update: ProgressUpdate) {
    const { clock } = this.options;
    return this.#write(worker, async (tx) => {
      const kase = await lockCase(tx, caseId);
      const now = at(clock());
      const status: GapStatus = update.status ?? kase.status;
      // Picking a question up again clears the earlier resolution.
      const resolution = update.status === 'researching' ? null : kase.resolution;
      const expectedBy = update.expectedBy === undefined ? undefined : update.expectedBy;
      await tx.query(`UPDATE idk.gap_cases SET status = $2, resolution = $3, triage = coalesce($4, triage),
          expected_by = CASE WHEN $5::boolean THEN $6::timestamptz ELSE expected_by END, updated_at = $7::timestamptz
        WHERE id = $1`,
      [caseId, status, resolution, update.triage ?? null, expectedBy !== undefined, expectedBy ?? null, now]);
      const outcome = update.outcome ?? (update.status === 'researching' ? DEFAULT_OUTCOME.researching : undefined);
      // The worker may write these receipt columns but not read them back, so only named values are set.
      const sets = ['status = $2', 'resolution = $3', 'updated_at = $4::timestamptz'];
      const values: unknown[] = [kase.receipt_id, status, resolution, now];
      if (outcome !== undefined) { values.push(outcome.slice(0, 600)); sets.push(`outcome = $${values.length}`); }
      // Picked up again: an article it was written into earlier is no longer its answer.
      if (update.status === 'researching') sets.push('article_id = NULL');
      if (expectedBy !== undefined) { values.push(expectedBy); sets.push(`expected_by = $${values.length}::timestamptz`); }
      const receipt = await tx.query<{ owner_id: string }>(
        `UPDATE idk.gap_receipts SET ${sets.join(', ')} WHERE id = $1 AND status <> 'withdrawn' RETURNING owner_id`, values);
      if (receipt.rows[0] === undefined) return fail(409, 'case_closed');
      await audit(tx, worker, now, 'gap.progress', 'gap_case', caseId,
        { status, triage: update.triage ?? null, expectedBy: expectedBy ?? null });
      return { id: caseId, status, resolution, expectedBy: expectedBy ?? null };
    });
  }

  /**
   * What came of it. `resolved` needs an active article with a published version; `closed`
   * deletes what was shared at once, unless the deployment keeps submissions, when it closes the
   * question and keeps everything; `insufficient-evidence` keeps it. Nothing is said to the
   * asker beyond their receipt unless Bananabot also posts a follow-up.
   */
  async resolve(worker: WorkerContext, caseId: string, input: Resolution) {
    const { clock, config } = this.options;
    return this.#write(worker, async (tx) => {
      const kase = await lockCase(tx, caseId);
      const now = at(clock());
      let articleId: string | null = null;
      if (input.resolution === 'resolved') {
        if (input.articleId === undefined) fail(400, 'article_required');
        await checkGapArticle(tx, input.articleId, kase.view_scope);
        articleId = input.articleId ?? null;
      } else if (input.articleId !== undefined) {
        fail(400, 'article_only_when_resolved');
      }
      const status = statusForResolution(input.resolution);
      // Closed means closed; in a deployment that keeps what people sent, it is also kept.
      const purge = resolutionPurges(input.resolution) && config.keepSubmissions !== true;
      await tx.query(`UPDATE idk.gap_cases SET status = $2, resolution = $3, triage = coalesce($4, triage),
          payload = CASE WHEN $5::boolean THEN NULL ELSE payload END,
          payload_enc = CASE WHEN $5::boolean THEN NULL ELSE payload_enc END,
          attachment_ids = CASE WHEN $5::boolean THEN '{}'::uuid[] ELSE attachment_ids END,
          cleared_at = CASE WHEN $5::boolean THEN $6::timestamptz ELSE cleared_at END,
          expected_by = NULL, updated_at = $6::timestamptz
        WHERE id = $1`, [caseId, status, input.resolution, input.triage ?? null, purge, now]);
      const outcome = (input.outcome ?? (input.resolution === 'closed' && !purge ? CLOSED_KEPT_OUTCOME : DEFAULT_OUTCOME[input.resolution])).slice(0, 600);
      // The worker may set the article link but not read it back (0005 grants it named columns). It is
      // set every time, so an outcome without an article never keeps one from an earlier outcome.
      const receipt = await tx.query<{ owner_id: string }>(
        `UPDATE idk.gap_receipts SET status = $2, resolution = $3, outcome = $4, expected_by = NULL, updated_at = $5::timestamptz,
           article_id = $6 WHERE id = $1 AND status <> 'withdrawn' RETURNING owner_id`,
      [kase.receipt_id, status, input.resolution, outcome, now, articleId]);
      if (receipt.rows[0] === undefined) return fail(409, 'case_closed');
      await audit(tx, worker, now, 'gap.resolve', 'gap_case', caseId,
        { resolution: input.resolution, triage: input.triage ?? null, articleId, deleted: purge });
      return { id: caseId, status, resolution: input.resolution, kept: !purge };
    });
  }

  /**
   * A message into the asker's own conversation, written by idk as the asker's idk thread, when
   * Bananabot chooses to send one. It links an article only if the asker may read it then.
   */
  async followUp(worker: WorkerContext, caseId: string, input: FollowUpInput) {
    const { clock, queue, config } = this.options;
    return this.#write(worker, async (tx) => {
      const found = await tx.query<{ receipt_id: string; status: GapStatus; resolution: GapResolution | null; view_scope: unknown; kept: boolean }>(
        'SELECT receipt_id, status, resolution, view_scope, cleared_at IS NULL AS kept FROM idk.gap_cases WHERE id = $1 FOR UPDATE', [caseId]);
      const kase = found.rows[0];
      if (kase === undefined) return fail(404, 'not_found');
      if (kase.status === 'withdrawn') return fail(409, 'case_closed');
      const receipt = await tx.query<{ owner_id: string }>('SELECT owner_id FROM idk.gap_receipts WHERE id = $1', [kase.receipt_id]);
      const owner = receipt.rows[0]?.owner_id;
      if (owner === undefined) return fail(409, 'case_closed');
      if (input.articleId !== undefined) await checkGapArticle(tx, input.articleId, kase.view_scope);
      const sent = await tx.query<{ n: number | string }>(
        `SELECT count(*) AS n FROM idk.jobs WHERE kind = $1 AND payload->>'receiptId' = $2`, [FOLLOW_UP_KIND, kase.receipt_id]);
      const { id, created } = await queue.enqueue(tx, {
        kind: FOLLOW_UP_KIND,
        dedupeKey: `${kase.receipt_id}:${input.key}`,
        payload: { receiptId: kase.receipt_id, caseId, text: input.text ?? null, articleId: input.articleId ?? null,
          status: kase.status, resolution: kase.resolution, kept: kase.kept },
        owner: { kind: 'person', id: owner },
      });
      if (created && Number(sent.rows[0]?.n ?? 0) >= config.followUpsPerQuestion) fail(429, 'too_many');
      if (created) {
        await audit(tx, worker, at(clock()), 'gap.follow-up', 'gap_case', caseId, { job: id, ownWords: input.text !== undefined });
      }
      return { id, queued: created };
    });
  }

  /**
   * A Google Chat message B3 chose to send: to the asker of a question (addressed by idk at
   * delivery, never named here) or to a configured space. In B3's own words: a message carrying
   * a run of what a person shared is refused. Delivery stays off until configured.
   */
  async chat(worker: WorkerContext, input: ChatInput) {
    const { clock, config } = this.options;
    if (input.recipient.kind === 'space' && !config.chatSpaces.includes(input.recipient.space)) fail(400, 'unknown_space');
    return this.#write(worker, async (tx) => {
      const now = clock();
      const key = `chat:${input.key}`;
      // One queueing at a time: two calls with the same key would otherwise both miss and the second
      // fail on the key, and calls with different keys could all pass the daily count together.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('idk.steward-chat-queue', 0))`);
      const caseId = input.recipient.caseId ?? null;
      const recipient: StoredRecipient = input.recipient.kind === 'asker'
        ? { kind: 'asker', caseId: input.recipient.caseId } : { kind: 'space', space: input.recipient.space };
      // A retry is the same message to the same place. Once a message is done its words are kept only
      // as a digest, so the comparison uses the digest then.
      const existing = await tx.query<{ state: string; record_id: string; same: boolean }>(
        `SELECT state, record_id, (payload->'recipient' = $2::jsonb AND gap_case_id IS NOT DISTINCT FROM $3::uuid
           AND coalesce(payload->>'text' = $4, payload->>'textDigest' = encode(sha256(convert_to($4, 'UTF8')), 'hex'), false)) AS same
         FROM idk.steward_outbox WHERE idempotency_key = $1`, [key, JSON.stringify(recipient), caseId, input.text]);
      const before = existing.rows[0];
      if (before !== undefined) {
        if (!before.same) return fail(409, 'key_reused', ['That key was used for a different message.']);
        return { id: before.record_id, state: before.state, created: false };
      }
      if (caseId !== null) {
        const found = await tx.query<CaseRow & { payload_enc: Uint8Array | null; asker_id: string | null }>(
          `SELECT c.id, c.receipt_id, c.status, c.resolution, c.payload_enc, r.owner_id AS asker_id, c.cleared_at
           FROM idk.gap_cases c LEFT JOIN idk.gap_receipts r ON r.id = c.receipt_id WHERE c.id = $1`, [caseId]);
        const kase = found.rows[0];
        if (kase === undefined) return fail(404, 'not_found');
        if (kase.status === 'withdrawn') return fail(409, 'case_closed');
        type Shared = { summary?: string; messages?: { text: string }[] };
        const payload = await openPayload<Shared>(this.options.sealer, kase);
        // A kept payload that will not open cannot be checked against, so nothing is queued.
        if (kase.payload_enc !== null && payload === null) return fail(409, 'case_unreadable');
        const shared = [payload?.summary ?? '', ...(payload?.messages ?? []).map((m) => m.text)];
        if (carriesSharedText(input.text, shared)) {
          fail(422, 'carries_conversation', ['A message from B3 is in its own words. It does not pass on what a person shared.']);
        }
      }
      {
        // Any message can still carry another question's words, whether it names a question or not:
        // it is checked against every question whose words are still kept. A space is read by people
        // the asker never chose, and an asker is never sent someone else's question.
        type Shared = { summary?: string; messages?: { text: string }[] };
        const kept = await tx.query<{ id: string; payload_enc: Uint8Array | null; asker_id: string | null }>(
          `SELECT c.id, c.payload_enc, r.owner_id AS asker_id
           FROM idk.gap_cases c LEFT JOIN idk.gap_receipts r ON r.id = c.receipt_id
           WHERE c.cleared_at IS NULL AND c.payload_enc IS NOT NULL`);
        for (const row of kept.rows) {
          const payload = await openPayload<Shared>(this.options.sealer, row);
          if (payload === null) continue;
          if (carriesSharedText(input.text, [payload.summary ?? '', ...(payload.messages ?? []).map((m) => m.text)])) {
            fail(422, 'carries_conversation', ['A message from B3 is in its own words. It does not pass on what a person shared.']);
          }
        }
      }
      const recent = await tx.query<{ n: number | string }>(
        `SELECT count(*) AS n FROM idk.steward_outbox WHERE kind = $2 AND created_at > $1::timestamptz`,
        [at(now - 24 * 3_600_000), CHAT_KIND]);
      if (Number(recent.rows[0]?.n ?? 0) >= config.chatMessagesPerDay) fail(429, 'too_many');
      const id = randomUUID();
      await tx.query(`INSERT INTO idk.steward_outbox (idempotency_key, kind, record_id, next_attempt_at, payload, gap_case_id, created_at)
        VALUES ($1, $2, $3, $4::timestamptz, $5::jsonb, $6, $4::timestamptz)`,
      [key, CHAT_KIND, id, at(now), JSON.stringify({ text: input.text, recipient }), caseId]);
      await audit(tx, worker, at(now), 'chat.queue', 'steward_chat', id, { recipient: recipient.kind, caseId });
      return { id, state: 'pending', created: true };
    });
  }

  // ------------------------------------------------------------------ knowledge

  /** Every article, whatever its audience: Bananabot is the steward. */
  async searchArticles(worker: WorkerContext, input: { q: string; state: 'active' | 'inactive' | 'outdated' | 'proposed' | 'all';
    limit: number; offset: number }) {
    return this.#read(worker, async (tx) => {
      const rows = await tx.query<Record<string, unknown>>(
        `SELECT a.id, a.slug, a.family_id AS "familyId", a.kb_number AS "kbNumber", a.audiences, a.campuses, a.kind, a.state, a.published_revision_id AS "publishedRevisionId",
           a.current_version AS "currentVersion", r.title, r.summary
         FROM idk.articles a LEFT JOIN idk.revisions r ON r.article_id = a.id AND r.id = a.published_revision_id
         WHERE ($1 = 'all' OR a.state = $1 OR ($1 = 'active' AND a.state = 'outdated'))
           AND ($2 = '' OR r.search_document @@ websearch_to_tsquery('english', $2))
         ORDER BY CASE WHEN $2 = '' THEN 0 ELSE ts_rank(r.search_document, websearch_to_tsquery('english', $2)) END DESC,
           a.slug, a.id
         LIMIT $3 OFFSET $4`, [input.state, input.q, input.limit, input.offset]);
      return { articles: rows.rows.map((r) => ({ ...r, currentVersion: Number(r['currentVersion']) })) };
    });
  }

  async article(worker: WorkerContext, articleId: string) {
    return this.#read(worker, async (tx) => {
      const found = await tx.query<Record<string, unknown>>(
        `SELECT id, slug, family_id AS "familyId", kb_number AS "kbNumber", audiences, campuses, kind, node_id AS "nodeId", state, published_revision_id AS "publishedRevisionId",
           current_version AS "currentVersion", generation, watch_state AS "watchState", watch_reason AS "watchReason"
         FROM idk.articles WHERE id = $1`, [articleId]);
      const article = found.rows[0];
      if (article === undefined) return fail(404, 'not_found');
      const revision = typeof article['publishedRevisionId'] === 'string'
        ? await revisionOf(tx, articleId, article['publishedRevisionId']) : null;
      return { article: { ...article, generation: Number(article['generation']) }, published: revision };
    });
  }

  async revision(worker: WorkerContext, articleId: string, revisionId: string) {
    return this.#read(worker, async (tx) => (await revisionOf(tx, articleId, revisionId)) ?? fail(404, 'not_found'));
  }

  async publish(worker: WorkerContext, input: Omit<PublishInput, 'actor'>): Promise<PublishOutcome> {
    await this.#write(worker, async () => undefined);
    return this.options.publisher.publish({ ...input, actor: worker.principal });
  }

  async rollback(worker: WorkerContext, input: { articleId: string; expectedRevisionId: string; reason: string; keepScope?: boolean }): Promise<PublishOutcome> {
    await this.#write(worker, async () => undefined);
    return this.options.publisher.rollback({ ...input, actor: worker.principal });
  }

  async deprecate(worker: WorkerContext, input: { articleId: string; expectedRevisionId: string; replacementId: string | null;
    reason: string }): Promise<PublishOutcome> {
    const retire = this.options.publisher.deprecate;
    if (retire === undefined) return fail(503, 'not_configured');
    await this.#write(worker, async () => undefined);
    return retire.call(this.options.publisher, { ...input, worker: worker.principal });
  }

  async ageArticles(worker: WorkerContext) {
    return this.#write(worker, async (tx) => {
      const now = at(this.options.clock());
      const result = await tx.query<{ id: string }>(
        `UPDATE idk.articles a SET state = 'outdated' FROM idk.revisions r
         WHERE r.article_id = a.id AND r.id = a.published_revision_id AND a.state = 'active'
           AND greatest(r.created_at, a.reviewed_at) <= $1::timestamptz - interval '6 months' RETURNING a.id`, [now]);
      for (const row of result.rows) await audit(tx, worker, now, 'knowledge.outdated', 'article', row.id, {});
      return { outdated: result.rows.length };
    });
  }

  async confirmReview(worker: WorkerContext, articleId: string, revisionId: string) {
    return this.#write(worker, async (tx) => {
      const now = at(this.options.clock());
      const result = await tx.query(
        `UPDATE idk.articles SET reviewed_at = $3::timestamptz, state = 'active'
         WHERE id = $1 AND published_revision_id = $2 AND state IN ('active','outdated') RETURNING id`,
        [articleId, revisionId, now]);
      if (result.rows.length === 0) fail(409, 'stale');
      await audit(tx, worker, now, 'knowledge.reviewed', 'article', articleId, { revisionId });
      return { articleId, revisionId, reviewedAt: now };
    });
  }

  async endorse(worker: WorkerContext, articleId: string, revisionId: string, withdraw = false) {
    if (this.options.config.stewardSubject !== undefined && worker.principal.id !== this.options.config.stewardSubject) fail(403, 'forbidden');
    return this.#write(worker, async (tx) => {
      const current = await tx.query<{ published_revision_id: string }>(
        `SELECT published_revision_id FROM idk.articles WHERE id = $1 AND state IN ('active','outdated') FOR SHARE`, [articleId]);
      if (current.rows[0] === undefined) fail(404, 'not_found');
      if (!withdraw && current.rows[0]?.published_revision_id !== revisionId) fail(409, 'stale');
      const now = at(this.options.clock());
      const result = await (withdraw ? tx.query(
        `UPDATE idk.endorsements SET withdrawn_at = $4::timestamptz
         WHERE article_id = $1 AND revision_id = $2 AND endorser_id = $3 AND endorser_kind = 'bot'
           AND withdrawn_at IS NULL RETURNING revision_id`, [articleId, revisionId, worker.principal.id, now]) : tx.query(
        `INSERT INTO idk.endorsements (article_id, revision_id, endorser_id, endorsed_at, endorser_kind)
         VALUES ($1, $2, $3, $4::timestamptz, 'bot')
         ON CONFLICT (article_id, revision_id, endorser_id) DO UPDATE SET withdrawn_at = NULL
         WHERE idk.endorsements.endorser_kind = 'bot' AND idk.endorsements.withdrawn_at IS NOT NULL RETURNING revision_id`,
        [articleId, revisionId, worker.principal.id, now]));
      if (result.rows.length > 0) await audit(tx, worker, now,
        withdraw ? 'knowledge.withdraw-endorsement' : 'knowledge.endorse', 'article', articleId, { revisionId });
      return { articleId, revisionId, changed: result.rows.length > 0 };
    });
  }

  async suggestions(worker: WorkerContext) {
    if (this.options.config.stewardSubject !== undefined && worker.principal.id !== this.options.config.stewardSubject) fail(403, 'forbidden');
    return this.#read(worker, async (tx) => {
      const rows = await tx.query(`SELECT c.id, c.article_id AS "articleId", c.view_scope AS "viewScope",
        c.proposed_audiences AS audiences, c.proposed_campuses AS campuses,
        r.title, r.summary, r.blocks, r.note, r.base_revision_id AS "baseRevisionId"
        FROM idk.contributions c JOIN idk.revisions r ON r.article_id = c.article_id AND r.id = c.revision_id
        WHERE c.status = 'checking' ORDER BY c.created_at, c.id LIMIT 100`);
      return { suggestions: rows.rows };
    });
  }

  async publishSuggestion(worker: WorkerContext, id: string): Promise<PublishOutcome> {
    if (this.options.config.stewardSubject !== undefined && worker.principal.id !== this.options.config.stewardSubject) fail(403, 'forbidden');
    const publish = this.options.publisher.publishContribution;
    if (publish === undefined) return fail(503, 'not_configured');
    await this.#write(worker, async () => undefined);
    return publish.call(this.options.publisher, worker.principal, id);
  }

  async returnSuggestion(worker: WorkerContext, id: string, action: 'reject' | 'follow-up', outcome: string) {
    if (this.options.config.stewardSubject !== undefined && worker.principal.id !== this.options.config.stewardSubject) fail(403, 'forbidden');
    return this.#write(worker, async (tx) => {
      const now = at(this.options.clock());
      const result = await tx.query(
        `UPDATE idk.contributions SET status = 'returned', outcome = $2, updated_at = $3::timestamptz
         WHERE id = $1 AND status = 'checking' RETURNING id`, [id, outcome, now]);
      if (result.rows.length === 0) {
        // A suggestion already decided is not a missing one: a retry learns it was done.
        const found = await tx.query('SELECT 1 FROM idk.contributions WHERE id = $1', [id]);
        return found.rows.length > 0 ? fail(409, 'already_decided') : fail(404, 'not_found');
      }
      // Every control-plane write leaves an audit row. The note is the proposer's to read, so it stays out.
      await audit(tx, worker, now, 'suggestion.return', 'contribution', id, { action });
      return { id, status: 'returned' };
    });
  }

  // ------------------------------------------------------------------ sources

  async sources(worker: WorkerContext) {
    return this.#read(worker, async (tx) => {
      const rows = await tx.query<{ id: string; version: string; enabled: boolean; audience_keys: string[]; campus_keys: string[];
        covers_central: boolean; connector_key: string; details: Record<string, unknown>; updated_by: string | null;
        updated_at: string | Date | null }>(
        `SELECT id, version, enabled, audience_keys, campus_keys, covers_central, connector_key, details, updated_by, updated_at
         FROM idk.source_registry ORDER BY id`);
      return { sources: rows.rows.map((r) => ({ id: r.id, version: r.version, enabled: r.enabled, audienceKeys: r.audience_keys,
        campusKeys: r.campus_keys, coversCentral: r.covers_central, connectorKey: r.connector_key, details: r.details,
        updatedBy: r.updated_by, updatedAt: iso(r.updated_at) })) };
    });
  }

  /** Registers or changes a source, against the version read. Sources are disabled, never deleted. */
  async putSource(worker: WorkerContext, id: string, input: SourceInput) {
    const { clock } = this.options;
    return this.#write(worker, async (tx) => {
      // FOR UPDATE locks nothing when the source is new, so two first registrations would both pass.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('idk.source:' || $1, 0))`, [id]);
      const found = await tx.query<{ version: string }>('SELECT version FROM idk.source_registry WHERE id = $1 FOR UPDATE', [id]);
      const current = found.rows[0]?.version ?? null;
      if (current !== input.expectedVersion) return fail(409, 'stale', ['The source changed since it was read.']);
      if (current !== null && current === input.version) fail(400, 'version_unchanged', ['A change needs a new version.']);
      const now = at(clock());
      await tx.query(`INSERT INTO idk.source_registry (id, version, enabled, audience_keys, campus_keys, covers_central,
          connector_key, details, updated_by, updated_at)
        VALUES ($1, $2, $3, $4::text[], $5::text[], $6, $7, $8::jsonb, $9, $10::timestamptz)
        ON CONFLICT (id) DO UPDATE SET version = excluded.version, enabled = excluded.enabled,
          audience_keys = excluded.audience_keys, campus_keys = excluded.campus_keys, covers_central = excluded.covers_central,
          connector_key = excluded.connector_key, details = excluded.details, updated_by = excluded.updated_by,
          updated_at = excluded.updated_at`,
      [id, input.version, input.enabled, [...input.audienceKeys], [...input.campusKeys], input.coversCentral, input.connectorKey,
        JSON.stringify(input.details), worker.principal.id, now]);
      await audit(tx, worker, now, 'source.put', 'source', id,
        { from: current, to: input.version, enabled: input.enabled, audienceKeys: input.audienceKeys });
      return { id, version: input.version, created: current === null };
    });
  }

  // ------------------------------------------------------------------ assets

  /**
   * A picture or file for an article. Refused until a private object store and a scanner are
   * bound. Scanned before it is stored; stored before it is recorded; never given a public address.
   */
  async uploadAsset(worker: WorkerContext, input: AssetInput) {
    const { objects, scanner, clock } = this.options;
    if (objects === undefined || scanner === undefined) return fail(503, 'storage_unbound');
    if (input.kind === 'image' && !input.mediaType.startsWith('image/')) fail(400, 'invalid_media_type');
    if (input.kind === 'file' && input.mediaType.startsWith('image/')) fail(400, 'invalid_media_type');
    const bytes = new Uint8Array(Buffer.from(input.bytesBase64, 'base64'));
    if (bytes.length === 0) fail(400, 'empty');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    // A retry is the same upload only if everything it says matches. The same bytes for a different
    // audience, kind or type is a different request, and is refused rather than answered as done.
    const existing = await this.#read(worker, async (tx) =>
      (await tx.query<{ sha256: string; state: string; same: boolean }>(
        `SELECT sha256, state, (kind = $2 AND media_type = $3
            AND audiences @> coalesce($4::text[], idk.expand_audience($5::text), '{}')
            AND audiences <@ coalesce($4::text[], idk.expand_audience($5::text), '{}')) AS same
         FROM idk.assets WHERE id = $1`,
        [input.id, input.kind, input.mediaType, input.audiences ?? null, input.audience ?? null])).rows[0]);
    if (existing !== undefined) {
      if (existing.sha256 !== sha256 || !existing.same) fail(409, 'asset_exists');
      return { id: input.id, state: existing.state, created: false };
    }
    await this.#write(worker, async () => undefined);
    if ((await scanner.scan({ bytes, declaredType: input.mediaType })) !== 'clean') fail(422, 'rejected');
    const key = `assets/${randomUUID()}`;
    await objects.put(key, bytes, input.mediaType);
    let written: { id: string; state: string; created: true } | { raced: { sha256: string; state: string; same: boolean } };
    try {
      written = await this.#write(worker, async (tx) => {
        const now = at(clock());
        // Two uploads of the same id at once both pass the check above. The second one to get here
        // finds the first's row and is answered as the first was, not with a unique-key failure.
        const inserted = await tx.query(`INSERT INTO idk.assets (id, kind, media_type, size_bytes, sha256, object_key, audiences, width, height,
            created_by_kind, created_by_id, created_at, state)
          VALUES ($1, $2, $3, $4, $5, $6, coalesce($7::text[], idk.expand_audience($12::text), '{}'), $8, $9, 'worker', $10, $11::timestamptz, 'approved')
          ON CONFLICT (id) DO NOTHING`,
        [input.id, input.kind, input.mediaType, bytes.length, sha256, key, input.audiences ?? null, input.width ?? null,
          input.height ?? null, worker.principal.id, now, input.audience ?? null]);
        if (inserted.rowCount === 0) {
          const raced = (await tx.query<{ sha256: string; state: string; same: boolean }>(
            `SELECT sha256, state, (kind = $2 AND media_type = $3
                AND audiences @> coalesce($4::text[], idk.expand_audience($5::text), '{}')
                AND audiences <@ coalesce($4::text[], idk.expand_audience($5::text), '{}')) AS same
             FROM idk.assets WHERE id = $1`,
            [input.id, input.kind, input.mediaType, input.audiences ?? null, input.audience ?? null])).rows[0];
          return { raced: raced ?? { sha256: '', state: '', same: false } };
        }
        await audit(tx, worker, now, 'asset.upload', 'asset', input.id, { sha256, audiences: input.audiences ?? [] });
        return { id: input.id, state: 'approved', created: true as const };
      });
    } catch (error) {
      await objects.remove(key).catch(() => undefined);
      throw error;
    }
    if (!('raced' in written)) return written;
    // The stored copy is the other upload's; this one's bytes are not kept.
    await objects.remove(key).catch(() => undefined);
    if (written.raced.sha256 !== sha256 || !written.raced.same) fail(409, 'asset_exists');
    return { id: input.id, state: written.raced.state, created: false };
  }

  // ------------------------------------------------------------------ signals

  /** Counts and anonymous notes, reader flags, freshness due, question volume. Never who. */
  async signals(worker: WorkerContext) {
    const now = this.options.clock();
    return this.#read(worker, async (tx) => {
      const helpfulness = await tx.query<{ articleId: string; version: number; useful: number | string; notUseful: number | string }>(
        `SELECT h.article_id AS "articleId", h.version, h.useful, h.not_useful AS "notUseful"
         FROM idk.helpfulness_counts h JOIN idk.articles a ON a.id = h.article_id AND a.current_version = h.version
         ORDER BY h.not_useful DESC, h.article_id LIMIT 500`);
      const notes = await tx.query<{ articleId: string; version: number; note: string; answeredOn: string | Date }>(
        `SELECT n.article_id AS "articleId", n.version, n.note, n.answered_on AS "answeredOn"
         FROM idk.helpfulness_notes n JOIN idk.articles a ON a.id = n.article_id AND a.current_version = n.version
         ORDER BY n.answered_on DESC LIMIT 200`);
      const flags = await tx.query<{ articleId: string; status: string; n: number | string }>(
        `SELECT article_id AS "articleId", status, count(*) AS n FROM idk.contributions
         WHERE updated_at > $1::timestamptz GROUP BY article_id, status ORDER BY article_id, status`, [at(now - 90 * 86_400_000)]);
      const due = await tx.query<{ articleId: string; revisionId: string; reviewDueAt: string | Date | null }>(
        `SELECT a.id AS "articleId", a.published_revision_id AS "revisionId", greatest(r.created_at, a.reviewed_at) + interval '6 months' AS "reviewDueAt"
         FROM idk.articles a
         JOIN idk.revisions r ON r.article_id = a.id AND r.id = a.published_revision_id
         WHERE a.state IN ('active','outdated')
           AND greatest(r.created_at, a.reviewed_at) <= $1::timestamptz - interval '6 months'
         ORDER BY "reviewDueAt", a.id LIMIT 500`, [at(now)]);
      const gaps = await tx.query<{ status: GapStatus; resolution: GapResolution | null; triage: GapTriage | null; n: number | string }>(
        `SELECT status, resolution, triage, count(*) AS n FROM idk.gap_cases
         WHERE created_at > $1::timestamptz GROUP BY status, resolution, triage ORDER BY status, resolution, triage`,
        [at(now - 30 * 86_400_000)]);
      return {
        helpfulness: helpfulness.rows.map((r) => ({ ...r, useful: Number(r.useful), notUseful: Number(r.notUseful) })),
        notes: notes.rows.map((r) => ({ ...r, answeredOn: iso(r.answeredOn) })),
        contributions: flags.rows.map((r) => ({ articleId: r.articleId, status: r.status, count: Number(r.n) })),
        freshnessDue: due.rows.map((r) => ({ ...r, reviewDueAt: iso(r.reviewDueAt) })),
        questionsLast30Days: gaps.rows.map((r) => ({ status: r.status, resolution: r.resolution, triage: r.triage, count: Number(r.n) })),
      };
    });
  }

  // ------------------------------------------------------------------ B3 activity

  /**
   * Records one event for B3. Deduplicated by event id; a sequence or issue time older than the
   * article's watermark is refused; expiry is capped (5 s published, 30 s otherwise); `published`
   * only for the revision readers have now.
   */
  async emitActivity(worker: WorkerContext, input: ActivityInput): Promise<{ accepted: boolean; reason?: string }> {
    const now = this.options.clock();
    if (!b3Kinds.includes(input.kind)) fail(400, 'invalid_kind');
    if (input.issuedAt > now + activityFutureSkewMs) fail(400, 'from_the_future');
    if (input.expiresAt <= input.issuedAt || input.expiresAt - input.issuedAt > maxActivityTtlMs(input.kind)) {
      fail(400, 'expiry_too_long');
    }
    if (input.expiresAt <= now) fail(400, 'expired');
    return this.#write(worker, async (tx) => {
      // One event per article at a time. Before an article's first event there is no watermark row
      // for FOR UPDATE to lock, so two events could both pass and the older one land last.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('idk.activity:' || $1, 0))`, [input.articleId]);
      const seen = await tx.query('SELECT 1 FROM idk.activity_events WHERE event_id = $1', [input.eventId]);
      if (seen.rows.length > 0) return { accepted: false, reason: 'duplicate' };
      const found = await tx.query<{ state: string; published_revision_id: string | null }>(
        'SELECT state, published_revision_id FROM idk.articles WHERE id = $1', [input.articleId]);
      const article = found.rows[0];
      if (article?.state !== 'active' && article?.state !== 'outdated') return fail(404, 'not_found');
      if (input.kind === 'published' &&
        (article.published_revision_id === null || input.revisionId !== article.published_revision_id)) {
        fail(409, 'not_published');
      }
      const mark = await tx.query<{ sequence: number | string; issued_at: string | Date; expires_at: string | Date }>(
        'SELECT sequence, issued_at, expires_at FROM idk.activity_watermarks WHERE article_id = $1 FOR UPDATE', [input.articleId]);
      // The order only matters while the last event lives. After that a new job, or a restarted B3
      // that counts from 1 again, starts afresh; an old event delayed past its own expiry is
      // refused above as expired.
      const last = mark.rows.find((row) => new Date(row.expires_at).getTime() > now);
      if (last !== undefined && (input.sequence <= Number(last.sequence) || input.issuedAt < new Date(last.issued_at).getTime())) {
        return { accepted: false, reason: 'stale' };
      }
      await tx.query(`INSERT INTO idk.activity_events (event_id, kind, article_id, issued_at, expires_at)
        VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz)`,
      [input.eventId, input.kind, input.articleId, at(input.issuedAt), at(input.expiresAt)]);
      // A newer event replaces the ones before it. Without this, once the newer one expires (a
      // "published" lasts 5 seconds) the feed would show an older one that is still in its time.
      await tx.query(`UPDATE idk.activity_events SET expires_at = greatest(issued_at + interval '1 microsecond', $3::timestamptz)
        WHERE article_id = $1 AND event_id <> $2 AND expires_at > $3::timestamptz`,
      [input.articleId, input.eventId, at(input.issuedAt)]);
      await tx.query(`INSERT INTO idk.activity_watermarks (article_id, sequence, issued_at, expires_at, kind)
        VALUES ($1, $2, $3::timestamptz, $4::timestamptz, $5)
        ON CONFLICT (article_id) DO UPDATE SET sequence = excluded.sequence, issued_at = excluded.issued_at,
          expires_at = excluded.expires_at, kind = excluded.kind`,
      [input.articleId, input.sequence, at(input.issuedAt), at(input.expiresAt), input.kind]);
      return { accepted: true };
    });
  }

  // ------------------------------------------------------------------ health

  /** idk's own jobs (follow-ups, outbox), the outbox, and the kill switches. Bananabot's queues are in Dots. */
  async health(worker: WorkerContext) {
    const { queue } = this.options;
    return this.#read(worker, async (tx) => {
      const jobs = await queue.health(tx);
      const outbox = await tx.query<{ kind: string; state: string; n: number | string }>(
        'SELECT kind, state, count(*) AS n FROM idk.steward_outbox GROUP BY kind, state ORDER BY kind, state');
      const switches = await tx.query<{ name: string; engaged: boolean; reason: string; set_at: string | Date }>(
        'SELECT name, engaged, reason, set_at FROM idk.kill_switches ORDER BY name');
      return {
        jobs,
        deadLetters: jobs.reduce((sum, row) => sum + row.dead, 0),
        outbox: outbox.rows.map((r) => ({ kind: r.kind, state: r.state, count: Number(r.n) })),
        killSwitches: switches.rows.map((r) => ({ name: r.name, engaged: r.engaged, reason: r.reason, setAt: iso(r.set_at) })),
      };
    });
  }
}

export async function switchedOff(tx: Queryable, name = KILL_SWITCH): Promise<boolean> {
  const found = await tx.query<{ engaged: boolean }>('SELECT engaged FROM idk.kill_switches WHERE name = $1', [name]);
  return found.rows[0]?.engaged === true;
}

async function checkGapArticle(tx: Queryable, articleId: string, snapshot: unknown): Promise<void> {
  const article = (await tx.query<ArticleScope>(
    `SELECT a.campuses, a.audiences FROM idk.articles a
     JOIN idk.revisions r ON r.article_id = a.id AND r.id = a.published_revision_id
     WHERE a.id = $1 AND a.state IN ('active','outdated') AND r.change <> 'contribution' FOR SHARE OF a`,
    [articleId])).rows[0];
  const view = parseView(snapshot);
  if (article === undefined || view === null || !views(view, article)) fail(409, 'not_published');
}

/** A kept question, locked. Taken back, or closed (kept or not), answers 409: nothing more is written. */
async function lockCase(tx: Queryable, caseId: string): Promise<CaseRow> {
  const found = await tx.query<CaseRow>(
    'SELECT id, receipt_id, status, resolution, cleared_at, view_scope FROM idk.gap_cases WHERE id = $1 FOR UPDATE', [caseId]);
  const row = found.rows[0];
  if (row === undefined) return fail(404, 'not_found');
  if (row.cleared_at !== null || gapIsFinal(row.status, row.resolution)) return fail(409, 'case_closed');
  return row;
}

async function revisionOf(tx: Queryable, articleId: string, revisionId: string) {
  const found = await tx.query<Record<string, unknown>>(
    `SELECT id, version, title, summary, blocks, schema_version AS "schemaVersion", change, note,
       base_revision_id AS "baseRevisionId", rollback_of_revision_id AS "rollbackOfRevisionId",
       author_kind AS "authorKind", authorship, audiences, campuses, article_kind AS "kind", article_state AS "state",
       CASE WHEN agent_path IS NULL THEN NULL ELSE jsonb_build_object('repo','favorchurch/favor-skills',
         'path',agent_path,'commit',agent_commit) END AS "agentVersion", created_at AS "createdAt"
     FROM idk.revisions WHERE article_id = $1 AND id = $2`, [articleId, revisionId]);
  const row = found.rows[0];
  return row === undefined ? null : { ...row, createdAt: iso(row['createdAt'] as string | Date) };
}

async function audit(tx: Queryable, worker: WorkerContext, now: string, action: string, targetKind: string,
  targetId: string, detail: Record<string, unknown>): Promise<void> {
  await tx.query(`INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id, detail)
    VALUES ($1::timestamptz, 'worker', $2, $3, $4, $5, $6::jsonb)`,
  [now, worker.principal.id, action, targetKind, targetId, JSON.stringify(detail)]);
}
