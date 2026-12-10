import { randomUUID } from 'node:crypto';
import { b3Kinds, maxActivityTtlMs, activityFutureSkewMs, type B3Kind } from '../../../domain/idk/activity.js';
import {
  carriesSharedText, escalationWatchReason, gapIsFinal, gapNeedsFollowUp,
  type EscalationReason, type GapStatus, type GapTriage, type StewardSettableStatus,
} from '../../../domain/idk/steward.js';
import type { Database, Queryable } from '../../../ports/idk/database.js';
import type { KnowledgePublisher, PublishInput, PublishOutcome } from '../../../ports/idk/publisher.js';
import type { WorkerContext } from '../../../ports/idk/request-context.js';
import { FOLLOW_UP_KIND } from '../gaps/follow-up.js';
import type { JobQueue, Lease } from '../jobs/queue.js';
import type { StewardConfig } from './config.js';
import { fail, iso, workerScope } from './http.js';

/**
 * Bananabot's control plane (ADR 0019, section 9). Everything Bananabot's runtime does to idk
 * goes through here, with its worker credential, under the `idk_worker` role: lease work, read a
 * question's confirmed payload, report outcomes, publish through the one publisher, raise one of
 * the three exceptions, read anonymous signals, emit B3 activity, and queue its own notices and
 * work items. The `steward` kill switch stops every write. Outcomes are recorded from what was
 * written, never from what was asked for.
 */

/** Job kinds Bananabot's runtime leases. The scheduled runner handles the rest. */
export const STEWARD_JOB_KINDS = ['steward.gap', 'steward.freshness'] as const;
export const KILL_SWITCH = 'steward';

export const WORK_ITEM_FOOTER = 'Opened by B3 (Bananabot) under its own name. This is B3’s own work item, not a request from a person, and nothing was filed as anyone.';

export interface ControlPlaneOptions {
  readonly db: Database;
  readonly queue: JobQueue;
  readonly publisher: KnowledgePublisher;
  readonly clock: () => number;
  readonly config: Pick<StewardConfig, 'noticesPerDay'>;
}

export interface GapUpdate {
  readonly status: StewardSettableStatus;
  readonly triage?: GapTriage | undefined;
  readonly outcome?: string | undefined;
  readonly articleId?: string | undefined;
  readonly workItemId?: string | undefined;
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

export interface EscalationInput {
  readonly articleId: string;
  readonly reason: EscalationReason;
  readonly summary: string;
  readonly why: string;
  readonly evidence: readonly { readonly source: string; readonly kind: string; readonly says: string }[];
  readonly proposalRevisionId?: string | undefined;
}

const at = (ms: number) => new Date(ms).toISOString();

const DEFAULT_OUTCOME: Record<StewardSettableStatus, string> = {
  researching: 'B3 is looking into it.',
  answered: 'B3 found the answer and wrote it into an article, so the next person finds it.',
  working: 'This needed a person, so B3 opened a work item for Tech under its own name.',
  closed: 'B3 looked, and this is not something Favor’s knowledge base or Tech covers. Nothing was written or opened.',
};

interface CaseRow {
  id: string;
  receipt_id: string;
  status: GapStatus;
  payload: { summary?: string; messages?: { text: string }[] } | null;
  cleared_at: string | Date | null;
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

  // ------------------------------------------------------------------ work

  async lease(worker: WorkerContext, limit: number): Promise<Lease[]> {
    const { queue } = this.options;
    return this.#write(worker, async (tx) => {
      const leases = await queue.lease(tx, { kinds: STEWARD_JOB_KINDS, holder: worker.principal.id, limit });
      const live: Lease[] = [];
      for (const lease of leases) {
        const caseId = lease.payload['caseId'];
        if (lease.kind === 'steward.gap' && typeof caseId === 'string') {
          const found = await tx.query<{ status: GapStatus; cleared: boolean }>(
            'SELECT status, cleared_at IS NOT NULL AS cleared FROM idk.gap_cases WHERE id = $1', [caseId]);
          const row = found.rows[0];
          if (row === undefined || row.cleared || gapIsFinal(row.status)) {
            // Taken back or closed: the work stops here and is never handed out.
            await tx.query(`UPDATE idk.jobs SET state = 'cancelled', lease_holder = NULL, lease_until = NULL,
              last_error = 'the question is no longer open', updated_at = $2::timestamptz WHERE id = $1`,
            [lease.id, at(queue.now())]);
            continue;
          }
        }
        live.push(lease);
      }
      return live;
    });
  }

  async complete(worker: WorkerContext, jobId: string, fence: number): Promise<void> {
    const ok = await this.#write(worker, (tx) =>
      this.options.queue.complete(tx, { id: jobId, fence, holder: worker.principal.id }));
    if (!ok) fail(409, 'stale_lease');
  }

  async fail(worker: WorkerContext, jobId: string, fence: number, error: string, retryable: boolean): Promise<'retry' | 'dead'> {
    const result = await this.#write(worker, (tx) =>
      this.options.queue.fail(tx, { id: jobId, fence, holder: worker.principal.id }, error, { retryable }));
    if (result === 'stale') return fail(409, 'stale_lease');
    return result;
  }

  // ------------------------------------------------------------------ questions

  /** The confirmed payload, and only while it exists. A cleared record answers like none. */
  async readGap(worker: WorkerContext, caseId: string) {
    return this.#read(worker, async (tx) => {
      const found = await tx.query<{ id: string; status: GapStatus; triage: GapTriage | null; payload: unknown;
        attachment_ids: string[]; created_at: string | Date }>(
        `SELECT id, status, triage, payload, attachment_ids, created_at FROM idk.gap_cases
         WHERE id = $1 AND cleared_at IS NULL AND payload IS NOT NULL`, [caseId]);
      const row = found.rows[0];
      if (row === undefined) return fail(404, 'not_found');
      return { id: row.id, status: row.status, triage: row.triage, payload: row.payload,
        attachmentIds: row.attachment_ids, createdAt: iso(row.created_at) };
    });
  }

  async updateGap(worker: WorkerContext, caseId: string, update: GapUpdate) {
    const { queue, clock } = this.options;
    return this.#write(worker, async (tx) => {
      const kase = await lockCase(tx, caseId);
      const now = at(clock());
      let articleId: string | null = null;
      if (update.status === 'answered') {
        // "Answered" needs a published version to point at.
        if (update.articleId === undefined) fail(400, 'article_required');
        const article = await tx.query(
          `SELECT id FROM idk.articles WHERE id = $1 AND state = 'active' AND published_revision_id IS NOT NULL`,
          [update.articleId]);
        if (article.rows.length !== 1) fail(409, 'not_published');
        articleId = update.articleId ?? null;
      }
      if (update.status === 'working') {
        if (update.workItemId === undefined) fail(400, 'work_item_required');
        const item = await tx.query<{ state: string }>(
          'SELECT state FROM idk.steward_work_items WHERE id = $1 AND gap_case_id = $2', [update.workItemId, caseId]);
        const state = item.rows[0]?.state;
        if (state === undefined) fail(409, 'no_work_item');
        // Only an item that was really opened can be announced as opened.
        if (state !== 'opened') fail(409, 'work_item_not_opened');
      }
      const outcome = (update.outcome ?? DEFAULT_OUTCOME[update.status]).slice(0, 600);
      if (update.status === 'closed') {
        // Closing deletes what was shared from Bananabot's side. The asker keeps their receipt.
        await tx.query(`UPDATE idk.gap_cases SET status = 'closed', triage = coalesce($2, triage), payload = NULL,
          attachment_ids = '{}', cleared_at = $3::timestamptz, updated_at = $3::timestamptz WHERE id = $1`,
        [caseId, update.triage ?? null, now]);
      } else {
        await tx.query(`UPDATE idk.gap_cases SET status = $2, triage = coalesce($3, triage), updated_at = $4::timestamptz
          WHERE id = $1`, [caseId, update.status, update.triage ?? null, now]);
      }
      // The worker may set the article link but not read it back (0005 grants it four columns).
      const receipt = await tx.query<{ owner_id: string }>(articleId === null
        ? `UPDATE idk.gap_receipts SET status = $2, outcome = $3, updated_at = $4::timestamptz
           WHERE id = $1 AND status NOT IN ('withdrawn', 'closed') RETURNING owner_id`
        : `UPDATE idk.gap_receipts SET status = $2, outcome = $3, updated_at = $4::timestamptz, article_id = $5
           WHERE id = $1 AND status NOT IN ('withdrawn', 'closed') RETURNING owner_id`,
      [kase.receipt_id, update.status, outcome, now, ...(articleId === null ? [] : [articleId])]);
      const owner = receipt.rows[0]?.owner_id;
      if (owner === undefined) return fail(409, 'case_closed');
      if (gapNeedsFollowUp(update.status)) {
        await queue.enqueue(tx, {
          kind: FOLLOW_UP_KIND,
          dedupeKey: `${kase.receipt_id}:${update.status}`,
          payload: { receiptId: kase.receipt_id, caseId, status: update.status, articleId },
          owner: { kind: 'person', id: owner },
        });
      }
      await audit(tx, worker, now, 'gap.status', 'gap_case', caseId, { status: update.status, triage: update.triage ?? null });
      return { id: caseId, status: update.status, followUp: gapNeedsFollowUp(update.status) };
    });
  }

  /** Bananabot's own work item, queued for delivery under its own identity. */
  async openWorkItem(worker: WorkerContext, caseId: string, item: { title: string; body: string }) {
    const { clock } = this.options;
    return this.#write(worker, async (tx) => {
      const kase = await lockCase(tx, caseId);
      if (carriesSharedText(`${item.title}\n${item.body}`, (kase.payload?.messages ?? []).map((m) => m.text))) {
        fail(422, 'carries_conversation', ['Write the work item in B3’s own words. Do not paste the conversation.']);
      }
      const id = randomUUID();
      const now = at(clock());
      await tx.query(`INSERT INTO idk.steward_work_items (id, gap_case_id, title, state, created_at)
        VALUES ($1, $2, $3, 'proposed', $4::timestamptz)`, [id, caseId, item.title, now]);
      await tx.query(`INSERT INTO idk.steward_outbox (idempotency_key, kind, record_id, next_attempt_at, payload, gap_case_id, created_at)
        VALUES ($1, 'steward-work-item', $2, $3::timestamptz, $4::jsonb, $5, $3::timestamptz)`,
      [`work-item:${id}`, id, now, JSON.stringify({ title: item.title, body: `${item.body}\n\n${WORK_ITEM_FOOTER}` }), caseId]);
      await audit(tx, worker, now, 'work-item.propose', 'steward_work_item', id, { caseId });
      return { id, state: 'proposed' as const };
    });
  }

  /** A notice to the founder, in Bananabot's own words, never carrying a person's conversation. */
  async notice(worker: WorkerContext, input: { text: string; caseId?: string | undefined }) {
    const { clock, config } = this.options;
    return this.#write(worker, async (tx) => {
      const now = clock();
      if (input.caseId !== undefined) {
        const kase = await lockCase(tx, input.caseId);
        const shared = [kase.payload?.summary ?? '', ...(kase.payload?.messages ?? []).map((m) => m.text)];
        if (carriesSharedText(input.text, shared)) {
          fail(422, 'carries_conversation', ['A notice is in B3’s own words. It never passes on what a person shared.']);
        }
      }
      const recent = await tx.query<{ n: number | string }>(
        `SELECT count(*) AS n FROM idk.steward_outbox WHERE kind = 'steward-notice' AND created_at > $1::timestamptz`,
        [at(now - 24 * 3_600_000)]);
      if (Number(recent.rows[0]?.n ?? 0) >= config.noticesPerDay) fail(429, 'too_many');
      const id = randomUUID();
      await tx.query(`INSERT INTO idk.steward_outbox (idempotency_key, kind, record_id, next_attempt_at, payload, gap_case_id, created_at)
        VALUES ($1, 'steward-notice', $2, $3::timestamptz, $4::jsonb, $5, $3::timestamptz)`,
      [`notice:${id}`, id, at(now), JSON.stringify({ text: input.text }), input.caseId ?? null]);
      await audit(tx, worker, at(now), 'notice.queue', 'steward_notice', id, { caseId: input.caseId ?? null });
      return { id, state: 'pending' as const };
    });
  }

  // ------------------------------------------------------------------ knowledge

  async article(worker: WorkerContext, articleId: string) {
    return this.#read(worker, async (tx) => {
      const found = await tx.query<Record<string, unknown>>(
        `SELECT id, slug, audience, campus, kind, node_id AS "nodeId", state, published_revision_id AS "publishedRevisionId",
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

  async rollback(worker: WorkerContext, input: { articleId: string; expectedRevisionId: string; reason: string }): Promise<PublishOutcome> {
    await this.#write(worker, async () => undefined);
    return this.options.publisher.rollback({ ...input, actor: worker.principal });
  }

  /** One of the three exceptions. The article says so to every reader, without the detail. */
  async escalate(worker: WorkerContext, input: EscalationInput) {
    const { clock } = this.options;
    return this.#write(worker, async (tx) => {
      const found = await tx.query<{ audience: 'signed-in' | 'leaders' | 'staff'; node_id: string | null }>(
        'SELECT audience, node_id FROM idk.articles WHERE id = $1 FOR UPDATE', [input.articleId]);
      const article = found.rows[0];
      if (article === undefined) return fail(404, 'not_found');
      const id = randomUUID();
      const now = at(clock());
      await tx.query(`INSERT INTO idk.escalations (id, article_id, node_id, audience, reason, summary, why, evidence,
          proposal_revision_id, raised_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10::timestamptz)`,
      [id, input.articleId, article.node_id, article.audience, input.reason, input.summary, input.why,
        JSON.stringify(input.evidence), input.proposalRevisionId ?? null, now]);
      await tx.query(`UPDATE idk.articles SET watch_state = 'escalated', watch_reason = $2 WHERE id = $1`,
        [input.articleId, escalationWatchReason[input.reason]]);
      await audit(tx, worker, now, 'escalation.raise', 'escalation', id, { articleId: input.articleId, reason: input.reason });
      return { id, status: 'open' as const };
    });
  }

  // ------------------------------------------------------------------ signals

  /** Counts and anonymous notes, freshness due, question volume. Never who. */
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
      const due = await tx.query<{ articleId: string; revisionId: string; reviewDueAt: string | Date | null }>(
        `SELECT a.id AS "articleId", a.published_revision_id AS "revisionId", v.review_due_at AS "reviewDueAt"
         FROM idk.articles a
         LEFT JOIN LATERAL (SELECT review_due_at FROM idk.validation_receipts
           WHERE article_id = a.id AND revision_id = a.published_revision_id ORDER BY checked_at DESC LIMIT 1) v ON true
         WHERE a.state = 'active' AND a.published_revision_id IS NOT NULL
           AND (v.review_due_at IS NULL OR v.review_due_at <= $1::timestamptz)
         ORDER BY v.review_due_at NULLS FIRST, a.id LIMIT 500`, [at(now)]);
      const gaps = await tx.query<{ status: GapStatus; triage: GapTriage | null; n: number | string }>(
        `SELECT status, triage, count(*) AS n FROM idk.gap_cases
         WHERE created_at > $1::timestamptz GROUP BY status, triage ORDER BY status, triage`, [at(now - 30 * 86_400_000)]);
      return {
        helpfulness: helpfulness.rows.map((r) => ({ ...r, useful: Number(r.useful), notUseful: Number(r.notUseful) })),
        notes: notes.rows.map((r) => ({ ...r, answeredOn: iso(r.answeredOn) })),
        freshnessDue: due.rows.map((r) => ({ ...r, reviewDueAt: iso(r.reviewDueAt) })),
        questionsLast30Days: gaps.rows.map((r) => ({ status: r.status, triage: r.triage, count: Number(r.n) })),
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
      const seen = await tx.query('SELECT 1 FROM idk.activity_events WHERE event_id = $1', [input.eventId]);
      if (seen.rows.length > 0) return { accepted: false, reason: 'duplicate' };
      const found = await tx.query<{ state: string; published_revision_id: string | null }>(
        'SELECT state, published_revision_id FROM idk.articles WHERE id = $1', [input.articleId]);
      const article = found.rows[0];
      if (article?.state !== 'active') return fail(404, 'not_found');
      if (input.kind === 'published' &&
        (article.published_revision_id === null || input.revisionId !== article.published_revision_id)) {
        fail(409, 'not_published');
      }
      const mark = await tx.query<{ sequence: number | string; issued_at: string | Date }>(
        'SELECT sequence, issued_at FROM idk.activity_watermarks WHERE article_id = $1 FOR UPDATE', [input.articleId]);
      const last = mark.rows[0];
      if (last !== undefined && (input.sequence <= Number(last.sequence) || input.issuedAt < new Date(last.issued_at).getTime())) {
        return { accepted: false, reason: 'stale' };
      }
      await tx.query(`INSERT INTO idk.activity_events (event_id, kind, article_id, issued_at, expires_at)
        VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz)`,
      [input.eventId, input.kind, input.articleId, at(input.issuedAt), at(input.expiresAt)]);
      await tx.query(`INSERT INTO idk.activity_watermarks (article_id, sequence, issued_at, expires_at, kind)
        VALUES ($1, $2, $3::timestamptz, $4::timestamptz, $5)
        ON CONFLICT (article_id) DO UPDATE SET sequence = excluded.sequence, issued_at = excluded.issued_at,
          expires_at = excluded.expires_at, kind = excluded.kind`,
      [input.articleId, input.sequence, at(input.issuedAt), at(input.expiresAt), input.kind]);
      return { accepted: true };
    });
  }

  // ------------------------------------------------------------------ health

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

/** An open question, locked. Taken back or closed answers 409: nothing more is written about it. */
async function lockCase(tx: Queryable, caseId: string): Promise<CaseRow> {
  const found = await tx.query<CaseRow>(
    'SELECT id, receipt_id, status, payload, cleared_at FROM idk.gap_cases WHERE id = $1 FOR UPDATE', [caseId]);
  const row = found.rows[0];
  if (row === undefined) return fail(404, 'not_found');
  if (row.cleared_at !== null || gapIsFinal(row.status)) return fail(409, 'case_closed');
  return row;
}

async function revisionOf(tx: Queryable, articleId: string, revisionId: string) {
  const found = await tx.query<Record<string, unknown>>(
    `SELECT id, version, title, summary, blocks, schema_version AS "schemaVersion", change, note,
       base_revision_id AS "baseRevisionId", rollback_of_revision_id AS "rollbackOfRevisionId",
       author_kind AS "authorKind", ai_authored AS "aiAuthored", created_at AS "createdAt"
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
