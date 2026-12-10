import { createHash, randomUUID } from 'node:crypto';
import {
  canonicalJson, gapIsFinal, gapIsWithdrawable, sharedDescription, type GapResolution, type GapStatus,
} from '../../../domain/idk/steward.js';
import type { Database, Queryable } from '../../../ports/idk/database.js';
import type { PersonContext } from '../../../ports/idk/request-context.js';
import type { JobQueue } from '../jobs/queue.js';
import type { StewardConfig } from '../steward/config.js';
import { fail, iso, personScope } from '../steward/http.js';

/**
 * Sending a question to Bananabot, the person's side (docs/design/knowledge-gaps.md). Built on
 * the server from the person's own conversation, every time: the preview stores nothing, and the
 * send rebuilds the payload and refuses unless it is byte for byte what the person saw (same
 * digest). Nothing in the conversation is read into Bananabot's record except what was chosen.
 *
 * Founder decision #58: a submission is an independent knowledge task. It is kept until the
 * asker withdraws it (or B3 closes it as not covered, which deletes it at once). Deleting the
 * conversation it came from is a separate act and does not withdraw it; every receipt says so.
 * Bananabot finds new questions by listing them through its control plane; nothing is queued.
 */

export interface GapChoice {
  readonly shared: 'summary' | 'conversation';
  /** The person-editable summary. Required, and the only text sent, when `shared` is 'summary'. */
  readonly summary?: string | undefined;
  /** Files the person ticked. Nothing else is included. */
  readonly attachmentIds: readonly string[];
}

/** Exactly what Bananabot receives. Nothing else about the conversation reaches it. */
export interface GapPayload {
  readonly version: 1;
  readonly from: string;
  readonly shared: 'summary' | 'conversation';
  readonly summary: string;
  readonly messages: readonly { readonly from: 'you' | 'idk'; readonly text: string }[];
  readonly files: readonly { readonly id: string; readonly name: string; readonly size: number; readonly kind: 'image' | 'file' }[];
}

export interface GapPreview {
  readonly digest: string;
  readonly payload: GapPayload;
  readonly sharedDescription: string;
  /** Files in the conversation that have expired: listed, never sendable. */
  readonly expiredFiles: readonly string[];
}

/** The asker's receipt, in the contract's `Gap` shape plus the one-sentence description. */
export interface GapReceiptView {
  readonly id: string;
  readonly owner: string;
  readonly conversationId: string;
  readonly sentAt: string;
  readonly question: string;
  readonly shared: 'summary' | 'conversation';
  readonly summary: string;
  readonly messages: number;
  readonly files: readonly string[];
  readonly sharedDescription: string;
  readonly status: GapStatus;
  /** Bananabot's triage is kept on its own record, which the asker's role cannot read. */
  readonly triage: null;
  readonly outcome?: string;
  readonly article?: string;
  readonly workItem?: { readonly reference: string; readonly title: string; readonly openedAt: string };
  readonly toldFounder?: boolean;
  /** What came of it, once B3 says: resolved, insufficient-evidence or closed. */
  readonly resolution?: GapResolution;
  /** When B3 expects to come back to it, if B3 chose to say. */
  readonly expectedBy?: string;
  /** Whether B3 still keeps what was shared, and what that means for the asker. */
  readonly retention: { readonly kept: boolean; readonly note: string };
  readonly updatedAt: string;
}

export const SUMMARY_MAX = 2000;
export const CONVERSATION_MAX_MESSAGES = 200;
export const CONVERSATION_MAX_CHARS = 60_000;
export const FILES_MAX = 10;
export const SENT_TEXT = 'Sent to B3.';

export const RETENTION_NOTE = {
  kept: 'B3 keeps what you shared until you take it back. Deleting the conversation does not take it back; only taking it back here does. Files you shared are kept only as long as the file itself.',
  withdrawn: 'You took this back. What you shared has been deleted from B3’s side.',
  closed: 'B3 closed this and deleted what you shared from its side.',
} as const;

export interface GapIntakeOptions {
  readonly db: Database;
  readonly queue: JobQueue;
  readonly clock: () => number;
  readonly config: Pick<StewardConfig, 'gapSendsPerDay' | 'gapMaxPayloadBytes'>;
}

const at = (ms: number) => new Date(ms).toISOString();
const digestOf = (payload: GapPayload) => createHash('sha256').update(canonicalJson(payload), 'utf8').digest('hex');
const shorten = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

interface ReceiptRow {
  id: string;
  owner_id: string;
  conversation_id: string;
  sent_at: string | Date;
  shared: 'summary' | 'conversation';
  shared_description: string;
  question: string;
  status: GapStatus;
  resolution: GapResolution | null;
  expected_by: string | Date | null;
  outcome: string | null;
  slug: string | null;
  work_item_reference: string | null;
  work_item_title: string | null;
  told_founder: boolean;
  shared_messages: number;
  shared_files: string[];
  updated_at: string | Date;
}

const RECEIPT_SELECT = `SELECT r.id, r.owner_id, r.conversation_id, r.sent_at, r.shared, r.shared_description, r.question,
    r.status, r.resolution, r.expected_by, r.outcome, a.slug, r.work_item_reference, r.work_item_title, r.told_founder, r.shared_messages,
    r.shared_files, r.updated_at
  FROM idk.gap_receipts r LEFT JOIN idk.articles a ON a.id = r.article_id AND a.published_revision_id IS NOT NULL`;

function retention(row: ReceiptRow): GapReceiptView['retention'] {
  if (row.status === 'withdrawn') return { kept: false, note: RETENTION_NOTE.withdrawn };
  if (gapIsFinal(row.status, row.resolution)) return { kept: false, note: RETENTION_NOTE.closed };
  return { kept: true, note: RETENTION_NOTE.kept };
}

function view(row: ReceiptRow): GapReceiptView {
  const updatedAt = iso(row.updated_at) ?? '';
  return {
    id: row.id,
    owner: row.owner_id,
    conversationId: row.conversation_id,
    sentAt: iso(row.sent_at) ?? '',
    question: row.question,
    shared: row.shared,
    summary: row.shared === 'summary' ? row.question : '',
    messages: row.shared_messages,
    files: row.shared_files,
    sharedDescription: row.shared_description,
    status: row.status,
    triage: null,
    ...(row.outcome !== null ? { outcome: row.outcome } : {}),
    ...(row.slug !== null ? { article: row.slug } : {}),
    ...(row.work_item_reference !== null
      ? { workItem: { reference: row.work_item_reference, title: row.work_item_title ?? '', openedAt: updatedAt } }
      : {}),
    ...(row.told_founder ? { toldFounder: true } : {}),
    ...(row.resolution !== null ? { resolution: row.resolution } : {}),
    ...(row.expected_by !== null ? { expectedBy: iso(row.expected_by) ?? '' } : {}),
    retention: retention(row),
    updatedAt,
  };
}

export class GapIntake {
  constructor(private readonly options: GapIntakeOptions) {}

  /** What would be sent, with its digest. Stores nothing. */
  async preview(person: PersonContext, conversationId: string, choice: GapChoice): Promise<GapPreview> {
    this.#mayAsk(person);
    return this.options.db.transaction(personScope(person), (tx) => this.#build(tx, person, conversationId, choice));
  }

  /**
   * Sends it, only if what is rebuilt now has the digest the person confirmed. Sending the same
   * thing twice gives back the first receipt.
   */
  async send(person: PersonContext, conversationId: string, choice: GapChoice & { readonly digest: string }):
    Promise<{ receipt: GapReceiptView; created: boolean }> {
    this.#mayAsk(person);
    const { db, clock, config } = this.options;
    return db.transaction(personScope(person), async (tx) => {
      const owner = person.principal.id;
      const existing = await tx.query<ReceiptRow>(`${RECEIPT_SELECT} WHERE r.owner_id = $1 AND r.digest = $2`, [owner, choice.digest]);
      const before = existing.rows[0];
      if (before !== undefined) {
        if (gapIsFinal(before.status, before.resolution)) fail(409, 'already_sent', ['Change the summary to send it again.']);
        return { receipt: view(before), created: false };
      }
      const now = clock();
      const recent = await tx.query<{ n: number | string }>(
        `SELECT count(*) AS n FROM idk.gap_receipts WHERE owner_id = $1 AND sent_at > $2::timestamptz`,
        [owner, at(now - 24 * 3_600_000)]);
      if (Number(recent.rows[0]?.n ?? 0) >= config.gapSendsPerDay) fail(429, 'too_many');

      const built = await this.#build(tx, person, conversationId, choice);
      if (built.digest !== choice.digest) fail(409, 'preview_changed', ['What would be sent has changed. Look at it again.']);
      const { payload } = built;
      const receiptId = randomUUID();
      const caseId = randomUUID();
      const messageId = randomUUID();
      const question = payload.shared === 'summary'
        ? payload.summary
        : shorten([...payload.messages].reverse().find((m) => m.from === 'you')?.text ?? '', SUMMARY_MAX);

      await tx.query(
        `INSERT INTO idk.messages (owner_id, conversation_id, id, role, body, sent_at, status, detail, updated_at)
         VALUES ($1, $2, $3, 'assistant', $4, $5::timestamptz, 'complete', $6::jsonb, $5::timestamptz)`,
        [owner, conversationId, messageId, SENT_TEXT, at(now), JSON.stringify({ gap: receiptId })]);
      await tx.query(
        `INSERT INTO idk.gap_receipts (id, owner_id, conversation_id, message_id, sent_at, shared, shared_description,
           question, digest, updated_at, shared_messages, shared_files)
         VALUES ($1, $2, $3, $4, $5::timestamptz, $6, $7, $8, $9, $5::timestamptz, $10, $11::text[])`,
        [receiptId, owner, conversationId, messageId, at(now), payload.shared, built.sharedDescription, question,
          built.digest, payload.messages.length, payload.files.map((f) => f.name)]);
      await tx.query(
        `INSERT INTO idk.gap_cases (id, receipt_id, payload, attachment_ids, created_at, updated_at)
         VALUES ($1, $2, $3::jsonb, $4::uuid[], $5::timestamptz, $5::timestamptz)`,
        [caseId, receiptId, JSON.stringify(payload), payload.files.map((f) => f.id), at(now)]);
      await tx.query(`UPDATE idk.conversations SET updated_at = $3::timestamptz WHERE owner_id = $1 AND id = $2`,
        [owner, conversationId, at(now)]);
      await tx.query(
        `INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id, detail)
         VALUES ($1::timestamptz, 'person', $2, 'gap.send', 'gap_receipt', $3, $4::jsonb)`,
        [at(now), owner, receiptId, JSON.stringify({ shared: payload.shared, files: payload.files.length })]);
      const saved = await tx.query<ReceiptRow>(`${RECEIPT_SELECT} WHERE r.id = $1`, [receiptId]);
      const row = saved.rows[0];
      if (row === undefined) throw new Error('The receipt was not stored.');
      return { receipt: view(row), created: true };
    });
  }

  /** The person's own receipts, newest first. Nobody else can list them. */
  async list(person: PersonContext): Promise<GapReceiptView[]> {
    return this.options.db.transaction(personScope(person), async (tx) => {
      const rows = await tx.query<ReceiptRow>(`${RECEIPT_SELECT} WHERE r.owner_id = $1 ORDER BY r.sent_at DESC, r.id`,
        [person.principal.id]);
      return rows.rows.map(view);
    });
  }

  /**
   * Takes a question back. Bananabot's record is emptied and every job about it is cancelled, in
   * one transaction. The asker's receipt stays, as withdrawn.
   */
  async withdraw(person: PersonContext, receiptId: string): Promise<GapReceiptView> {
    const { db, queue, clock } = this.options;
    return db.transaction(personScope(person), async (tx) => {
      const owner = person.principal.id;
      const found = await tx.query<{ status: GapStatus; resolution: GapResolution | null; case_id: string | null }>(
        `SELECT r.status, r.resolution, c.id AS case_id FROM idk.gap_receipts r LEFT JOIN idk.gap_cases c ON c.receipt_id = r.id
         WHERE r.owner_id = $1 AND r.id = $2 FOR UPDATE OF r`, [owner, receiptId]);
      const row = found.rows[0];
      if (row === undefined) fail(404, 'not_found');
      else if (row.status !== 'withdrawn') {
        if (!gapIsWithdrawable(row.status, row.resolution)) fail(409, 'not_open');
        const now = at(clock());
        if (row.case_id !== null) {
          await tx.query(`UPDATE idk.gap_cases SET payload = NULL, attachment_ids = '{}', cleared_at = $2::timestamptz,
            status = 'withdrawn', updated_at = $2::timestamptz WHERE id = $1`, [row.case_id, now]);
          await queue.cancelForCase(tx, row.case_id);
        }
        await tx.query(`UPDATE idk.gap_receipts SET status = 'withdrawn', expected_by = NULL, updated_at = $2::timestamptz WHERE id = $1`,
          [receiptId, now]);
        await tx.query(
          `INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id)
           VALUES ($1::timestamptz, 'person', $2, 'gap.withdraw', 'gap_receipt', $3)`, [now, owner, receiptId]);
      }
      const saved = await tx.query<ReceiptRow>(`${RECEIPT_SELECT} WHERE r.id = $1`, [receiptId]);
      const result = saved.rows[0];
      if (result === undefined) return fail(404, 'not_found');
      return view(result);
    });
  }

  #mayAsk(person: PersonContext): void {
    if (!person.capabilities.has('ask')) fail(403, 'forbidden');
  }

  async #build(tx: Queryable, person: PersonContext, conversationId: string, choice: GapChoice): Promise<GapPreview> {
    const owner = person.principal.id;
    const now = this.options.clock();
    const conversation = await tx.query('SELECT id FROM idk.conversations WHERE owner_id = $1 AND id = $2',
      [owner, conversationId]);
    if (conversation.rows.length === 0) fail(404, 'not_found');

    const files = await tx.query<{ id: string; name: string; size_bytes: number | string; kind: 'image' | 'file';
      state: string; expires_at: string | Date }>(
      `SELECT id, name, size_bytes, kind, state, expires_at FROM idk.attachments
       WHERE owner_id = $1 AND conversation_id = $2 ORDER BY created_at, id`, [owner, conversationId]);
    const live = (row: { state: string; expires_at: string | Date }) =>
      row.state === 'ready' && new Date(row.expires_at).getTime() > now;
    const ticked = new Set(choice.attachmentIds.map((id) => id.toLowerCase()));
    if (ticked.size !== choice.attachmentIds.length || ticked.size > FILES_MAX) fail(400, 'invalid_files');
    const chosen = files.rows.filter((row) => ticked.has(row.id) && live(row));
    if (chosen.length !== ticked.size) fail(400, 'file_unavailable', ['A file you chose has expired or is not in this conversation.']);

    let summary = '';
    let messages: GapPayload['messages'] = [];
    if (choice.shared === 'summary') {
      summary = (choice.summary ?? '').trim();
      if (summary === '') fail(400, 'summary_required');
      if (summary.length > SUMMARY_MAX) fail(400, 'summary_too_long');
    } else {
      const rows = await tx.query<{ role: 'person' | 'assistant'; body: string }>(
        `SELECT role, body FROM idk.messages
         WHERE owner_id = $1 AND conversation_id = $2 AND status IN ('complete', 'stopped') AND body <> ''
           AND detail->>'gap' IS NULL AND detail->>'followUp' IS NULL
         ORDER BY sent_at, id`, [owner, conversationId]);
      messages = rows.rows.map((row) => ({ from: row.role === 'person' ? 'you' as const : 'idk' as const, text: row.body }));
      if (!messages.some((m) => m.from === 'you')) fail(400, 'nothing_to_send');
      const chars = messages.reduce((sum, m) => sum + m.text.length, 0);
      if (messages.length > CONVERSATION_MAX_MESSAGES || chars > CONVERSATION_MAX_CHARS) {
        fail(413, 'conversation_too_long', ['Send a summary instead.']);
      }
    }
    const payload: GapPayload = {
      version: 1,
      from: person.displayName,
      shared: choice.shared,
      summary,
      messages,
      files: chosen.map((row) => ({ id: row.id, name: row.name, size: Number(row.size_bytes), kind: row.kind })),
    };
    // Abuse protection, tunable per deployment: one question carries at most this much.
    if (Buffer.byteLength(canonicalJson(payload), 'utf8') > this.options.config.gapMaxPayloadBytes) {
      fail(413, 'payload_too_large', ['Send a shorter summary instead.']);
    }
    return {
      digest: digestOf(payload),
      payload,
      sharedDescription: sharedDescription(choice.shared, messages.length, chosen.length),
      expiredFiles: files.rows.filter((row) => !live(row)).map((row) => row.name),
    };
  }
}
