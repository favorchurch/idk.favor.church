import { z } from 'zod';
import type { Step } from '../../../contract/idk.js';
import { ModelAbortedError, ModelAccessError, ModelProviderError, ModelSpendLimitError, ModelUsageExhaustedError } from '../../../model-gateway/errors.js';
import { streamPieces } from '../../../model-gateway/mock-provider.js';
import type { ModelInputPart, ModelRequest } from '../../../model-gateway/types.js';
import type { Queryable } from '../../../ports/idk/database.js';
import type { PersonContext } from '../../../ports/idk/request-context.js';
import {
  DRAFT_MAX_OUTPUT_TOKENS,
  DRAFT_PURPOSE,
  draftSystem,
  SCOPE_PURPOSE,
} from '../../ask-rock/prompts.js';
import { ATTACHMENT_COLUMNS, attachmentUsable, readAttachmentBytes, selectAttachments, type AttachmentRow } from '../attachments/index.js';
import { at, unlessWithheld } from '../sealing.js';
import {
  artifactFor,
  MESSAGE_COLUMNS,
  NEW_TITLE,
  ownedConversation,
  savedAnswerReadable,
  scopeOf,
  sealMessage,
  selectMessages,
  type MessageDetail,
  type MessageRow,
  STALE_STREAM_MS,
} from './conversations.js';
import type { AskDependencies, IdkAskTemplate } from './dependencies.js';
import { DRAFT_COLUMNS, draftAttachments, mergeSuggestions, preparedState, sealDraft, selectDraft, type DraftRow } from './drafts.js';
import type { KnowledgeHit } from './knowledge.js';
import {
  ANSWER_MAX_OUTPUT_TOKENS,
  ANSWER_PURPOSE,
  ANSWER_SYSTEM,
  IDK_DECLINE_TEXT,
  IDK_HELLO_TEXT,
  IDK_SCOPE_KINDS,
  IDK_SCOPE_MAX_OUTPUT_TOKENS,
  IDK_SCOPE_STATE,
  IDK_SCOPE_SYSTEM,
  isShortFollowUp,
  UNKNOWN_TEXT,
} from './prompts.js';

/** A reply still `streaming` after this long was left by a request that died. It is marked failed. */
export { STALE_STREAM_MS } from './conversations.js';
/** Earlier messages sent to the model, newest last. Older ones are dropped, never summarised. */
const HISTORY_MESSAGES = 24;
/** Characters of one text file read for the model. */
const FILE_TEXT_LIMIT = 20_000;

/**
 * Device protection only: the conversation so far, as the person's browser opened it and chose to
 * send with this turn. The service cannot read a device-protected conversation, so this is the
 * model's only history. It is used in memory for this turn and never stored.
 */
const ContextSchema = z.array(z.object({ from: z.enum(['you', 'idk']), text: z.string().max(8000) }).strict()).max(HISTORY_MESSAGES);
export type TurnContext = z.infer<typeof ContextSchema>;

export const TurnBodySchema = z.object({
  clientKey: z.string().trim().min(8).max(120),
  text: z.string().trim().min(1).max(8000),
  // The same file named twice is the same file once. Ids are compared as the database does, ignoring case.
  // The composer sends at most five (MAX_FILES in web/src/services/attachments.ts).
  attachmentIds: z.array(z.uuid()).max(5).default([]).transform((ids) => [...new Set(ids.map((value) => value.toLowerCase()))]),
  context: ContextSchema.optional(),
}).strict();
export type TurnBody = z.infer<typeof TurnBodySchema>;

/** Trying a device-protected reply again: the service has neither the question nor the history. */
export const RetryBodySchema = z.object({
  text: z.string().trim().min(1).max(8000),
  context: ContextSchema,
}).strict();
export type RetryBody = z.infer<typeof RetryBodySchema>;

/** The browser's history as the model reads it: the same words standard history uses. */
function historyFrom(context: TurnContext): ModelInputPart[] {
  return context.filter((entry) => entry.text.trim() !== '').slice(-HISTORY_MESSAGES).map((entry) => ({
    role: 'untrusted-record',
    text: `${entry.from === 'you' ? 'Earlier, the staff member said' : 'Earlier, idk replied'}: ${entry.text}`,
  }));
}

export const ScopeAnswerSchema = z.object({ kind: z.enum(IDK_SCOPE_KINDS) });

/**
 * The draft step's answer. Forgiving where the meaning is clear: an empty template id is none, a
 * null `fields` or `unknowns` is empty, and a number or yes/no in a field is read as its text.
 * A field the model left null is simply not filled.
 */
export const DraftAnswerSchema = z.preprocess((raw) => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw;
  const answer: Record<string, unknown> = { ...raw };
  if (answer['templateId'] === '') answer['templateId'] = null;
  if (answer['unknowns'] === null) answer['unknowns'] = [];
  let fields = answer['fields'];
  // The schema-held shape: a list of key and value, read back into a record. The first value wins.
  if (Array.isArray(fields)) {
    const record: Record<string, unknown> = {};
    for (const pair of fields) {
      if (typeof pair === 'object' && pair !== null && typeof (pair as { key?: unknown }).key === 'string') {
        const { key, value } = pair as { key: string; value?: unknown };
        if (!(key in record)) record[key] = value;
      }
    }
    fields = record;
  }
  if (fields === null) answer['fields'] = {};
  else if (typeof fields === 'object') {
    answer['fields'] = Object.fromEntries(Object.entries(fields).flatMap(([key, value]): [string, string][] =>
      typeof value === 'string' ? [[key, value]] : typeof value === 'number' || typeof value === 'boolean' ? [[key, String(value)]] : []));
  }
  return answer;
}, z.object({
  reply: z.string().trim().min(1).max(4000),
  templateId: z.string().min(1).nullable(),
  fields: z.record(z.string(), z.string()).default({}),
  unknowns: z.array(z.object({ key: z.string().trim().min(1).max(80), question: z.string().trim().min(1).max(600) })).max(20).default([]),
}));

/**
 * Read a model's JSON answer. The object may come fenced or with words around it, so it is read
 * from the first `{` to the last `}`. When it cannot be read, `why` gets the reason as a code and
 * the paths that failed, never any of the text.
 */
export function parseModelJson<T>(text: string, schema: z.ZodType<T>, why?: (reason: string) => void): T | null {
  const trimmed = text.trim();
  if (trimmed === '') {
    why?.('empty');
    return null;
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start < 0 || end <= start) {
    why?.('no_object');
    return null;
  }
  let value: unknown;
  try {
    value = JSON.parse(trimmed.slice(start, end + 1));
  } catch {
    why?.('not_json');
    return null;
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    why?.(`schema ${parsed.error.issues.slice(0, 5).map((issue) => `${issue.path.join('.') || '(root)'}:${issue.code}`).join(', ')}`);
    return null;
  }
  return parsed.data;
}

/**
 * The schemas the API holds the scope and draft replies to (structured outputs). Live Sonnet 5.5
 * sometimes answered the draft step in plain sentences despite the prompt; a schema makes the reply
 * JSON. The API takes no length limits, needs `additionalProperties: false` on every object and
 * allows at most 24 optional parameters per request, so every property is required and a draft's
 * fields come as a list of key and value (the docs' answer for keys not known in advance).
 */
const SCOPE_RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['kind'],
  properties: { kind: { type: 'string', enum: [...IDK_SCOPE_KINDS] } },
} as const;

const pairOf = (second: string) => ({
  type: 'object', additionalProperties: false, required: ['key', second],
  properties: { key: { type: 'string' }, [second]: { type: 'string' } },
});

export const DRAFT_RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reply', 'templateId', 'fields', 'unknowns'],
  properties: {
    reply: { type: 'string' },
    templateId: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    fields: { type: 'array', items: pairOf('value') },
    unknowns: { type: 'array', items: pairOf('question') },
  },
};

/** A log line for an answer idk could not read: the step, why, how it stopped and its size. */
const unreadable = (step: string, result: { stopReason: string; usage: { outputTokens: number } }) => (reason: string) =>
  `Ask ${step} answer unreadable: ${reason}; stop ${result.stopReason}; ${result.usage.outputTokens} output tokens.`;

/** The reply was stopped: by its person, from any instance. What arrived is kept. */
class Stopped extends Error {}

class TurnFailure extends Error {
  constructor(readonly code: string, override readonly message: string, readonly retryable: boolean) {
    super(message);
  }
}

export type Emit = (event: 'message' | 'delta' | 'step' | 'artifact' | 'offer' | 'sources' | 'done' | 'error', data: unknown) => void;

/** One turn to run, as recorded before it starts. Everything it needs to replay is in the database. */
interface TurnPlan {
  readonly person: PersonContext;
  readonly conversationId: string;
  readonly personMessageId: string;
  readonly personSentAt: Date;
  readonly replyId: string;
  readonly text: string;
  readonly attachmentIds: readonly string[];
  /** This turn's hold on the open draft. A turn whose claim is no longer current writes nothing to it. */
  readonly claim: string;
  /** The open draft this turn claimed when it started, if there was one. A late turn never opens a new draft in its place. */
  readonly claimedDraftId: string | null;
  /** Set on a retry of a reply that had opened a draft: the opening is written again, nothing re-classified. */
  readonly replayOpening: { readonly templateId: string; readonly text: string } | null;
  /**
   * Device protection: the history the browser sent, for the model only. Nothing readable about
   * this turn is written: the reply streams to the browser, which seals it and sends it back.
   */
  readonly device: { readonly history: ModelInputPart[] } | null;
  /** This attempt's own state. A retry is a new attempt on the same reply id. */
  readonly attempt: Attempt;
}

/**
 * One attempt at a reply. `fence` is the reply row's `updated_at` as this attempt last wrote it.
 * Every write by the attempt requires the row to still carry it, and moves it on. A stop or a retry
 * moves it too, so an attempt that is still running somewhere after it was stopped and tried again
 * writes nothing over the attempt that replaced it.
 */
interface Attempt {
  fence: string;
  /** The reply's text as this attempt last wrote it. */
  body: string;
  /** Aborts this attempt's model call. Set when it starts running. */
  abort?: AbortController;
}

/** The next `updated_at` of a reply row: now, but always later than what the row holds. */
const NEXT_STAMP = (param: string) => `GREATEST(${param}::timestamptz, updated_at + interval '1 millisecond')`;
/**
 * An attempt may end its own reply: still streaming at its fence, or stopped since (a stop moves the
 * fence on). A retry sets the reply streaming again at a later fence, so the attempt it replaced no
 * longer matches. The fence is `$6`.
 */
const OWN_ENDING = `((status = 'streaming' AND updated_at = $6::timestamptz) OR (status = 'stopped' AND updated_at > $6::timestamptz))`;
/** The row's `updated_at` exactly, microseconds included, so it can be compared back. */
const RETURNING_FENCE = `RETURNING to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS fence`;

/** The fence a write returned. The reply row is locked in that transaction, so it is there. */
function fenceOf(rows: readonly { fence: string }[]): string {
  const fence = rows[0]?.fence;
  if (fence === undefined) throw new Error('The reply was not there to try again.');
  return fence;
}

export type StartOutcome =
  | { readonly kind: 'run'; readonly plan: TurnPlan }
  | { readonly kind: 'replay'; readonly messageId: string; readonly reply: MessageRow }
  | { readonly kind: 'error'; readonly status: number; readonly error: string; readonly detail?: string[] };

/**
 * Streams a turn's events. `run` is expected to end with `done` or `error` itself; if it throws
 * instead (a read for a replay that fails, say), the stream still ends with an `error` for the reply,
 * rather than stopping mid-way and leaving the rejection unhandled in the process.
 */
export function sseResponse(run: (emit: Emit) => Promise<void>, replyId: string): Response {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
    cancel() {
      // The person's browser went away. The turn carries on and is saved; it is read back later.
      closed = true;
    },
  });
  const emit: Emit = (event, data) => {
    if (closed) return;
    try {
      controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
    } catch {
      closed = true;
    }
  };
  void run(emit)
    .catch((error: unknown) => emit('error', { replyId, ...failureOf(error) }))
    .finally(() => {
      if (closed) return;
      closed = true;
      controller.close();
    });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/**
 * The turn engine. A turn writes to its own reply by id, never by position, so a message B3 adds to
 * the conversation meanwhile is left alone. Stop is a status on the reply that any instance can set;
 * the turn notices at its next write and keeps what had arrived. A turn holds a claim on the open
 * draft, and a late turn, or one whose draft is being filed or was filed, writes nothing to it.
 *
 * Every message is sealed (migration 0013). Ciphertext cannot be appended to, so a streaming reply
 * is held here as it grows and the whole reply is sealed again and rewritten at every flush.
 */
/**
 * One turn starts at a time in a conversation. The conversation is only share-locked, so that
 * other writers can go on, and share locks do not exclude each other: without this, two tabs could
 * both find nothing streaming and both start a model call.
 */
async function lockTurns(tx: Queryable, owner: string, conversationId: string): Promise<void> {
  await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('idk.turn:' || $1 || ':' || $2, 0))`, [owner, conversationId]);
}

export class TurnEngine {
  /** Turns running in this instance, so a stop that lands here aborts the model call at once. */
  readonly #running = new Map<string, AbortController>();

  constructor(private readonly deps: AskDependencies, private readonly now: () => number, private readonly newId: () => string) {}

  // ------------------------------------------------------------------ starting, stopping, retrying

  async start(person: PersonContext, conversationId: string, body: TurnBody): Promise<StartOutcome> {
    const owner = person.principal.id;
    const sentAt = new Date(this.now());
    const nowIso = sentAt.toISOString();
    return this.deps.db.transaction(scopeOf(person), async (tx) => {
      const conversation = await ownedConversation(tx, this.deps.sealer, owner, conversationId, 'write');
      if (conversation === null) return { kind: 'error' as const, status: 404, error: 'not_found' };
      await lockTurns(tx, owner, conversationId);
      const again = await tx.query<{ id: string }>(
        `SELECT id FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 AND client_key = $3`, [owner, conversationId, body.clientKey]);
      const sent = again.rows[0];
      if (sent !== undefined) {
        // The same message sent twice is one turn: answer with what that turn has, never run it again.
        const reply = await selectMessages(tx, this.deps.sealer, owner,
          `SELECT ${MESSAGE_COLUMNS} FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 AND turn_id = $3`,
          [owner, conversationId, sent.id]);
        const row = reply[0];
        if (row === undefined) return { kind: 'error' as const, status: 409, error: 'busy' };
        return { kind: 'replay' as const, messageId: sent.id, reply: row };
      }
      const device = conversation.protection === 'device';
      // A standard conversation's history is the service's own: it never takes one from the browser.
      // A device-protected one always does: without it the model would answer with no history at all.
      if (device !== (body.context !== undefined)) return { kind: 'error' as const, status: 400, error: 'invalid_request' };
      if (device && body.attachmentIds.length > 0) {
        return { kind: 'error' as const, status: 422, error: 'device_protected', detail: ['Files cannot be added to a conversation protected on your device.'] };
      }
      if (await this.#busy(tx, owner, conversationId, sentAt)) return { kind: 'error' as const, status: 409, error: 'busy' };
      if (device) {
        const personMessageId = this.newId();
        const replyId = this.newId();
        // No text, no detail: the browser seals the person's words and the reply once it has them.
        await tx.query(
          `INSERT INTO idk.messages (owner_id, conversation_id, id, role, sent_at, status, client_key, updated_at)
           VALUES ($1, $2, $3, 'person', $4, 'complete', $5, $4)`,
          [owner, conversationId, personMessageId, nowIso, body.clientKey]);
        const fence = await this.#openReply(tx, owner, conversationId, replyId, personMessageId, new Date(sentAt.getTime() + 1), {}, true);
        await tx.query(`UPDATE idk.conversations SET updated_at = $3 WHERE owner_id = $1 AND id = $2`, [owner, conversationId, nowIso]);
        const { claim, claimedDraftId } = await this.#claim(tx, owner, conversationId);
        return {
          kind: 'run' as const,
          plan: {
            person, conversationId, personMessageId, personSentAt: sentAt, replyId, text: body.text, attachmentIds: [],
            claim, claimedDraftId, replayOpening: null, device: { history: historyFrom(body.context ?? []) }, attempt: { fence, body: '' },
          },
        };
      }
      const files = await this.#files(tx, owner, conversationId, body.attachmentIds);
      if (files.length !== body.attachmentIds.length || files.some((file) => !attachmentUsable(file, this.now()) || file.message_id !== null)) {
        return { kind: 'error' as const, status: 422, error: 'attachment_unavailable', detail: ['A file is missing, still uploading, already sent, or past its 30 days.'] };
      }
      const personMessageId = this.newId();
      const replyId = this.newId();
      const sealed = await sealMessage(this.deps.sealer, owner, conversationId, personMessageId,
        { body: body.text, detail: { attachmentIds: body.attachmentIds } });
      await tx.query(
        `INSERT INTO idk.messages (owner_id, conversation_id, id, role, body_enc, sent_at, status, client_key, detail_enc, key_id, updated_at)
         VALUES ($1, $2, $3, 'person', $4, $5, 'complete', $6, $7, $8, $5)`,
        [owner, conversationId, personMessageId, sealed.body, nowIso, body.clientKey, sealed.detail, this.deps.sealer.keyId]);
      if (body.attachmentIds.length > 0) {
        await tx.query(`UPDATE idk.attachments SET message_id = $2 WHERE id = ANY($1::uuid[]) AND message_id IS NULL`,
          [body.attachmentIds, personMessageId]);
      }
      const fence = await this.#openReply(tx, owner, conversationId, replyId, personMessageId, new Date(sentAt.getTime() + 1), {});
      const title = conversation.title === '' || conversation.title === NEW_TITLE ? body.text.replace(/\s+/g, ' ').slice(0, 80) : conversation.title;
      await tx.query(`UPDATE idk.conversations SET title_enc = $3, updated_at = $4 WHERE owner_id = $1 AND id = $2`,
        [owner, conversationId, await this.deps.sealer.text(title, at.conversationTitle(owner, conversationId)), nowIso]);
      const { claim, claimedDraftId } = await this.#claim(tx, owner, conversationId);
      return {
        kind: 'run' as const,
        plan: {
          person, conversationId, personMessageId, personSentAt: sentAt, replyId, text: body.text,
          attachmentIds: body.attachmentIds, claim, claimedDraftId, replayOpening: null, device: null, attempt: { fence, body: '' },
        },
      };
    });
  }

  /**
   * Try an interrupted reply again, into the same reply id. A device-protected conversation needs
   * `body` (the question and the history, from the browser); a standard one never takes it.
   */
  async retry(person: PersonContext, conversationId: string, replyId: string, body?: RetryBody): Promise<StartOutcome> {
    const owner = person.principal.id;
    return this.deps.db.transaction(scopeOf(person), async (tx) => {
      // Write-locked like start: a start in flight updates this row, so a share lock held while
      // waiting for the turn lock would deadlock with it.
      const conversation = await ownedConversation(tx, this.deps.sealer, owner, conversationId, 'write');
      if (conversation === null || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(replyId)) return { kind: 'error' as const, status: 404, error: 'not_found' };
      await lockTurns(tx, owner, conversationId);
      const device = conversation.protection === 'device';
      if (device !== (body !== undefined)) return { kind: 'error' as const, status: 400, error: 'invalid_request' };
      const found = await selectMessages(tx, this.deps.sealer, owner,
        `SELECT ${MESSAGE_COLUMNS} FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 AND id = $3 AND role = 'assistant'
         FOR UPDATE`, [owner, conversationId, replyId]);
      const reply = found[0];
      if (reply?.turn_id == null) return { kind: 'error' as const, status: 404, error: 'not_found' };
      const stale = reply.status === 'streaming' && this.now() - new Date(reply.updated_at).getTime() > STALE_STREAM_MS;
      if (reply.status !== 'stopped' && reply.status !== 'failed' && !stale) {
        return { kind: 'error' as const, status: 409, error: 'not_interrupted' };
      }
      const asked = await selectMessages(tx, this.deps.sealer, owner,
        `SELECT ${MESSAGE_COLUMNS} FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 AND id = $3`,
        [owner, conversationId, reply.turn_id]);
      const question = asked[0];
      if (question === undefined) return { kind: 'error' as const, status: 404, error: 'not_found' };
      const later = await tx.query(
        `SELECT 1 FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 AND role = 'person' AND sent_at > $3`,
        [owner, conversationId, question.sent_at]);
      if (later.rows.length > 0) return { kind: 'error' as const, status: 409, error: 'not_latest' };
      if (await this.#busy(tx, owner, conversationId, new Date(this.now()), replyId)) return { kind: 'error' as const, status: 409, error: 'busy' };
      if (device && body !== undefined) {
        // The same reply id, emptied: the browser's old copy goes, and it seals the new one.
        await tx.query(`DELETE FROM idk.saved_reply_dependencies WHERE owner_id = $1 AND conversation_id = $2 AND message_id = $3`,
          [owner, conversationId, replyId]);
        const reset = await tx.query<{ fence: string }>(
          `UPDATE idk.messages SET client_sealed = NULL, status = 'streaming', assistant_provenance = 'unclassified', updated_at = ${NEXT_STAMP('$4')}
           WHERE owner_id = $1 AND conversation_id = $2 AND id = $3 ${RETURNING_FENCE}`,
          [owner, conversationId, replyId, new Date(this.now()).toISOString()]);
        const { claim, claimedDraftId } = await this.#claim(tx, owner, conversationId);
        return {
          kind: 'run' as const,
          plan: {
            person, conversationId, personMessageId: question.id, personSentAt: new Date(question.sent_at), replyId,
            text: body.text, attachmentIds: [], claim, claimedDraftId, replayOpening: null, device: { history: historyFrom(body.context) },
            attempt: { fence: fenceOf(reset.rows), body: '' },
          },
        };
      }
      const opened = reply.detail.opened !== undefined && reply.detail.openingText !== undefined
        ? { templateId: reply.detail.opened, text: reply.detail.openingText } : null;
      // The same reply id, emptied. What B3 or anyone else added to the conversation meanwhile stays.
      await tx.query(`DELETE FROM idk.saved_reply_dependencies WHERE owner_id = $1 AND conversation_id = $2 AND message_id = $3`,
        [owner, conversationId, replyId]);
      const emptied = await sealMessage(this.deps.sealer, owner, conversationId, replyId,
        { body: '', detail: opened === null ? {} : { opened: opened.templateId, openingText: opened.text } });
      const reset = await tx.query<{ fence: string }>(
        `UPDATE idk.messages SET body_enc = $4, status = 'streaming', assistant_provenance = 'unclassified', detail_enc = $5,
           updated_at = ${NEXT_STAMP('$6')}
         WHERE owner_id = $1 AND conversation_id = $2 AND id = $3 ${RETURNING_FENCE}`,
        [owner, conversationId, replyId, emptied.body, emptied.detail, new Date(this.now()).toISOString()]);
      const { claim, claimedDraftId } = await this.#claim(tx, owner, conversationId);
      return {
        kind: 'run' as const,
        plan: {
          person, conversationId, personMessageId: question.id, personSentAt: new Date(question.sent_at), replyId,
          text: question.body, attachmentIds: question.detail.attachmentIds ?? [], claim, claimedDraftId, replayOpening: opened,
          device: null, attempt: { fence: fenceOf(reset.rows), body: '' },
        },
      };
    });
  }

  /** Stop a streaming reply. Works from any instance: the status is the signal. */
  async stop(person: PersonContext, conversationId: string, replyId: string): Promise<'stopped' | 'not_found' | 'not_streaming'> {
    const owner = person.principal.id;
    const outcome = await this.deps.db.transaction(scopeOf(person), async (tx) => {
      if ((await ownedConversation(tx, this.deps.sealer, owner, conversationId)) === null || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(replyId)) return 'not_found' as const;
      const stopped = await tx.query(
        `UPDATE idk.messages SET status = 'stopped', updated_at = ${NEXT_STAMP('$4')}
         WHERE owner_id = $1 AND conversation_id = $2 AND id = $3 AND role = 'assistant' AND status = 'streaming'`,
        [owner, conversationId, replyId, new Date(this.now()).toISOString()]);
      if (stopped.rowCount > 0) return 'stopped' as const;
      const exists = await tx.query(`SELECT 1 FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 AND id = $3 AND role = 'assistant'`,
        [owner, conversationId, replyId]);
      return exists.rows.length > 0 ? 'not_streaming' as const : 'not_found' as const;
    });
    if (outcome === 'stopped') this.#running.get(replyId)?.abort();
    return outcome;
  }

  async #busy(tx: Queryable, owner: string, conversationId: string, now: Date, except?: string): Promise<boolean> {
    // A reply left streaming by a request that died is marked failed, so the person can try again.
    // Its detail is sealed, so the failure is merged in here and the whole detail sealed again.
    const stale = await tx.query<{ id: string; detail_enc: Uint8Array | null; device: boolean }>(
      `SELECT id, detail_enc, device FROM idk.messages
       WHERE owner_id = $1 AND conversation_id = $2 AND status = 'streaming' AND updated_at < $3 FOR UPDATE`,
      [owner, conversationId, new Date(now.getTime() - STALE_STREAM_MS).toISOString()]);
    for (const row of stale.rows) {
      if (row.device) {
        // Nothing of a device-protected reply is kept here: only its status changes.
        await tx.query(`UPDATE idk.messages SET status = 'failed' WHERE owner_id = $1 AND conversation_id = $2 AND id = $3`,
          [owner, conversationId, row.id]);
        continue;
      }
      const binding = at.messageDetail(owner, conversationId, row.id);
      const before = await unlessWithheld(() => this.deps.sealer.openJson<MessageDetail>(row.detail_enc, binding));
      const failure = { code: 'interrupted', message: 'The reply stopped before it finished.', retryable: true };
      await tx.query(`UPDATE idk.messages SET status = 'failed', detail_enc = $4 WHERE owner_id = $1 AND conversation_id = $2 AND id = $3`,
        [owner, conversationId, row.id, await this.deps.sealer.json({ ...(before ?? {}), failure }, binding)]);
    }
    const streaming = await tx.query(
      `SELECT 1 FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 AND status = 'streaming' AND id IS DISTINCT FROM $3::uuid`,
      [owner, conversationId, except ?? null]);
    return streaming.rows.length > 0;
  }

  /** Writes the reply row, streaming, and returns its `updated_at`: the first attempt's fence. */
  async #openReply(
    tx: Queryable, owner: string, conversationId: string, replyId: string, turnId: string, sentAt: Date, detail: MessageDetail, device = false,
  ): Promise<string> {
    if (device) {
      await tx.query(
        `INSERT INTO idk.messages (owner_id, conversation_id, id, role, sent_at, status, turn_id, updated_at)
         VALUES ($1, $2, $3, 'assistant', $4, 'streaming', $5, $4)`,
        [owner, conversationId, replyId, sentAt.toISOString(), turnId]);
      return sentAt.toISOString();
    }
    const sealed = await sealMessage(this.deps.sealer, owner, conversationId, replyId, { body: '', detail });
    await tx.query(
      `INSERT INTO idk.messages (owner_id, conversation_id, id, role, body_enc, sent_at, status, turn_id, detail_enc, key_id, updated_at)
       VALUES ($1, $2, $3, 'assistant', $4, $5, 'streaming', $6, $7, $8, $5)`,
      [owner, conversationId, replyId, sealed.body, sentAt.toISOString(), turnId, sealed.detail, this.deps.sealer.keyId]);
    return sentAt.toISOString();
  }

  /** Take the claim on the open draft for this turn. Any earlier turn's claim is now stale. */
  async #claim(tx: Queryable, owner: string, conversationId: string): Promise<{ claim: string; claimedDraftId: string | null }> {
    const claim = this.newId();
    const claimed = await tx.query<{ id: string }>(
      `UPDATE idk.request_drafts SET turn_claim = $3
       WHERE owner_id = $1 AND conversation_id = $2 AND state <> 'submitted' RETURNING id`, [owner, conversationId, claim]);
    return { claim, claimedDraftId: claimed.rows[0]?.id ?? null };
  }

  async #files(tx: Queryable, owner: string, conversationId: string, ids: readonly string[]): Promise<AttachmentRow[]> {
    if (ids.length === 0) return [];
    return selectAttachments(tx, this.deps.sealer,
      `SELECT ${ATTACHMENT_COLUMNS} FROM idk.attachments WHERE owner_id = $1 AND conversation_id = $2 AND id = ANY($3::uuid[])`,
      [owner, conversationId, ids]);
  }

  // ------------------------------------------------------------------ running

  /** Runs a planned turn to its end, writing as it goes. Never throws. */
  async run(plan: TurnPlan, emit: Emit): Promise<void> {
    const abort = new AbortController();
    this.#running.set(plan.replyId, abort);
    plan.attempt.abort = abort;
    const steps: Step[] = [];
    const detail: MessageDetail = plan.replayOpening === null ? {} : { opened: plan.replayOpening.templateId, openingText: plan.replayOpening.text };
    const step = (id: string, label: string, status: Step['status']) => {
      const index = steps.findIndex((entry) => entry.id === id);
      const next = { id, label, status };
      if (index === -1) steps.push(next);
      else steps[index] = next;
      emit('step', { replyId: plan.replyId, ...next });
    };
    try {
      emit('message', { messageId: plan.personMessageId, replyId: plan.replyId });
      await this.#execute(plan, emit, step, detail, abort.signal);
      await this.#finish(plan, 'complete', { ...detail, steps });
      emit('done', { replyId: plan.replyId, status: 'complete', ...(detail.uncertain === true ? { uncertain: true } : {}) });
    } catch (error) {
      if (error instanceof Stopped || error instanceof ModelAbortedError) {
        await this.#finish(plan, 'stopped', { ...detail, steps }).catch(() => undefined);
        emit('done', { replyId: plan.replyId, status: 'stopped' });
      } else {
        const failure = failureOf(error);
        await this.#finish(plan, 'failed', { ...detail, steps, failure }).catch(() => undefined);
        emit('error', { replyId: plan.replyId, ...failure });
      }
    } finally {
      // A retry of this reply may already be running here: its entry is its own.
      if (this.#running.get(plan.replyId) === abort) this.#running.delete(plan.replyId);
      await this.deps.db.transaction(scopeOf(plan.person), (tx) => tx.query(
        `UPDATE idk.request_drafts SET turn_claim = NULL WHERE owner_id = $1 AND conversation_id = $2 AND turn_claim = $3`,
        [plan.person.principal.id, plan.conversationId, plan.claim])).catch(() => undefined);
    }
  }

  async #execute(
    plan: TurnPlan, emit: Emit, step: (id: string, label: string, status: Step['status']) => void, detail: MessageDetail, signal: AbortSignal,
  ): Promise<void> {
    const deps = this.deps;
    const owner = plan.person.principal.id;
    if (await deps.db.transaction(scopeOf(plan.person), (tx) => modelCallsLatched(tx))) {
      throw new TurnFailure('usage_exhausted', 'Our shared AI is paused while we check something. You can keep going with your own ChatGPT or Claude.', false);
    }

    if (plan.replayOpening !== null) {
      // Trying again after the reply that opened the draft stopped part-way. The draft (and any edits
      // made to it) is already there; this is still the opening, not an answer to it.
      detail.card = true;
      const artifact = await deps.db.transaction(scopeOf(plan.person), (tx) => artifactFor(tx, deps, owner, plan.conversationId, this.now()));
      if (artifact !== null) emit('artifact', { replyId: plan.replyId, artifact });
      await this.#write(plan, plan.replayOpening.text, emit, signal);
      return;
    }

    // Device protection: the history is what the browser sent, held in memory for this turn only.
    const context = plan.device !== null ? { history: plan.device.history, files: [] as AttachmentRow[] }
      : await deps.db.transaction(scopeOf(plan.person), async (tx) => ({
        history: await this.#history(tx, plan),
        files: await this.#files(tx, owner, plan.conversationId, plan.attachmentIds),
      }));
    // Expiry is checked again at the moment the model would read a file. An expired one is not read.
    const usable = context.files.filter((file) => attachmentUsable(file, this.now()));
    if (usable.length < context.files.length) step('files', 'A file had passed its 30 days and was not read', 'failed');
    const fileParts = await this.#fileParts(usable);
    const current: ModelInputPart = { role: 'staff', text: plan.text };
    const ask = { model: deps.model };
    // Where the conversation stands, read from idk's own records. A device-protected conversation
    // keeps its history in the browser, so nothing is known about it here and nothing is assumed.
    const standing = plan.device !== null ? null : await deps.db.transaction(scopeOf(plan.person), async (tx) => ({
      drafting: (await this.#openDraft(tx, plan, false)) !== null,
      answered: await this.#lastReplyFromArticles(tx, plan),
    }));
    const stateNote: ModelInputPart[] = standing === null ? []
      : standing.drafting ? [{ role: 'untrusted-record', text: IDK_SCOPE_STATE.drafting }]
        : standing.answered ? [{ role: 'untrusted-record', text: IDK_SCOPE_STATE.answered }] : [];

    step('scope', 'Checked what you are asking', 'running');
    // Thinking off: a one-word classification needs none, and thinking tokens would eat its small budget.
    const scopeResult = await deps.gateway.complete({
      ...ask, purpose: SCOPE_PURPOSE, system: IDK_SCOPE_SYSTEM, input: [...context.history, ...stateNote, ...fileParts, current],
      maxOutputTokens: IDK_SCOPE_MAX_OUTPUT_TOKENS, thinking: 'off', responseSchema: SCOPE_RESPONSE_SCHEMA,
    });
    const scope = parseModelJson(scopeResult.text, ScopeAnswerSchema, (reason) => deps.log?.(unreadable('scope', scopeResult)(reason)));
    if (scope === null) {
      step('scope', 'Checked what you are asking', 'failed');
      throw new TurnFailure('reply_unreadable', 'idk could not read its own answer. Try again.', true);
    }
    step('scope', 'Checked what you are asking', 'done');
    if (signal.aborted) throw new Stopped();
    const kind = routedKind(scope.kind, standing, plan.text);

    if (kind === 'other_team' || kind === 'unrelated') {
      detail.scope = kind;
      await this.#write(plan, IDK_DECLINE_TEXT[kind], emit, signal);
      return;
    }

    if (kind === 'hello') {
      await this.#write(plan, plan.person.capabilities.has('request') ? IDK_HELLO_TEXT.requests : IDK_HELLO_TEXT.questions, emit, signal);
      return;
    }

    // A question about how something works at Favor is answered from the articles, by anyone.
    if (kind === 'question' || !plan.person.capabilities.has('request')) {
      await this.#answerFromKnowledge(plan, context.history, fileParts, current, emit, step, detail, signal);
      return;
    }

    const templates = await deps.templates.list();
    const open = await deps.db.transaction(scopeOf(plan.person), (tx) => this.#openDraft(tx, plan, false));
    const draftContext: ModelInputPart[] = open === null ? [] : [{
      role: 'untrusted-record',
      text: `The current draft: ${JSON.stringify({
        templateId: open.template_id,
        fields: Object.fromEntries(open.fields.map((field) => [field.key, field.value])),
        openQuestions: open.unknowns,
      })}`,
    }];
    step('draft', 'Read the request templates', 'running');
    const draftResult = await deps.gateway.complete({
      ...ask, purpose: DRAFT_PURPOSE, system: draftSystem(templates, { fields: 'pairs' }),
      input: [...context.history, ...fileParts, ...draftContext, current], maxOutputTokens: DRAFT_MAX_OUTPUT_TOKENS, thinking: 'off',
      responseSchema: DRAFT_RESPONSE_SCHEMA,
    });
    const answer = parseModelJson(draftResult.text, DraftAnswerSchema, (reason) => deps.log?.(unreadable('draft', draftResult)(reason)));
    if (answer === null) {
      step('draft', 'Read the request templates', 'failed');
      throw new TurnFailure('reply_unreadable', 'idk could not read its own answer. Try again.', true);
    }
    step('draft', 'Read the request templates', 'done');
    if (signal.aborted) throw new Stopped();

    const template = answer.templateId === null ? null : (templates.find((entry) => entry.id === answer.templateId) ?? null);
    if (template !== null && plan.device !== null && open === null) {
      // A device-protected conversation never starts a request by itself. A request has to be read
      // to be filed, so it is kept with standard protection, and that is the person's choice: the
      // proposal goes to the browser only, and nothing is written unless they take it.
      const keys = new Set(template.fields.map((field) => field.key));
      emit('offer', {
        replyId: plan.replyId,
        offer: {
          templateId: template.id,
          label: template.label,
          fields: Object.fromEntries(Object.entries(answer.fields).filter(([key]) => keys.has(key))),
          unknowns: answer.unknowns.filter((unknown) => keys.has(unknown.key)),
        },
      });
      await this.#write(plan, answer.reply, emit, signal);
      return;
    }
    if (template !== null) {
      const artifact = await this.#applyDraft(plan, template, answer, usable, detail);
      if (artifact !== null) {
        detail.card = true;
        emit('artifact', { replyId: plan.replyId, artifact });
      }
      await this.#write(plan, answer.reply, emit, signal);
      return;
    }
    if (open !== null || kind === 'adjacent') {
      await this.#write(plan, answer.reply, emit, signal);
      return;
    }
    await this.#answerFromKnowledge(plan, context.history, fileParts, current, emit, step, detail, signal);
  }

  /** A secondary answer from articles. Recorded with the exact revisions it came from, before a word is written. */
  async #answerFromKnowledge(
    plan: TurnPlan, history: ModelInputPart[], fileParts: ModelInputPart[], current: ModelInputPart, emit: Emit,
    step: (id: string, label: string, status: Step['status']) => void, detail: MessageDetail, signal: AbortSignal,
  ): Promise<void> {
    const deps = this.deps;
    let hits: readonly KnowledgeHit[] = [];
    if (deps.knowledge !== undefined) {
      step('knowledge', "Looked in idk's articles", 'running');
      try {
        hits = await deps.knowledge.retrieve({ person: plan.person, question: plan.text, limit: 4 });
      } catch {
        hits = [];
      }
      step('knowledge', "Looked in idk's articles", 'done');
    }
    if (hits.length === 0) {
      detail.uncertain = true;
      await this.#write(plan, UNKNOWN_TEXT, emit, signal);
      return;
    }
    const sources = [...new Set(hits.map((hit) => hit.slug))];
    detail.sources = sources;
    const owner = plan.person.principal.id;
    await deps.db.transaction(scopeOf(plan.person), async (tx) => {
      await this.#stillStreaming(tx, plan);
      await tx.query(`UPDATE idk.messages SET assistant_provenance = 'knowledge' WHERE owner_id = $1 AND conversation_id = $2 AND id = $3`,
        [owner, plan.conversationId, plan.replyId]);
      const seen = new Set<string>();
      for (const hit of hits) {
        const key = `${hit.articleId}:${hit.revisionId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        await tx.query(
          `INSERT INTO idk.saved_reply_dependencies (owner_id, conversation_id, message_id, article_id, revision_id)
           VALUES ($1, $2, $3, $4, $5)`, [owner, plan.conversationId, plan.replyId, hit.articleId, hit.revisionId]);
      }
    });
    emit('sources', { replyId: plan.replyId, sources });
    const request: ModelRequest = {
      purpose: ANSWER_PURPOSE,
      model: deps.model,
      system: ANSWER_SYSTEM,
      input: [
        ...hits.map((hit): ModelInputPart => ({ role: 'untrusted-record', text: `Article "${hit.title}" (${hit.slug}): ${hit.passage}` })),
        ...history, ...fileParts, current,
      ],
      maxOutputTokens: ANSWER_MAX_OUTPUT_TOKENS,
    };
    step('answer', 'Wrote an answer from the articles', 'running');
    if (hits.some((hit) => hit.outdated)) {
      await this.#write(plan, 'Some of the articles I used may be out of date.\n\n', emit, signal);
    }
    if (deps.gateway.stream === undefined) {
      const result = await deps.gateway.complete(request);
      await this.#write(plan, result.text, emit, signal);
    } else {
      await deps.gateway.stream(request, { signal, onDelta: (text) => this.#append(plan, text, emit) });
    }
    step('answer', 'Wrote an answer from the articles', 'done');
  }

  /**
   * Write the model's draft proposal, in one transaction, only if: the reply is still streaming (not
   * stopped), and the open draft is still this turn's (its claim is current, it is not being filed or
   * filed, and no filing of it is live). A turn that loses writes nothing to the draft.
   */
  async #applyDraft(
    plan: TurnPlan, template: IdkAskTemplate, answer: z.infer<typeof DraftAnswerSchema>, files: readonly AttachmentRow[], detail: MessageDetail,
  ) {
    const owner = plan.person.principal.id;
    const writtenAt = new Date(this.now()).toISOString();
    const templateKeys = new Set(template.fields.map((field) => field.key));
    const unknowns = answer.unknowns.filter((unknown) => templateKeys.has(unknown.key));
    return this.deps.db.transaction(scopeOf(plan.person), async (tx) => {
      await this.#stillStreaming(tx, plan);
      const open = await this.#openDraft(tx, plan, true);
      let row: DraftRow;
      // The draft this turn started against is filed, or being filed: a late turn writes nothing, and opens nothing new.
      if (open === null && plan.claimedDraftId !== null) return null;
      // A device-protected conversation opens a request only when the person takes the offer.
      if (open === null && plan.device !== null) return null;
      if (open === null) {
        const id = this.newId();
        row = {
          id, owner_id: owner, conversation_id: plan.conversationId, revision: 1, state: 'drafting',
          template_id: template.id, template_version: template.version, template_source_fingerprint: template.currentSourceFingerprint,
          title: '', fields: mergeSuggestions([], template, answer.fields), unknowns,
          destination: { ...(template.destination ?? {}) }, attachment_ids: files.map((file) => file.id),
          confirmed_revision: null, confirmed_fingerprint: null, turn_claim: plan.claim, problem: null,
        };
        const attachments = await draftAttachments(tx, this.deps.sealer, row);
        const state = preparedState(row, template, attachments);
        const [titleEnc, fieldsEnc, unknownsEnc] = await sealDraft(this.deps.sealer, owner, id,
          { title: titleOf(row, template), fields: row.fields, unknowns });
        await tx.query(
          `INSERT INTO idk.request_drafts (id, owner_id, conversation_id, revision, state, template_id, template_version,
             template_source_fingerprint, title_enc, fields_enc, unknowns_enc, key_id, destination, attachment_ids, turn_claim,
             created_at, updated_at)
           VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::uuid[], $14, $15, $15)`,
          [id, owner, plan.conversationId, state, template.id, template.version, template.currentSourceFingerprint,
            titleEnc, fieldsEnc, unknownsEnc, this.deps.sealer.keyId, JSON.stringify(row.destination),
            row.attachment_ids, plan.claim, writtenAt]);
        // Marked with the draft, in the same transaction: a stop from here on is a stopped opening.
        detail.opened = template.id;
        detail.openingText = answer.reply;
        await this.#mergeDetail(tx, plan, { opened: template.id, openingText: answer.reply });
      } else {
        if (open.turn_claim !== plan.claim || open.state === 'submitting') return null;
        const live = await tx.query(`SELECT 1 FROM idk.filing_attempts WHERE draft_id = $1 AND state IN ('pending', 'uncertain', 'filed')`, [open.id]);
        if (live.rows.length > 0) return null;
        const same = open.template_id === template.id;
        const ids = [...new Set([...open.attachment_ids, ...files.map((file) => file.id)])];
        row = {
          ...open,
          revision: open.revision + 1,
          template_id: template.id,
          template_version: same ? open.template_version : template.version,
          template_source_fingerprint: same ? open.template_source_fingerprint : template.currentSourceFingerprint,
          fields: mergeSuggestions(same ? open.fields : [], template, answer.fields),
          unknowns,
          attachment_ids: ids,
          destination: same ? open.destination : { ...(template.destination ?? {}) },
          problem: null,
        };
        const attachments = await draftAttachments(tx, this.deps.sealer, row);
        const [titleEnc, fieldsEnc, unknownsEnc] = await sealDraft(this.deps.sealer, owner, open.id,
          { title: titleOf(row, template), fields: row.fields, unknowns });
        const updated = await tx.query(
          `UPDATE idk.request_drafts SET revision = revision + 1, state = $3, template_id = $4, template_version = $5,
             template_source_fingerprint = $6, title_enc = $7, fields_enc = $8, unknowns_enc = $9, destination = $10,
             attachment_ids = $11::uuid[], confirmed_revision = NULL, confirmed_fingerprint = NULL, confirmed_at = NULL,
             problem = NULL, updated_at = $12
           WHERE id = $1 AND turn_claim = $2 AND state NOT IN ('submitting', 'submitted')`,
          [open.id, plan.claim, preparedState(row, template, attachments), row.template_id, row.template_version,
            row.template_source_fingerprint, titleEnc, fieldsEnc, unknownsEnc, JSON.stringify(row.destination), ids, writtenAt]);
        if (updated.rowCount === 0) return null;
      }
      return artifactFor(tx, this.deps, owner, plan.conversationId, this.now());
    });
  }

  async #openDraft(tx: Queryable, plan: TurnPlan, lock: boolean): Promise<DraftRow | null> {
    return selectDraft(tx, this.deps.sealer,
      `SELECT ${DRAFT_COLUMNS} FROM idk.request_drafts WHERE owner_id = $1 AND conversation_id = $2 AND state <> 'submitted'
       ${lock ? 'FOR UPDATE' : ''}`, [plan.person.principal.id, plan.conversationId]);
  }

  /** Add to the reply's sealed detail: opened, merged and sealed again in this transaction. */
  async #mergeDetail(tx: Queryable, plan: TurnPlan, patch: MessageDetail): Promise<void> {
    if (plan.device !== null) return;
    const owner = plan.person.principal.id;
    const binding = at.messageDetail(owner, plan.conversationId, plan.replyId);
    const found = await tx.query<{ detail_enc: Uint8Array | null }>(
      `SELECT detail_enc FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 AND id = $3 FOR UPDATE`,
      [owner, plan.conversationId, plan.replyId]);
    const before = await unlessWithheld(() => this.deps.sealer.openJson<MessageDetail>(found.rows[0]?.detail_enc ?? null, binding));
    await tx.query(`UPDATE idk.messages SET detail_enc = $4 WHERE owner_id = $1 AND conversation_id = $2 AND id = $3`,
      [owner, plan.conversationId, plan.replyId, await this.deps.sealer.json({ ...(before ?? {}), ...patch }, binding)]);
  }

  async #stillStreaming(tx: Queryable, plan: TurnPlan): Promise<void> {
    const reply = await tx.query<{ status: string; ours: boolean }>(
      `SELECT status, updated_at = $4::timestamptz AS ours FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 AND id = $3 FOR UPDATE`,
      [plan.person.principal.id, plan.conversationId, plan.replyId, plan.attempt.fence]);
    if (reply.rows[0]?.status !== 'streaming' || reply.rows[0].ours !== true) throw new Stopped();
  }

  /** Whether idk's latest reply before this turn was answered from the articles. */
  async #lastReplyFromArticles(tx: Queryable, plan: TurnPlan): Promise<boolean> {
    const found = await tx.query<{ assistant_provenance: string | null }>(
      `SELECT assistant_provenance FROM idk.messages
       WHERE owner_id = $1 AND conversation_id = $2 AND role = 'assistant' AND sent_at < $3 AND status IN ('complete', 'stopped')
       ORDER BY sent_at DESC, id DESC LIMIT 1`,
      [plan.person.principal.id, plan.conversationId, plan.personSentAt.toISOString()]);
    return found.rows[0]?.assistant_provenance === 'knowledge';
  }

  /** Earlier messages, as they stood before this turn's question. Saved answers that may no longer be shown are left out. */
  async #history(tx: Queryable, plan: TurnPlan): Promise<ModelInputPart[]> {
    // Bodies are sealed, so empty ones are dropped after opening; a few extra rows cover them.
    const rows = await selectMessages(tx, this.deps.sealer, plan.person.principal.id,
      `SELECT ${MESSAGE_COLUMNS} FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 AND sent_at < $3
         AND status IN ('complete', 'stopped')
       ORDER BY sent_at DESC, id DESC LIMIT $4`,
      [plan.person.principal.id, plan.conversationId, plan.personSentAt.toISOString(), HISTORY_MESSAGES * 2]);
    const recent = rows.filter((row) => row.body !== '').slice(0, HISTORY_MESSAGES);
    const parts: ModelInputPart[] = [];
    for (const row of recent.reverse()) {
      if (!(await savedAnswerReadable(tx, this.deps, plan.person, row))) continue;
      parts.push({ role: 'untrusted-record', text: `${row.role === 'person' ? 'Earlier, the staff member said' : 'Earlier, idk replied'}: ${row.body}` });
    }
    return parts;
  }

  async #fileParts(files: readonly AttachmentRow[]): Promise<ModelInputPart[]> {
    const parts: ModelInputPart[] = [];
    for (const file of files) {
      if (file.media_type === 'text/plain') {
        const bytes = await readAttachmentBytes(this.deps.sealer, this.deps.objects, file);
        // Checked once more after the read: nothing past its 30 days reaches the model.
        if (bytes === null || !attachmentUsable(file, this.now())) continue;
        const text = new TextDecoder().decode(bytes).slice(0, FILE_TEXT_LIMIT);
        parts.push({ role: 'untrusted-record', text: `A file the staff member attached, "${file.name}": ${text}` });
      } else {
        parts.push({ role: 'untrusted-record', text: `The staff member attached "${file.name}" (${file.media_type}). Its content is not read here.` });
      }
    }
    return parts;
  }

  /** Text that is already whole is still written piece by piece, so a stop part-way keeps what arrived. */
  async #write(plan: TurnPlan, text: string, emit: Emit, signal: AbortSignal): Promise<void> {
    for (const piece of streamPieces(text, 48)) {
      if (signal.aborted) throw new Stopped();
      await this.#append(plan, piece, emit);
    }
  }

  /**
   * Append to this reply, by its id, while it is still streaming. Anything else means it was
   * stopped. The reply so far is sealed whole and rewritten: there is no appending to ciphertext.
   */
  async #append(plan: TurnPlan, text: string, emit: Emit): Promise<void> {
    const owner = plan.person.principal.id;
    const body = plan.attempt.body + text;
    const touchedAt = new Date(this.now()).toISOString();
    // Device protection: nothing of the reply is written, only that it is still alive. The stop
    // signal is the same check: still streaming, and still this attempt's.
    const appended = plan.device !== null
      ? await this.deps.db.transaction(scopeOf(plan.person), (tx) => tx.query<{ fence: string }>(
        `UPDATE idk.messages SET updated_at = ${NEXT_STAMP('$4')}
         WHERE owner_id = $1 AND conversation_id = $2 AND id = $3 AND status = 'streaming' AND updated_at = $5::timestamptz ${RETURNING_FENCE}`,
        [owner, plan.conversationId, plan.replyId, touchedAt, plan.attempt.fence]))
      : await this.deps.db.transaction(scopeOf(plan.person), async (tx) => tx.query<{ fence: string }>(
        `UPDATE idk.messages SET body_enc = $4, updated_at = ${NEXT_STAMP('$5')}
         WHERE owner_id = $1 AND conversation_id = $2 AND id = $3 AND status = 'streaming' AND updated_at = $6::timestamptz ${RETURNING_FENCE}`,
        [owner, plan.conversationId, plan.replyId, await this.deps.sealer.text(body, at.messageBody(owner, plan.conversationId, plan.replyId)),
          touchedAt, plan.attempt.fence]));
    const moved = appended.rows[0];
    if (moved === undefined) {
      plan.attempt.abort?.abort();
      throw new Stopped();
    }
    plan.attempt.fence = moved.fence;
    plan.attempt.body = body;
    emit('delta', { replyId: plan.replyId, text });
  }

  async #finish(plan: TurnPlan, status: 'complete' | 'stopped' | 'failed', detail: MessageDetail): Promise<void> {
    const finishedAt = new Date(this.now()).toISOString();
    const owner = plan.person.principal.id;
    if (plan.device !== null) {
      // Only the status: the browser seals what the reply said, its steps and its sources.
      await this.deps.db.transaction(scopeOf(plan.person), async (tx) => {
        const finished = await tx.query(
          `UPDATE idk.messages SET updated_at = ${NEXT_STAMP('$5')}, status = CASE WHEN status = 'streaming' THEN $4 ELSE status END
           WHERE owner_id = $1 AND conversation_id = $2 AND id = $3 AND ${OWN_ENDING}`,
          [owner, plan.conversationId, plan.replyId, status, finishedAt, plan.attempt.fence]);
        if (finished.rowCount === 0) return;
        await tx.query(`UPDATE idk.conversations SET updated_at = $3 WHERE owner_id = $1 AND id = $2`, [owner, plan.conversationId, finishedAt]);
      });
      return;
    }
    const sealed = await this.deps.sealer.json(detail, at.messageDetail(owner, plan.conversationId, plan.replyId));
    await this.deps.db.transaction(scopeOf(plan.person), async (tx) => {
      // The status changes only from streaming: a stop recorded by another request stands. An attempt
      // that a retry replaced writes nothing.
      const finished = await tx.query(
        `UPDATE idk.messages SET detail_enc = $4, updated_at = ${NEXT_STAMP('$6')},
           status = CASE WHEN status = 'streaming' THEN $5 ELSE status END
         WHERE owner_id = $1 AND conversation_id = $2 AND id = $3 AND ${OWN_ENDING.replaceAll('$6', '$7')}`,
        [owner, plan.conversationId, plan.replyId, sealed, status, finishedAt, plan.attempt.fence]);
      if (finished.rowCount === 0) return;
      await tx.query(`UPDATE idk.conversations SET updated_at = $3 WHERE owner_id = $1 AND id = $2`,
        [owner, plan.conversationId, finishedAt]);
    });
  }
}

export function titleOf(row: DraftRow, template: IdkAskTemplate): string {
  return row.fields.find((field) => field.key === template.titleFieldKey)?.value.trim().slice(0, 240) ?? '';
}

/** Whether the shared latch is engaged. Read before any model call, mock or live, on every instance. */
export async function modelCallsLatched(tx: Queryable): Promise<boolean> {
  const latch = await tx.query<{ engaged: boolean }>(`SELECT engaged FROM idk.kill_switches WHERE name = 'model-calls'`);
  return latch.rows[0]?.engaged === true;
}

export function failureOf(error: unknown): { code: string; message: string; retryable: boolean; reason?: 'budget' | 'provider' | 'paused'; resetsAt?: string } {
  if (error instanceof TurnFailure) return { code: error.code, message: error.message, retryable: error.retryable, ...(error.code === 'usage_exhausted' ? { reason: 'paused' as const } : {}) };
  if (error instanceof ModelSpendLimitError) {
    return { code: 'usage_exhausted', reason: 'budget', resetsAt: error.periodEnd.toISOString(), message: "We've used this month's shared AI. Until it resets, you can keep going with your own ChatGPT or Claude.", retryable: false };
  }
  if (error instanceof ModelUsageExhaustedError || (error instanceof ModelProviderError && error.failure === 'billing' && error.status === 402)) {
    return { code: 'usage_exhausted', reason: 'provider', message: 'Our shared AI is out of credit right now. You can keep going with your own ChatGPT or Claude.', retryable: false };
  }
  if (error instanceof ModelAccessError) {
    return { code: 'model_unavailable', message: 'idk cannot answer right now. You can still file your request in Basecamp the usual way.', retryable: false };
  }
  if (error instanceof ModelProviderError && (error.failure === 'rate_limited' || error.failure === 'overloaded')) {
    return { code: 'busy', message: 'idk is busy right now. Try again in a minute.', retryable: true };
  }
  return { code: 'unavailable', message: 'idk could not answer just now. Try again in a moment.', retryable: true };
}

/**
 * The scope step's answer, held to where the conversation stands for a short follow-up. The model
 * is told the same, but a short message is where it guesses most, so the rule is also kept here:
 * after an answer from the articles, with no request being drafted, a short follow-up is answered
 * from the articles and never starts a request; while a request is being drafted, a short answer
 * goes to the request even when it reads like a question. Anything longer is the model's call.
 */
export function routedKind<K extends string>(kind: K, standing: { readonly drafting: boolean; readonly answered: boolean } | null,
  text: string): K | 'question' | 'in_scope' {
  if (standing === null || !isShortFollowUp(text)) return kind;
  if (!standing.drafting && standing.answered && kind === 'in_scope') return 'question';
  if (standing.drafting && kind === 'question') return 'in_scope';
  return kind;
}
