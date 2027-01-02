import { parseView } from '../../../domain/idk/access-v2.js';
import { createHash, randomUUID } from 'node:crypto';
import {
  canonicalJson, gapIsFinal, gapIsWithdrawable, sharedDescription, type GapResolution, type GapStatus,
} from '../../../domain/idk/steward.js';
import type { Database, Queryable } from '../../../ports/idk/database.js';
import type { PersonContext } from '../../../ports/idk/request-context.js';
import { MESSAGE_COLUMNS, savedAnswerReadable, selectMessages } from '../ask/conversations.js';
import type { SavedAnswerGate } from '../ask/knowledge.js';
import type { JobQueue } from '../jobs/queue.js';
import { at as sealedAt, unlessWithheld, type Sealer } from '../sealing.js';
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
 *
 * What the person sent, their own copy of the question and the names of the files are sealed
 * (migration 0013). The service opens the payload for Bananabot and the operator; the database and
 * its administrators hold ciphertext only.
 */

export interface GapChoice {
  readonly shared: 'summary' | 'conversation';
  /** The person-editable summary. Required, and the only text sent, when `shared` is 'summary'. */
  readonly summary?: string | undefined;
  /** Files the person ticked. Nothing else is included. */
  readonly attachmentIds: readonly string[];
  /**
   * A device-protected conversation only, with `conversation`: the messages, as the person's browser
   * opened them. The service cannot read that conversation, so what is sent is what the person's
   * browser shows them, and sending it takes it out of device protection, by their choice.
   */
  readonly messages?: readonly { readonly from: 'you' | 'idk'; readonly text: string }[] | undefined;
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
  closedKept: 'B3 closed this and keeps what you shared on its side.',
} as const;

export interface GapIntakeOptions {
  readonly db: Database;
  readonly queue: JobQueue;
  readonly clock: () => number;
  readonly config: Pick<StewardConfig, 'gapSendsPerDay' | 'gapMaxPayloadBytes'>;
  readonly sealer: Sealer;
  /**
   * Whether a saved knowledge answer may still be read by its person. A knowledge answer that fails
   * it, or any knowledge answer when this is absent, is left out of what is sent.
   */
  readonly savedAnswers?: SavedAnswerGate;
}

const at = (ms: number) => new Date(ms).toISOString();
/** The conversation is part of what is confirmed, so the same words sent from two conversations are two questions. */
const digestOf = (conversationId: string, payload: GapPayload) =>
  createHash('sha256').update(canonicalJson({ conversationId, payload }), 'utf8').digest('hex');
const shorten = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

interface StoredReceipt extends Omit<ReceiptRow, 'question' | 'shared_files'> {
  question_enc: Uint8Array | null;
  shared_files_enc: Uint8Array | null;
}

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
  /** Whether the question behind it still holds what was shared. */
  case_kept?: boolean | null;
}

const RECEIPT_SELECT = `SELECT r.id, r.owner_id, r.conversation_id, r.sent_at, r.shared, r.shared_description, r.question_enc,
    r.status, r.resolution, r.expected_by, r.outcome, a.slug, r.work_item_reference, r.work_item_title, r.told_founder, r.shared_messages,
    r.shared_files_enc, r.updated_at,
    (SELECT c.cleared_at IS NULL FROM idk.gap_cases c WHERE c.receipt_id = r.id LIMIT 1) AS case_kept
  FROM idk.gap_receipts r LEFT JOIN idk.articles a ON a.id = r.article_id AND a.state IN ('active','outdated')
    AND idk.can_view(a.campuses, a.audiences) AND idk.revision_visible(a.id, a.published_revision_id)`;

/** Shown in place of a question whose sealed words will not open (a retired key, damage). */
export const WITHHELD_QUESTION = 'idk can no longer show the words of this question.';

/**
 * The receipt opened. When its sealed parts will not open, the receipt is still the person's: it
 * comes back without the words, so they can still see it and take it back.
 */
async function openReceipt(sealer: Sealer, row: StoredReceipt): Promise<ReceiptRow> {
  const { question_enc: question, shared_files_enc: files, ...rest } = row;
  const opened = await unlessWithheld(async () => ({
    ...rest,
    question: await sealer.openText(question, sealedAt.receipt('question', row.owner_id, row.id)),
    shared_files: await sealer.openJson<string[]>(files, sealedAt.receipt('shared_files', row.owner_id, row.id)),
  }));
  return opened ?? { ...rest, question: WITHHELD_QUESTION, shared_files: [] };
}

async function selectReceipts(tx: Queryable, sealer: Sealer, sql: string, params: readonly unknown[]): Promise<ReceiptRow[]> {
  const rows = await tx.query<StoredReceipt>(sql, params);
  const opened: ReceiptRow[] = [];
  for (const row of rows.rows) opened.push(await openReceipt(sealer, row));
  return opened;
}

function retention(row: ReceiptRow): GapReceiptView['retention'] {
  if (row.status === 'withdrawn') return { kept: false, note: RETENTION_NOTE.withdrawn };
  if (gapIsFinal(row.status, row.resolution)) {
    return row.case_kept === true ? { kept: true, note: RETENTION_NOTE.closedKept } : { kept: false, note: RETENTION_NOTE.closed };
  }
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
    const built = await this.options.db.transaction(personScope(person), (tx) => this.#build(tx, person, conversationId, choice));
    return { digest: built.digest, payload: built.payload, sharedDescription: built.sharedDescription, expiredFiles: built.expiredFiles };
  }

  /**
   * Sends it, only if what is rebuilt now has the digest the person confirmed. Sending the same
   * thing twice gives back the first receipt.
   */
  async send(person: PersonContext, conversationId: string, choice: GapChoice & { readonly digest: string }):
    Promise<{ receipt: GapReceiptView; created: boolean }> {
    this.#mayAsk(person);
    const { db, clock, config, sealer } = this.options;
    return db.transaction(personScope(person), async (tx) => {
      const owner = person.principal.id;
      // One send at a time per person: a double click gets the first receipt back rather than a
      // unique-key error, and parallel sends cannot pass the daily limit together.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('idk.gap-send:' || $1, 0))`, [owner]);
      const existing = await tx.query<StoredReceipt>(`${RECEIPT_SELECT} WHERE r.owner_id = $1 AND r.digest = $2`, [owner, choice.digest]);
      const stored = existing.rows[0];
      const before = stored === undefined ? undefined : await openReceipt(sealer, stored);
      // Sent before, but its sealed copy will not open: it is not shown, and not sent twice.
      if (before === null) fail(409, 'already_sent');
      if (before !== undefined) {
        if (gapIsFinal(before.status, before.resolution)) fail(409, 'already_sent', ['Change the summary to send it again.']);
        return { receipt: view(before), created: false };
      }
      const now = clock();
      const recent = await tx.query<{ n: number | string }>(
        `SELECT count(*) AS n FROM idk.gap_receipts WHERE owner_id = $1 AND sent_at > $2::timestamptz`,
        [owner, at(now - 24 * 3_600_000)]);
      if (Number(recent.rows[0]?.n ?? 0) >= config.gapSendsPerDay) fail(429, 'too_many');

      const built = await this.#build(tx, person, conversationId, choice, true);
      if (built.digest !== choice.digest) fail(409, 'preview_changed', ['What would be sent has changed. Look at it again.']);
      const { payload } = built;
      const receiptId = randomUUID();
      const caseId = randomUUID();
      const messageId = randomUUID();
      const question = payload.shared === 'summary'
        ? payload.summary
        : shorten([...payload.messages].reverse().find((m) => m.from === 'you')?.text ?? '', SUMMARY_MAX);

      if (built.device) {
        // A device-protected conversation holds nothing the service can open: idk's fixed notice, by name only.
        await tx.query(
          `INSERT INTO idk.messages (owner_id, conversation_id, id, role, sent_at, status, marker, marker_ref, updated_at)
           VALUES ($1, $2, $3, 'assistant', $4::timestamptz, 'complete', 'gap-sent', $5, $4::timestamptz)`,
          [owner, conversationId, messageId, at(now), receiptId]);
      } else {
        await tx.query(
          `INSERT INTO idk.messages (owner_id, conversation_id, id, role, body_enc, sent_at, status, detail_enc, key_id, updated_at)
           VALUES ($1, $2, $3, 'assistant', $4, $5::timestamptz, 'complete', $6, $7, $5::timestamptz)`,
          [owner, conversationId, messageId, await sealer.text(SENT_TEXT, sealedAt.messageBody(owner, conversationId, messageId)),
            at(now), await sealer.json({ gap: receiptId }, sealedAt.messageDetail(owner, conversationId, messageId)), sealer.keyId]);
      }
      await tx.query(
        `INSERT INTO idk.gap_receipts (id, owner_id, conversation_id, message_id, sent_at, shared, shared_description,
           question_enc, digest, updated_at, shared_messages, shared_files_enc, key_id)
         VALUES ($1, $2, $3, $4, $5::timestamptz, $6, $7, $8, $9, $5::timestamptz, $10, $11, $12)`,
        [receiptId, owner, conversationId, messageId, at(now), payload.shared, built.sharedDescription,
          await sealer.text(question, sealedAt.receipt('question', owner, receiptId)), built.digest, payload.messages.length,
          await sealer.json(payload.files.map((f) => f.name), sealedAt.receipt('shared_files', owner, receiptId)), sealer.keyId]);
      await tx.query(
        `INSERT INTO idk.gap_cases (id, receipt_id, payload_enc, key_id, attachment_ids, created_at, updated_at, view_scope)
         VALUES ($1, $2, $3, $4, $5::uuid[], $6::timestamptz, $6::timestamptz, $7::jsonb)`,
        [caseId, receiptId, await sealer.json(payload, sealedAt.casePayload(owner, caseId)), sealer.keyId,
          payload.files.map((f) => f.id), at(now), JSON.stringify(parseView(person.knowledge))]);
      await tx.query(`UPDATE idk.conversations SET updated_at = $3::timestamptz WHERE owner_id = $1 AND id = $2`,
        [owner, conversationId, at(now)]);
      await tx.query(
        `INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id, detail)
         VALUES ($1::timestamptz, 'person', $2, 'gap.send', 'gap_receipt', $3, $4::jsonb)`,
        [at(now), owner, receiptId, JSON.stringify({ shared: payload.shared, files: payload.files.length })]);
      const saved = await selectReceipts(tx, sealer, `${RECEIPT_SELECT} WHERE r.id = $1`, [receiptId]);
      const row = saved[0];
      if (row === undefined) throw new Error('The receipt was not stored.');
      return { receipt: view(row), created: true };
    });
  }

  /** The person's own receipts, newest first. Nobody else can list them. */
  async list(person: PersonContext): Promise<GapReceiptView[]> {
    return this.options.db.transaction(personScope(person), async (tx) => {
      const rows = await selectReceipts(tx, this.options.sealer, `${RECEIPT_SELECT} WHERE r.owner_id = $1 ORDER BY r.sent_at DESC, r.id`,
        [person.principal.id]);
      return rows.map(view);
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
      // Lock Bananabot's case before the receipt, the order its control plane uses, so a withdraw
      // at the same moment as an update waits instead of deadlocking.
      const target = await tx.query<{ case_id: string | null }>(
        `SELECT c.id AS case_id FROM idk.gap_receipts r LEFT JOIN idk.gap_cases c ON c.receipt_id = r.id
         WHERE r.owner_id = $1 AND r.id = $2`, [owner, receiptId]);
      const caseId = target.rows[0]?.case_id ?? null;
      if (caseId !== null) await tx.query('SELECT 1 FROM idk.gap_cases WHERE id = $1 FOR UPDATE', [caseId]);
      const found = await tx.query<{ status: GapStatus; resolution: GapResolution | null; case_id: string | null }>(
        `SELECT r.status, r.resolution, c.id AS case_id FROM idk.gap_receipts r LEFT JOIN idk.gap_cases c ON c.receipt_id = r.id
         WHERE r.owner_id = $1 AND r.id = $2 FOR UPDATE OF r`, [owner, receiptId]);
      const row = found.rows[0];
      if (row === undefined) fail(404, 'not_found');
      else if (row.status !== 'withdrawn') {
        if (!gapIsWithdrawable(row.status, row.resolution)) fail(409, 'not_open');
        const now = at(clock());
        if (row.case_id !== null) {
          await tx.query(`UPDATE idk.gap_cases SET payload = NULL, payload_enc = NULL, attachment_ids = '{}', cleared_at = $2::timestamptz,
            status = 'withdrawn', updated_at = $2::timestamptz WHERE id = $1`, [row.case_id, now]);
          await queue.cancelForCase(tx, row.case_id);
        }
        await tx.query(`UPDATE idk.gap_receipts SET status = 'withdrawn', expected_by = NULL, updated_at = $2::timestamptz WHERE id = $1`,
          [receiptId, now]);
        await tx.query(
          `INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id)
           VALUES ($1::timestamptz, 'person', $2, 'gap.withdraw', 'gap_receipt', $3)`, [now, owner, receiptId]);
      }
      const saved = await selectReceipts(tx, this.options.sealer, `${RECEIPT_SELECT} WHERE r.id = $1`, [receiptId]);
      const result = saved[0];
      if (result === undefined) return fail(404, 'not_found');
      return view(result);
    });
  }

  #mayAsk(person: PersonContext): void {
    if (!person.capabilities.has('ask')) fail(403, 'forbidden');
  }

  async #build(tx: Queryable, person: PersonContext, conversationId: string, choice: GapChoice, forSend = false):
  Promise<GapPreview & { device: boolean }> {
    const owner = person.principal.id;
    const now = this.options.clock();
    // A deleted conversation kept only as an anchor for receipts or files takes no new question.
    const conversation = await tx.query<{ protection: string }>(
      // A send updates the conversation's row afterwards, so it locks it for writing from the start;
      // a share lock held by two writers at once ends with one of them aborted.
      `SELECT protection FROM idk.conversations WHERE owner_id = $1 AND id = $2 AND deleted_at IS NULL
       ${forSend ? 'FOR NO KEY UPDATE' : 'FOR SHARE'}`, [owner, conversationId]);
    if (conversation.rows.length === 0) fail(404, 'not_found');
    const device = conversation.rows[0]?.protection === 'device';
    // Only a device-protected conversation's own browser supplies its messages; a standard one never does.
    if (choice.messages !== undefined && (!device || choice.shared !== 'conversation')) fail(400, 'invalid_request');

    type FileRow = { id: string; name: string; size_bytes: number | string; kind: 'image' | 'file'; state: string; expires_at: string | Date };
    // A file the person removed is gone from here at once, even before its removal is confirmed.
    const storedFiles = await tx.query<Omit<FileRow, 'name'> & { name_enc: Uint8Array | null }>(
      `SELECT id, name_enc, size_bytes, kind, state, expires_at FROM idk.attachments
       WHERE owner_id = $1 AND conversation_id = $2 AND delete_requested_at IS NULL AND cleanup_verified_at IS NULL
       ORDER BY created_at, id`, [owner, conversationId]);
    // A file whose name will not open is withheld: it cannot be chosen, listed or sent.
    const files = { rows: [] as FileRow[] };
    for (const { name_enc: sealed, ...row } of storedFiles.rows) {
      const name = await unlessWithheld(() => this.options.sealer.openText(sealed, sealedAt.attachmentName(owner, row.id)));
      if (name !== null) files.rows.push({ ...row, name });
    }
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
    } else if (device) {
      if (choice.messages === undefined) fail(400, 'messages_required');
      messages = (choice.messages ?? []).filter((m) => m.text.trim() !== '').map((m) => ({ from: m.from, text: m.text }));
      if (!messages.some((m) => m.from === 'you')) fail(400, 'nothing_to_send');
      const chars = messages.reduce((sum, m) => sum + m.text.length, 0);
      if (messages.length > CONVERSATION_MAX_MESSAGES || chars > CONVERSATION_MAX_CHARS) {
        fail(413, 'conversation_too_long', ['Send a summary instead.']);
      }
    } else {
      // Bodies and details are sealed: opened here, and the same rules applied as before. A message
      // that will not open is left out, never sent unverified.
      const rows = await selectMessages(tx, this.options.sealer, owner,
        `SELECT ${MESSAGE_COLUMNS} FROM idk.messages
         WHERE owner_id = $1 AND conversation_id = $2 AND status IN ('complete', 'stopped')
         ORDER BY sent_at, id`, [owner, conversationId]);
      // An answer written from articles the person can no longer read is left out, as it is
      // withheld on screen: nothing derived from it goes to Bananabot.
      const gate = this.options;
      const kept: typeof rows = [];
      for (const row of rows) {
        if (row.body === '' || row.detail.gap !== undefined || row.detail.followUp !== undefined) continue;
        if (row.role !== 'person' && !(await savedAnswerReadable(tx, gate, person, row))) continue;
        kept.push(row);
      }
      messages = kept.map((row) => ({ from: row.role === 'person' ? 'you' as const : 'idk' as const, text: row.body }));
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
      digest: digestOf(conversationId, payload),
      payload,
      sharedDescription: sharedDescription(choice.shared, messages.length, chosen.length),
      expiredFiles: files.rows.filter((row) => !live(row)).map((row) => row.name),
      device,
    };
  }
}
