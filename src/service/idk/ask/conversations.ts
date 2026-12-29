import type { Conversation, Message, Protection, Step } from '../../../contract/idk.js';
import type { ActorScope, Queryable } from '../../../ports/idk/database.js';
import type { PersonContext } from '../../../ports/idk/request-context.js';
import { ATTACHMENT_COLUMNS, attachmentView, finishRemoval, openAttachments, type AttachmentRow, type StoredAttachment } from '../attachments/index.js';
import { at, unlessWithheld, type Sealer } from '../sealing.js';
import type { AskDependencies } from './dependencies.js';
import { currentDraft, draftAttachments, latestAttempt, projectArtifact, type ArtifactView } from './drafts.js';

/** What a message keeps besides its text. Never a prompt, a key or another person's data. */
export interface MessageDetail {
  attachmentIds?: string[];
  steps?: Step[];
  sources?: string[];
  scope?: 'other_team' | 'unrelated';
  uncertain?: boolean;
  card?: boolean;
  /** The template this reply opened a draft from. A retry writes the opening again (road to gold, §3b). */
  opened?: string;
  openingText?: string;
  failure?: { code: string; message: string; retryable: boolean };
  gap?: string;
  followUp?: string;
}

export interface MessageRow {
  readonly id: string;
  readonly conversation_id: string;
  readonly role: 'person' | 'assistant';
  readonly body: string;
  readonly sent_at: Date;
  readonly status: 'streaming' | 'complete' | 'stopped' | 'failed';
  readonly turn_id: string | null;
  readonly client_key: string | null;
  readonly detail: MessageDetail;
  readonly assistant_provenance: 'unclassified' | 'independent' | 'knowledge';
  readonly updated_at: Date;
  /**
   * In a device-protected conversation (migration 0018): the service holds no text or detail it can
   * open. `body` is empty (or idk's fixed notice for a marker) and `client_sealed` is the
   * browser's ciphertext, passed through untouched.
   */
  readonly device?: boolean;
  readonly client_sealed?: Uint8Array | null;
}

/** A message as stored: its text and detail are sealed (migration 0013), or the browser's (0018). */
export type StoredMessage = Omit<MessageRow, 'body' | 'detail' | 'device' | 'client_sealed'> & {
  readonly body_enc: Uint8Array | null;
  readonly detail_enc: Uint8Array | null;
  readonly device: boolean;
  readonly client_sealed: Uint8Array | null;
  readonly marker: DeviceMarker | null;
  readonly marker_ref: string | null;
};

export const MESSAGE_COLUMNS = `id, conversation_id, role, body_enc, sent_at, status, turn_id, client_key, detail_enc,
  assistant_provenance, updated_at, device, client_sealed, marker, marker_ref`;

/**
 * idk's own two notices in a device-protected conversation. The service writes only which one and
 * the question's receipt id; the words are these, fixed, never the person's.
 */
export type DeviceMarker = 'gap-sent' | 'follow-up';
export const DEVICE_MARKER_TEXT: Record<DeviceMarker, string> = {
  'gap-sent': 'Sent to B3.',
  'follow-up': 'B3 came back about the question you sent. Your list of questions sent to B3 shows where it stands.',
};

/** The message opened, or null when it cannot be: it is then left out, never shown in part. */
export async function openMessage(sealer: Sealer, ownerId: string, row: StoredMessage): Promise<MessageRow | null> {
  const { body_enc: body, detail_enc: detail, marker, marker_ref: ref, ...rest } = row;
  if (row.device) {
    // Nothing here is opened: the service has no key for it. A marker is idk's own fixed words.
    const markerDetail: MessageDetail = marker === 'gap-sent' && ref !== null ? { gap: ref }
      : marker === 'follow-up' && ref !== null ? { followUp: ref } : {};
    return { ...rest, body: marker === null ? '' : DEVICE_MARKER_TEXT[marker], detail: markerDetail };
  }
  return unlessWithheld(async () => ({
    ...rest,
    body: await sealer.openText(body, at.messageBody(ownerId, row.conversation_id, row.id)),
    detail: await sealer.openJson<MessageDetail>(detail, at.messageDetail(ownerId, row.conversation_id, row.id)),
  }));
}

/** Read messages with `SELECT ${MESSAGE_COLUMNS}`, opened; any that cannot be opened are withheld. */
export async function selectMessages(
  tx: Queryable, sealer: Sealer, ownerId: string, sql: string, params: readonly unknown[],
): Promise<MessageRow[]> {
  const rows = await tx.query<StoredMessage>(sql, params);
  const opened: MessageRow[] = [];
  for (const row of rows.rows) {
    const message = await openMessage(sealer, ownerId, row);
    if (message !== null) opened.push(message);
  }
  return opened;
}

/** A message's text and detail, sealed for its row. */
export async function sealMessage(
  sealer: Sealer, ownerId: string, conversationId: string, id: string, content: { body: string; detail: MessageDetail },
): Promise<{ body: Buffer; detail: Buffer }> {
  return {
    body: await sealer.text(content.body, at.messageBody(ownerId, conversationId, id)),
    detail: await sealer.json(content.detail, at.messageDetail(ownerId, conversationId, id)),
  };
}

export const WITHHELD_TEXT = 'This answer came from an article you can no longer read, so it is not shown.';
export const NEW_TITLE = 'New conversation';

export const scopeOf = (person: PersonContext): ActorScope => ({
  role: 'app', actorId: person.principal.id, audiences: person.audiences,
  ...(person.knowledge === undefined ? {} : { knowledge: person.knowledge }),
});

const iso = (value: Date | string) => (value instanceof Date ? value : new Date(value)).toISOString();

export interface ConversationRow {
  readonly id: string;
  /** Empty for a device-protected conversation: the service cannot open its title. */
  readonly title: string;
  readonly started_at: Date;
  readonly updated_at: Date;
  /** The request's state only, for the list's one-word label. Present in lists. */
  readonly request_state?: string | null;
  readonly protection: Protection;
  readonly device_key_id: string | null;
  /** The browser's sealed title, passed through. Device protection only. */
  readonly title_client: Uint8Array | null;
}

interface StoredConversation {
  readonly id: string;
  readonly title_enc: Uint8Array | null;
  readonly started_at: Date;
  readonly updated_at: Date;
  readonly request_state?: string | null;
  readonly protection: Protection;
  readonly device_key_id: string | null;
  readonly title_client: Uint8Array | null;
}

const CONVERSATION_COLUMNS = 'id, title_enc, started_at, updated_at, protection, device_key_id, title_client';

async function openConversation(sealer: Sealer, ownerId: string, row: StoredConversation): Promise<ConversationRow | null> {
  const base = {
    id: row.id,
    started_at: row.started_at,
    updated_at: row.updated_at,
    ...(row.request_state === undefined ? {} : { request_state: row.request_state }),
    protection: row.protection,
    device_key_id: row.device_key_id,
    title_client: row.title_client,
  };
  // A device-protected title is the browser's ciphertext: nothing to open here.
  if (row.protection === 'device') return { ...base, title: '' };
  return unlessWithheld(async () => ({ ...base, title: await sealer.openText(row.title_enc, at.conversationTitle(ownerId, row.id)) }));
}

/** The person's own live conversation. One whose title cannot be opened is withheld: not found. */
/**
 * The owner's live conversation, opened, or null. A write that adds to the conversation passes
 * `share`, and deleting it passes `update`, so a delete and a write in flight at the same moment
 * run one after the other: the write either lands before the delete looks, or finds the
 * conversation gone.
 *
 * A write that will also update the conversation's own row (its title or `updated_at`) passes
 * `write`. Two transactions that each hold a share lock and then update the row wait on each other
 * until Postgres aborts one; `write` makes the second wait at the start instead.
 */
export async function ownedConversation(tx: Queryable, sealer: Sealer, ownerId: string, id: string,
  lock?: 'share' | 'write' | 'update'): Promise<ConversationRow | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const locking = lock === undefined ? '' : { share: ' FOR SHARE', write: ' FOR NO KEY UPDATE', update: ' FOR UPDATE' }[lock];
  const rows = await tx.query<StoredConversation>(
    `SELECT ${CONVERSATION_COLUMNS} FROM idk.conversations WHERE owner_id = $1 AND id = $2 AND deleted_at IS NULL${locking}`,
    [ownerId, id]);
  const row = rows.rows[0];
  return row === undefined ? null : openConversation(sealer, ownerId, row);
}

/** How many of the owner's most recent conversations a title search opens. ~120 a year each. */
export const TITLE_SEARCH_SCAN = 2000;
const LIST_LIMIT = 200;

/**
 * The owner's conversations, newest first. Titles are sealed, so a search opens the owner's own
 * titles in the application and matches there: titles only, and only ever the caller's own rows.
 * A device-protected title cannot be opened here, so a search leaves those out: the browser
 * searches them itself, after it opens them.
 */
export async function listConversations(tx: Queryable, sealer: Sealer, ownerId: string, query: string): Promise<ConversationRow[]> {
  const q = query.trim().toLowerCase();
  const rows = await tx.query<StoredConversation>(
    `SELECT c.id, c.title_enc, c.started_at, c.updated_at, c.protection, c.device_key_id, c.title_client,
       -- The request's state only, for the list's one-word label; the same draft currentDraft() reads.
       (SELECT d.state FROM idk.request_drafts d WHERE d.owner_id = c.owner_id AND d.conversation_id = c.id
         ORDER BY (d.state = 'submitted'), d.updated_at DESC LIMIT 1) AS request_state
     FROM idk.conversations c
     WHERE c.owner_id = $1 AND c.deleted_at IS NULL ORDER BY c.updated_at DESC, c.id LIMIT $2`,
    [ownerId, q === '' ? LIST_LIMIT : TITLE_SEARCH_SCAN]);
  const out: ConversationRow[] = [];
  for (const row of rows.rows) {
    const opened = await openConversation(sealer, ownerId, row);
    if (opened === null) continue;
    if (q !== '' && (opened.protection === 'device' || !opened.title.toLowerCase().includes(q))) continue;
    out.push(opened);
    if (out.length === LIST_LIMIT) break;
  }
  return out;
}

/** Start a conversation with its title sealed. */
export async function insertConversation(
  tx: Queryable, sealer: Sealer, ownerId: string, id: string, title: string, createdAt: string,
): Promise<void> {
  await tx.query(
    `INSERT INTO idk.conversations (owner_id, id, title_enc, key_id, started_at, updated_at) VALUES ($1, $2, $3, $4, $5, $5)`,
    [ownerId, id, await sealer.text(title, at.conversationTitle(ownerId, id)), sealer.keyId, createdAt]);
}

/**
 * Start a device-protected conversation: no title the service could open, only what the browser
 * sealed (or nothing yet). Fixed to this device key for good.
 */
export async function insertDeviceConversation(
  tx: Queryable, ownerId: string, id: string, deviceKeyId: string, sealedTitle: Uint8Array | null, createdAt: string,
): Promise<void> {
  await tx.query(
    `INSERT INTO idk.conversations (owner_id, id, protection, device_key_id, title_client, started_at, updated_at)
     VALUES ($1, $2, 'device', $3, $4, $5, $5)`,
    [ownerId, id, deviceKeyId, sealedTitle, createdAt]);
}

const b64 = (bytes: Uint8Array | null | undefined): string | null =>
  bytes === null || bytes === undefined ? null : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');

/** What the contract carries about a conversation's protection. Nothing for a standard one. */
export function protectionView(row: Pick<ConversationRow, 'protection' | 'device_key_id' | 'title_client'>) {
  return row.protection === 'device'
    ? { protection: 'device' as const, ...(row.device_key_id === null ? {} : { deviceKeyId: row.device_key_id }), sealedTitle: b64(row.title_client) }
    : {};
}

/**
 * Whether a saved knowledge answer may be shown (or sent to the model again) to this person now.
 * Every exact revision it was written from must still be readable. No gate, or no dependencies:
 * withheld.
 */
export async function savedAnswerReadable(
  tx: Queryable, deps: Pick<AskDependencies, 'savedAnswers'>, person: PersonContext, message: MessageRow,
): Promise<boolean> {
  if (message.assistant_provenance !== 'knowledge') return true;
  if (deps.savedAnswers === undefined) return false;
  const rows = await tx.query<{ article_id: string; revision_id: string }>(
    `SELECT article_id, revision_id FROM idk.saved_reply_dependencies
     WHERE owner_id = $1 AND conversation_id = $2 AND message_id = $3`,
    [person.principal.id, message.conversation_id, message.id]);
  if (rows.rows.length === 0) return false;
  try {
    return (await deps.savedAnswers.readable({
      person,
      dependencies: rows.rows.map((row) => ({ articleId: row.article_id, revisionId: row.revision_id })),
      tx,
    })) === true;
  } catch {
    return false;
  }
}

/** A reply still `streaming` this long after its last write was left by a request that died. */
export const STALE_STREAM_MS = 5 * 60 * 1000;

/**
 * The status a reply is shown with. One left streaming by a request that died reads as failed,
 * interrupted, so the person is offered to try again rather than shown it writing forever. The row
 * is marked failed for good when a turn or a retry next runs in the conversation.
 */
function shownStatus(row: MessageRow, now: number): { status: MessageRow['status']; interrupted: boolean } {
  const interrupted = row.status === 'streaming' && now - new Date(row.updated_at).getTime() > STALE_STREAM_MS;
  return { status: interrupted ? 'failed' : row.status, interrupted };
}

export async function projectMessage(
  tx: Queryable, deps: AskDependencies, person: PersonContext, row: MessageRow, files: ReadonlyMap<string, AttachmentRow>, now: number,
): Promise<Message> {
  if (row.device === true) return projectDeviceMessage(tx, deps, person, row, now);
  if (row.role === 'person') {
    const attachments = (row.detail.attachmentIds ?? []).flatMap((id) => {
      const file = files.get(id);
      return file === undefined ? [] : [attachmentView(file, now)];
    });
    return { id: row.id, from: 'you', text: row.body, ...(attachments.length > 0 ? { attachments: [...attachments] } : {}) };
  }
  if (!(await savedAnswerReadable(tx, deps, person, row))) {
    // Withheld: no words, no sources, nothing derived from what can no longer be read.
    return { id: row.id, from: 'idk', text: WITHHELD_TEXT };
  }
  const detail = row.detail;
  const { status, interrupted } = shownStatus(row, now);
  const failureCode = interrupted ? 'interrupted' : detail.failure?.code;
  return {
    id: row.id,
    from: 'idk',
    text: row.body,
    ...(detail.steps !== undefined && detail.steps.length > 0 ? { steps: detail.steps } : {}),
    ...(detail.sources !== undefined && detail.sources.length > 0 ? { sources: detail.sources } : {}),
    ...(detail.scope === undefined ? {} : { scope: detail.scope }),
    ...(detail.uncertain === true ? { uncertain: true } : {}),
    ...(detail.card === true ? { card: true } : {}),
    ...(detail.opened === undefined ? {} : { opened: detail.opened }),
    ...(detail.gap === undefined ? {} : { gap: detail.gap }),
    ...(detail.followUp === undefined ? {} : { followUp: detail.followUp }),
    ...(status === 'failed' ? { failed: true, ...(failureCode === undefined ? {} : { failureCode }) } : {}),
    ...(status === 'stopped' ? { stopped: true } : {}),
    ...(status === 'streaming' ? { streaming: true } : {}),
  };
}

/**
 * A message in a device-protected conversation: the browser's ciphertext, passed through, and the
 * status the service keeps. A saved answer that may no longer be shown comes with no ciphertext at
 * all, so the browser has nothing to open.
 */
async function projectDeviceMessage(tx: Queryable, deps: AskDependencies, person: PersonContext, row: MessageRow, now: number): Promise<Message> {
  const from = row.role === 'person' ? 'you' as const : 'idk' as const;
  if (row.detail.gap !== undefined) return { id: row.id, from, text: row.body, gap: row.detail.gap };
  if (row.detail.followUp !== undefined) return { id: row.id, from, text: row.body, followUp: row.detail.followUp };
  if (row.role === 'assistant' && !(await savedAnswerReadable(tx, deps, person, row))) {
    return { id: row.id, from, text: WITHHELD_TEXT, withheld: true };
  }
  return {
    id: row.id,
    from,
    text: '',
    sealed: b64(row.client_sealed),
    ...(shownStatus(row, now).status === 'failed' ? { failed: true } : {}),
    ...(row.status === 'stopped' ? { stopped: true } : {}),
    ...(shownStatus(row, now).status === 'streaming' ? { streaming: true } : {}),
  };
}

export async function grantName(tx: Queryable, ownerId: string): Promise<string | null> {
  const rows = await tx.query<{ display_name: string }>(
    `SELECT display_name FROM idk.delegated_grants WHERE owner_id = $1 AND provider = 'basecamp' AND revoked_at IS NULL`, [ownerId]);
  return rows.rows[0]?.display_name ?? null;
}

export async function artifactFor(
  tx: Queryable, deps: AskDependencies, ownerId: string, conversationId: string, now: number,
): Promise<ArtifactView | null> {
  const row = await currentDraft(tx, deps.sealer, ownerId, conversationId);
  if (row === null) return null;
  const templates = await deps.templates.list();
  return projectArtifact({
    row,
    template: templates.find((template) => template.id === row.template_id) ?? null,
    attachments: await draftAttachments(tx, deps.sealer, row),
    actingAs: await grantName(tx, ownerId),
    attempt: await latestAttempt(tx, row.id),
    now,
  });
}

export async function readConversation(
  tx: Queryable, deps: AskDependencies, person: PersonContext, conversation: ConversationRow, now: number,
): Promise<Conversation & { artifact: ArtifactView | null }> {
  const owner = person.principal.id;
  const messages = await selectMessages(tx, deps.sealer, owner,
    `SELECT ${MESSAGE_COLUMNS} FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 ORDER BY sent_at, id`,
    [owner, conversation.id]);
  const files = await tx.query<StoredAttachment>(
    `SELECT ${ATTACHMENT_COLUMNS} FROM idk.attachments WHERE owner_id = $1 AND conversation_id = $2`, [owner, conversation.id]);
  const byId = new Map((await openAttachments(deps.sealer, files.rows)).map((file) => [file.id, file]));
  const projected: Message[] = [];
  for (const row of messages) projected.push(await projectMessage(tx, deps, person, row, byId, now));
  return {
    id: conversation.id,
    owner,
    startedAt: iso(conversation.started_at),
    updatedAt: iso(conversation.updated_at),
    title: conversation.title,
    ...protectionView(conversation),
    messages: projected,
    artifact: await artifactFor(tx, deps, owner, conversation.id, now),
    // A reply still streaming keeps the conversation busy even if its text cannot be opened.
    busy: (await tx.query(
      `SELECT 1 FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 AND status = 'streaming' LIMIT 1`,
      [owner, conversation.id])).rows.length > 0,
  };
}

/** What a deletion says about questions already sent. They belong to B3's record and the person's receipt. */
export const SENT_QUESTIONS_NOTE = 'Questions you already sent to B3 are not taken back by deleting this conversation. You can withdraw them from your list of sent questions.';

export type DeleteOutcome =
  | { readonly kind: 'deleted'; readonly sentQuestions: number; readonly filesPending: number }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'filing_unresolved' };

/**
 * Delete a conversation: its messages, drafts and files go now. The row is kept, emptied and
 * hidden, only while purged-file inventory or a sent question still points at it. A filing whose
 * outcome is not yet known blocks deletion, so the record needed to reconcile it is not lost.
 */
export async function deleteConversation(deps: AskDependencies, person: PersonContext, id: string, now: number): Promise<DeleteOutcome> {
  const scope = scopeOf(person);
  const owner = person.principal.id;
  const deletedAt = new Date(now).toISOString();
  const result = await deps.db.transaction(scope, async (tx) => {
    const conversation = await ownedConversation(tx, deps.sealer, owner, id, 'update');
    if (conversation === null) return { kind: 'not_found' as const };
    const unresolved = await tx.query(
      `SELECT 1 FROM idk.filing_attempts f JOIN idk.request_drafts d ON d.id = f.draft_id
       WHERE d.owner_id = $1 AND d.conversation_id = $2 AND f.state IN ('pending', 'uncertain')`, [owner, id]);
    if (unresolved.rows.length > 0) return { kind: 'filing_unresolved' as const };
    await tx.query(`DELETE FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2`, [owner, id]);
    await tx.query(
      `DELETE FROM idk.filing_attempts WHERE draft_id IN (SELECT id FROM idk.request_drafts WHERE owner_id = $1 AND conversation_id = $2)`,
      [owner, id]);
    await tx.query(`DELETE FROM idk.request_drafts WHERE owner_id = $1 AND conversation_id = $2`, [owner, id]);
    const files = await tx.query<{ id: string; object_key: string }>(
      `UPDATE idk.attachments SET delete_requested_at = coalesce(delete_requested_at, $3)
       WHERE owner_id = $1 AND conversation_id = $2 AND cleanup_verified_at IS NULL RETURNING id, object_key`,
      [owner, id, deletedAt]);
    // Every file's name goes now, also of files already purged at 30 days: only the bare rows stay.
    await tx.query(`UPDATE idk.attachments SET name_enc = NULL WHERE owner_id = $1 AND conversation_id = $2 AND name_enc IS NOT NULL`,
      [owner, id]);
    const kept = await tx.query<{ receipts: string; files: string }>(
      `SELECT (SELECT count(*) FROM idk.gap_receipts WHERE owner_id = $1 AND conversation_id = $2) AS receipts,
              (SELECT count(*) FROM idk.attachments WHERE owner_id = $1 AND conversation_id = $2) AS files`, [owner, id]);
    const receipts = Number(kept.rows[0]?.receipts ?? 0);
    if (receipts === 0 && Number(kept.rows[0]?.files ?? 0) === 0) {
      await tx.query(`DELETE FROM idk.conversations WHERE owner_id = $1 AND id = $2`, [owner, id]);
    } else {
      // Kept only as an anchor for what still points at it: the sealed title goes too.
      await tx.query(`UPDATE idk.conversations SET deleted_at = $3, title_enc = NULL, title_client = NULL, updated_at = $3
        WHERE owner_id = $1 AND id = $2`,
        [owner, id, deletedAt]);
    }
    return { kind: 'deleted' as const, receipts, files: files.rows };
  });
  if (result.kind !== 'deleted') return result;
  let filesPending = 0;
  for (const file of result.files) {
    if (!(await finishRemoval(deps.db, deps.objects, scope, file, now))) filesPending += 1;
  }
  return { kind: 'deleted', sentQuestions: result.receipts, filesPending };
}
