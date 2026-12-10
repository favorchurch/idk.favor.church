import type { Conversation, Message, Step } from '../../../contract/idk.js';
import type { ActorScope, Queryable } from '../../../ports/idk/database.js';
import type { PersonContext } from '../../../ports/idk/request-context.js';
import { ATTACHMENT_COLUMNS, attachmentView, finishRemoval, type AttachmentRow } from '../attachments/index.js';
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
}

export const MESSAGE_COLUMNS = `id, conversation_id, role, body, sent_at, status, turn_id, client_key, detail,
  assistant_provenance, updated_at`;

export const WITHHELD_TEXT = 'This answer came from an article you can no longer read, so it is not shown.';
export const NEW_TITLE = 'New conversation';

export const scopeOf = (person: PersonContext): ActorScope =>
  ({ role: 'app', actorId: person.principal.id, audiences: person.audiences });

const iso = (value: Date | string) => (value instanceof Date ? value : new Date(value)).toISOString();

export interface ConversationRow {
  readonly id: string;
  readonly title: string;
  readonly started_at: Date;
  readonly updated_at: Date;
}

export async function ownedConversation(tx: Queryable, ownerId: string, id: string): Promise<ConversationRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const rows = await tx.query<ConversationRow>(
    `SELECT id, title, started_at, updated_at FROM idk.conversations WHERE owner_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [ownerId, id]);
  return rows.rows[0] ?? null;
}

/**
 * Whether a saved knowledge answer may be shown (or sent to the model again) to this person now.
 * Every exact revision it was written from must still be readable. No gate, or no dependencies:
 * withheld.
 */
export async function savedAnswerReadable(
  tx: Queryable, deps: AskDependencies, person: PersonContext, message: MessageRow,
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
    })) === true;
  } catch {
    return false;
  }
}

export async function projectMessage(
  tx: Queryable, deps: AskDependencies, person: PersonContext, row: MessageRow, files: ReadonlyMap<string, AttachmentRow>, now: number,
): Promise<Message> {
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
    ...(row.status === 'failed' ? { failed: true } : {}),
    ...(row.status === 'stopped' ? { stopped: true } : {}),
    ...(row.status === 'streaming' ? { streaming: true } : {}),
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
  const row = await currentDraft(tx, ownerId, conversationId);
  if (row === null) return null;
  const templates = await deps.templates.list();
  return projectArtifact({
    row,
    template: templates.find((template) => template.id === row.template_id) ?? null,
    attachments: await draftAttachments(tx, row),
    actingAs: await grantName(tx, ownerId),
    attempt: await latestAttempt(tx, row.id),
    now,
  });
}

export async function readConversation(
  tx: Queryable, deps: AskDependencies, person: PersonContext, conversation: ConversationRow, now: number,
): Promise<Conversation & { artifact: ArtifactView | null }> {
  const owner = person.principal.id;
  const messages = await tx.query<MessageRow>(
    `SELECT ${MESSAGE_COLUMNS} FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 ORDER BY sent_at, id`,
    [owner, conversation.id]);
  const files = await tx.query<AttachmentRow>(
    `SELECT ${ATTACHMENT_COLUMNS} FROM idk.attachments WHERE owner_id = $1 AND conversation_id = $2`, [owner, conversation.id]);
  const byId = new Map(files.rows.map((file) => [file.id, file]));
  const projected: Message[] = [];
  for (const row of messages.rows) projected.push(await projectMessage(tx, deps, person, row, byId, now));
  return {
    id: conversation.id,
    owner,
    startedAt: iso(conversation.started_at),
    updatedAt: iso(conversation.updated_at),
    title: conversation.title,
    messages: projected,
    artifact: await artifactFor(tx, deps, owner, conversation.id, now),
    busy: messages.rows.some((row) => row.status === 'streaming'),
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
  const at = new Date(now).toISOString();
  const result = await deps.db.transaction(scope, async (tx) => {
    const conversation = await ownedConversation(tx, owner, id);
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
    const files = await tx.query<AttachmentRow>(
      `UPDATE idk.attachments SET delete_requested_at = coalesce(delete_requested_at, $3)
       WHERE owner_id = $1 AND conversation_id = $2 AND cleanup_verified_at IS NULL RETURNING ${ATTACHMENT_COLUMNS}`,
      [owner, id, at]);
    const kept = await tx.query<{ receipts: string; files: string }>(
      `SELECT (SELECT count(*) FROM idk.gap_receipts WHERE owner_id = $1 AND conversation_id = $2) AS receipts,
              (SELECT count(*) FROM idk.attachments WHERE owner_id = $1 AND conversation_id = $2) AS files`, [owner, id]);
    const receipts = Number(kept.rows[0]?.receipts ?? 0);
    if (receipts === 0 && Number(kept.rows[0]?.files ?? 0) === 0) {
      await tx.query(`DELETE FROM idk.conversations WHERE owner_id = $1 AND id = $2`, [owner, id]);
    } else {
      await tx.query(`UPDATE idk.conversations SET deleted_at = $3, title = '', updated_at = $3 WHERE owner_id = $1 AND id = $2`,
        [owner, id, at]);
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
