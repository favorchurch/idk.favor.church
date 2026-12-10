import { z } from 'zod';
import type { Step } from '../../../contract/idk.js';
import { ModelAbortedError, ModelAccessError, ModelProviderError, ModelSpendLimitError } from '../../../model-gateway/errors.js';
import { streamPieces } from '../../../model-gateway/mock-provider.js';
import type { ModelInputPart, ModelRequest } from '../../../model-gateway/types.js';
import type { Queryable } from '../../../ports/idk/database.js';
import type { PersonContext } from '../../../ports/idk/request-context.js';
import {
  DECLINE_TEXT,
  DRAFT_MAX_OUTPUT_TOKENS,
  DRAFT_PURPOSE,
  draftSystem,
  SCOPE_MAX_OUTPUT_TOKENS,
  SCOPE_PURPOSE,
  SCOPE_SYSTEM,
} from '../../ask-rock/prompts.js';
import { ATTACHMENT_COLUMNS, attachmentUsable, type AttachmentRow } from '../attachments/index.js';
import {
  artifactFor,
  MESSAGE_COLUMNS,
  NEW_TITLE,
  ownedConversation,
  savedAnswerReadable,
  scopeOf,
  type MessageDetail,
  type MessageRow,
} from './conversations.js';
import type { AskDependencies, IdkAskTemplate } from './dependencies.js';
import { DRAFT_COLUMNS, draftAttachments, mergeSuggestions, preparedState, type DraftRow } from './drafts.js';
import type { KnowledgeHit } from './knowledge.js';
import { ANSWER_MAX_OUTPUT_TOKENS, ANSWER_PURPOSE, ANSWER_SYSTEM, UNKNOWN_TEXT } from './prompts.js';

/** A reply still `streaming` after this long was left by a request that died. It is marked failed. */
export const STALE_STREAM_MS = 5 * 60 * 1000;
/** Earlier messages sent to the model, newest last. Older ones are dropped, never summarised. */
const HISTORY_MESSAGES = 24;
/** Characters of one text file read for the model. */
const FILE_TEXT_LIMIT = 20_000;

export const TurnBodySchema = z.object({
  clientKey: z.string().trim().min(8).max(120),
  text: z.string().trim().min(1).max(8000),
  attachmentIds: z.array(z.uuid()).max(10).default([]),
}).strict();
export type TurnBody = z.infer<typeof TurnBodySchema>;

const ScopeAnswerSchema = z.object({ kind: z.enum(['in_scope', 'adjacent', 'other_team', 'unrelated']) });
const DraftAnswerSchema = z.object({
  reply: z.string().trim().min(1).max(4000),
  templateId: z.string().min(1).nullable(),
  fields: z.record(z.string(), z.string()).default({}),
  unknowns: z.array(z.object({ key: z.string().trim().min(1).max(80), question: z.string().trim().min(1).max(300) })).max(20).default([]),
});

function parseModelJson<T>(text: string, schema: z.ZodType<T>): T | null {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    const parsed = schema.safeParse(JSON.parse(trimmed));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The reply was stopped: by its person, from any instance. What arrived is kept. */
class Stopped extends Error {}

class TurnFailure extends Error {
  constructor(readonly code: string, override readonly message: string, readonly retryable: boolean) {
    super(message);
  }
}

export type Emit = (event: 'message' | 'delta' | 'step' | 'artifact' | 'sources' | 'done' | 'error', data: unknown) => void;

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
}

export type StartOutcome =
  | { readonly kind: 'run'; readonly plan: TurnPlan }
  | { readonly kind: 'replay'; readonly messageId: string; readonly reply: MessageRow }
  | { readonly kind: 'error'; readonly status: number; readonly error: string; readonly detail?: string[] };

export function sseResponse(run: (emit: Emit) => Promise<void>): Response {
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
  void run(emit).finally(() => {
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
 */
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
      const conversation = await ownedConversation(tx, owner, conversationId);
      if (conversation === null) return { kind: 'error' as const, status: 404, error: 'not_found' };
      const again = await tx.query<{ id: string }>(
        `SELECT id FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 AND client_key = $3`, [owner, conversationId, body.clientKey]);
      const sent = again.rows[0];
      if (sent !== undefined) {
        // The same message sent twice is one turn: answer with what that turn has, never run it again.
        const reply = await tx.query<MessageRow>(
          `SELECT ${MESSAGE_COLUMNS} FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 AND turn_id = $3`,
          [owner, conversationId, sent.id]);
        const row = reply.rows[0];
        if (row === undefined) return { kind: 'error' as const, status: 409, error: 'busy' };
        return { kind: 'replay' as const, messageId: sent.id, reply: row };
      }
      if (await this.#busy(tx, owner, conversationId, sentAt)) return { kind: 'error' as const, status: 409, error: 'busy' };
      const files = await this.#files(tx, owner, conversationId, body.attachmentIds);
      if (files.length !== body.attachmentIds.length || files.some((file) => !attachmentUsable(file, this.now()) || file.message_id !== null)) {
        return { kind: 'error' as const, status: 422, error: 'attachment_unavailable', detail: ['A file is missing, still uploading, already sent, or past its 30 days.'] };
      }
      const personMessageId = this.newId();
      const replyId = this.newId();
      await tx.query(
        `INSERT INTO idk.messages (owner_id, conversation_id, id, role, body, sent_at, status, client_key, detail, updated_at)
         VALUES ($1, $2, $3, 'person', $4, $5, 'complete', $6, $7, $5)`,
        [owner, conversationId, personMessageId, body.text, nowIso, body.clientKey, JSON.stringify({ attachmentIds: body.attachmentIds })]);
      if (body.attachmentIds.length > 0) {
        await tx.query(`UPDATE idk.attachments SET message_id = $2 WHERE id = ANY($1::uuid[])`, [body.attachmentIds, personMessageId]);
      }
      await this.#openReply(tx, owner, conversationId, replyId, personMessageId, new Date(sentAt.getTime() + 1), {});
      const title = conversation.title === '' || conversation.title === NEW_TITLE ? body.text.replace(/\s+/g, ' ').slice(0, 80) : conversation.title;
      await tx.query(`UPDATE idk.conversations SET title = $3, updated_at = $4 WHERE owner_id = $1 AND id = $2`, [owner, conversationId, title, nowIso]);
      const { claim, claimedDraftId } = await this.#claim(tx, owner, conversationId);
      return {
        kind: 'run' as const,
        plan: {
          person, conversationId, personMessageId, personSentAt: sentAt, replyId, text: body.text,
          attachmentIds: body.attachmentIds, claim, claimedDraftId, replayOpening: null,
        },
      };
    });
  }

  async retry(person: PersonContext, conversationId: string, replyId: string): Promise<StartOutcome> {
    const owner = person.principal.id;
    return this.deps.db.transaction(scopeOf(person), async (tx) => {
      const conversation = await ownedConversation(tx, owner, conversationId);
      if (conversation === null || !/^[0-9a-f-]{36}$/i.test(replyId)) return { kind: 'error' as const, status: 404, error: 'not_found' };
      const found = await tx.query<MessageRow>(
        `SELECT ${MESSAGE_COLUMNS} FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 AND id = $3 AND role = 'assistant'
         FOR UPDATE`, [owner, conversationId, replyId]);
      const reply = found.rows[0];
      if (reply?.turn_id == null) return { kind: 'error' as const, status: 404, error: 'not_found' };
      const stale = reply.status === 'streaming' && this.now() - new Date(reply.updated_at).getTime() > STALE_STREAM_MS;
      if (reply.status !== 'stopped' && reply.status !== 'failed' && !stale) {
        return { kind: 'error' as const, status: 409, error: 'not_interrupted' };
      }
      const asked = await tx.query<MessageRow>(
        `SELECT ${MESSAGE_COLUMNS} FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 AND id = $3`,
        [owner, conversationId, reply.turn_id]);
      const question = asked.rows[0];
      if (question === undefined) return { kind: 'error' as const, status: 404, error: 'not_found' };
      const later = await tx.query(
        `SELECT 1 FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 AND role = 'person' AND sent_at > $3`,
        [owner, conversationId, question.sent_at]);
      if (later.rows.length > 0) return { kind: 'error' as const, status: 409, error: 'not_latest' };
      if (await this.#busy(tx, owner, conversationId, new Date(this.now()), replyId)) return { kind: 'error' as const, status: 409, error: 'busy' };
      const opened = reply.detail.opened !== undefined && reply.detail.openingText !== undefined
        ? { templateId: reply.detail.opened, text: reply.detail.openingText } : null;
      // The same reply id, emptied. What B3 or anyone else added to the conversation meanwhile stays.
      await tx.query(`DELETE FROM idk.saved_reply_dependencies WHERE owner_id = $1 AND conversation_id = $2 AND message_id = $3`,
        [owner, conversationId, replyId]);
      await tx.query(
        `UPDATE idk.messages SET body = '', status = 'streaming', assistant_provenance = 'unclassified', detail = $4, updated_at = $5
         WHERE owner_id = $1 AND conversation_id = $2 AND id = $3`,
        [owner, conversationId, replyId, JSON.stringify(opened === null ? {} : { opened: opened.templateId, openingText: opened.text }),
          new Date(this.now()).toISOString()]);
      const { claim, claimedDraftId } = await this.#claim(tx, owner, conversationId);
      return {
        kind: 'run' as const,
        plan: {
          person, conversationId, personMessageId: question.id, personSentAt: new Date(question.sent_at), replyId,
          text: question.body, attachmentIds: question.detail.attachmentIds ?? [], claim, claimedDraftId, replayOpening: opened,
        },
      };
    });
  }

  /** Stop a streaming reply. Works from any instance: the status is the signal. */
  async stop(person: PersonContext, conversationId: string, replyId: string): Promise<'stopped' | 'not_found' | 'not_streaming'> {
    const owner = person.principal.id;
    const outcome = await this.deps.db.transaction(scopeOf(person), async (tx) => {
      if ((await ownedConversation(tx, owner, conversationId)) === null || !/^[0-9a-f-]{36}$/i.test(replyId)) return 'not_found' as const;
      const stopped = await tx.query(
        `UPDATE idk.messages SET status = 'stopped', updated_at = $4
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
    await tx.query(
      `UPDATE idk.messages SET status = 'failed', detail = detail || '{"failure":{"code":"interrupted","message":"The reply stopped before it finished.","retryable":true}}'::jsonb
       WHERE owner_id = $1 AND conversation_id = $2 AND status = 'streaming' AND updated_at < $3`,
      [owner, conversationId, new Date(now.getTime() - STALE_STREAM_MS).toISOString()]);
    const streaming = await tx.query(
      `SELECT 1 FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 AND status = 'streaming' AND id IS DISTINCT FROM $3::uuid`,
      [owner, conversationId, except ?? null]);
    return streaming.rows.length > 0;
  }

  async #openReply(tx: Queryable, owner: string, conversationId: string, replyId: string, turnId: string, at: Date, detail: MessageDetail) {
    await tx.query(
      `INSERT INTO idk.messages (owner_id, conversation_id, id, role, body, sent_at, status, turn_id, detail, updated_at)
       VALUES ($1, $2, $3, 'assistant', '', $4, 'streaming', $5, $6, $4)`,
      [owner, conversationId, replyId, at.toISOString(), turnId, JSON.stringify(detail)]);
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
    const rows = await tx.query<AttachmentRow>(
      `SELECT ${ATTACHMENT_COLUMNS} FROM idk.attachments WHERE owner_id = $1 AND conversation_id = $2 AND id = ANY($3::uuid[])`,
      [owner, conversationId, ids]);
    return rows.rows;
  }

  // ------------------------------------------------------------------ running

  /** Runs a planned turn to its end, writing as it goes. Never throws. */
  async run(plan: TurnPlan, emit: Emit): Promise<void> {
    const abort = new AbortController();
    this.#running.set(plan.replyId, abort);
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
      this.#running.delete(plan.replyId);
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
      throw new TurnFailure('model_unavailable', 'idk cannot answer right now. You can still file your request in Basecamp the usual way.', false);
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

    const context = await deps.db.transaction(scopeOf(plan.person), async (tx) => ({
      history: await this.#history(tx, plan),
      files: await this.#files(tx, owner, plan.conversationId, plan.attachmentIds),
    }));
    // Expiry is checked again at the moment the model would read a file. An expired one is not read.
    const usable = context.files.filter((file) => attachmentUsable(file, this.now()));
    if (usable.length < context.files.length) step('files', 'A file had passed its 30 days and was not read', 'failed');
    const fileParts = await this.#fileParts(usable);
    const current: ModelInputPart = { role: 'staff', text: plan.text };
    const ask = { model: deps.model };

    step('scope', 'Checked what you are asking', 'running');
    const scopeResult = await deps.gateway.complete({
      ...ask, purpose: SCOPE_PURPOSE, system: SCOPE_SYSTEM, input: [...context.history, ...fileParts, current], maxOutputTokens: SCOPE_MAX_OUTPUT_TOKENS,
    });
    const scope = parseModelJson(scopeResult.text, ScopeAnswerSchema);
    if (scope === null) {
      step('scope', 'Checked what you are asking', 'failed');
      throw new TurnFailure('reply_unreadable', 'idk could not read its own answer. Try again.', true);
    }
    step('scope', 'Checked what you are asking', 'done');
    if (signal.aborted) throw new Stopped();

    if (scope.kind === 'other_team' || scope.kind === 'unrelated') {
      detail.scope = scope.kind;
      await this.#write(plan, DECLINE_TEXT[scope.kind], emit, signal);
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
      ...ask, purpose: DRAFT_PURPOSE, system: draftSystem(templates),
      input: [...context.history, ...fileParts, ...draftContext, current], maxOutputTokens: DRAFT_MAX_OUTPUT_TOKENS,
    });
    const answer = parseModelJson(draftResult.text, DraftAnswerSchema);
    if (answer === null) {
      step('draft', 'Read the request templates', 'failed');
      throw new TurnFailure('reply_unreadable', 'idk could not read its own answer. Try again.', true);
    }
    step('draft', 'Read the request templates', 'done');
    if (signal.aborted) throw new Stopped();

    const template = answer.templateId === null ? null : (templates.find((entry) => entry.id === answer.templateId) ?? null);
    if (template !== null) {
      const artifact = await this.#applyDraft(plan, template, answer, usable, detail);
      if (artifact !== null) {
        detail.card = true;
        emit('artifact', { replyId: plan.replyId, artifact });
      }
      await this.#write(plan, answer.reply, emit, signal);
      return;
    }
    if (open !== null || scope.kind === 'adjacent') {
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
    const at = new Date(this.now()).toISOString();
    const templateKeys = new Set(template.fields.map((field) => field.key));
    const unknowns = answer.unknowns.filter((unknown) => templateKeys.has(unknown.key));
    return this.deps.db.transaction(scopeOf(plan.person), async (tx) => {
      await this.#stillStreaming(tx, plan);
      const open = await this.#openDraft(tx, plan, true);
      let row: DraftRow;
      // The draft this turn started against is filed, or being filed: a late turn writes nothing, and opens nothing new.
      if (open === null && plan.claimedDraftId !== null) return null;
      if (open === null) {
        const id = this.newId();
        row = {
          id, owner_id: owner, conversation_id: plan.conversationId, revision: 1, state: 'drafting',
          template_id: template.id, template_version: template.version, template_source_fingerprint: template.currentSourceFingerprint,
          title: '', fields: mergeSuggestions([], template, answer.fields), unknowns,
          destination: { ...(template.destination ?? {}) }, attachment_ids: files.map((file) => file.id),
          confirmed_revision: null, confirmed_fingerprint: null, turn_claim: plan.claim, problem: null,
        };
        const attachments = await draftAttachments(tx, row);
        const state = preparedState(row, template, attachments);
        await tx.query(
          `INSERT INTO idk.request_drafts (id, owner_id, conversation_id, revision, state, template_id, template_version,
             template_source_fingerprint, title, fields, unknowns, destination, attachment_ids, turn_claim, created_at, updated_at)
           VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8, $9, $10, $11, $12::uuid[], $13, $14, $14)`,
          [id, owner, plan.conversationId, state, template.id, template.version, template.currentSourceFingerprint,
            titleOf(row, template), JSON.stringify(row.fields), JSON.stringify(unknowns), JSON.stringify(row.destination),
            row.attachment_ids, plan.claim, at]);
        // Marked with the draft, in the same transaction: a stop from here on is a stopped opening.
        detail.opened = template.id;
        detail.openingText = answer.reply;
        await tx.query(`UPDATE idk.messages SET detail = detail || $4::jsonb WHERE owner_id = $1 AND conversation_id = $2 AND id = $3`,
          [owner, plan.conversationId, plan.replyId, JSON.stringify({ opened: template.id, openingText: answer.reply })]);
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
        const attachments = await draftAttachments(tx, row);
        const updated = await tx.query(
          `UPDATE idk.request_drafts SET revision = revision + 1, state = $3, template_id = $4, template_version = $5,
             template_source_fingerprint = $6, title = $7, fields = $8, unknowns = $9, destination = $10, attachment_ids = $11::uuid[],
             confirmed_revision = NULL, confirmed_fingerprint = NULL, confirmed_at = NULL, problem = NULL, updated_at = $12
           WHERE id = $1 AND turn_claim = $2 AND state NOT IN ('submitting', 'submitted')`,
          [open.id, plan.claim, preparedState(row, template, attachments), row.template_id, row.template_version,
            row.template_source_fingerprint, titleOf(row, template), JSON.stringify(row.fields), JSON.stringify(unknowns),
            JSON.stringify(row.destination), ids, at]);
        if (updated.rowCount === 0) return null;
      }
      return artifactFor(tx, this.deps, owner, plan.conversationId, this.now());
    });
  }

  async #openDraft(tx: Queryable, plan: TurnPlan, lock: boolean): Promise<DraftRow | null> {
    const rows = await tx.query<DraftRow>(
      `SELECT ${DRAFT_COLUMNS} FROM idk.request_drafts WHERE owner_id = $1 AND conversation_id = $2 AND state <> 'submitted'
       ${lock ? 'FOR UPDATE' : ''}`, [plan.person.principal.id, plan.conversationId]);
    return rows.rows[0] ?? null;
  }

  async #stillStreaming(tx: Queryable, plan: TurnPlan): Promise<void> {
    const reply = await tx.query<{ status: string }>(
      `SELECT status FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 AND id = $3 FOR UPDATE`,
      [plan.person.principal.id, plan.conversationId, plan.replyId]);
    if (reply.rows[0]?.status !== 'streaming') throw new Stopped();
  }

  /** Earlier messages, as they stood before this turn's question. Saved answers that may no longer be shown are left out. */
  async #history(tx: Queryable, plan: TurnPlan): Promise<ModelInputPart[]> {
    const rows = await tx.query<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 AND sent_at < $3
         AND status IN ('complete', 'stopped') AND body <> ''
       ORDER BY sent_at DESC, id DESC LIMIT $4`,
      [plan.person.principal.id, plan.conversationId, plan.personSentAt.toISOString(), HISTORY_MESSAGES]);
    const parts: ModelInputPart[] = [];
    for (const row of rows.rows.reverse()) {
      if (!(await savedAnswerReadable(tx, this.deps, plan.person, row))) continue;
      parts.push({ role: 'untrusted-record', text: `${row.role === 'person' ? 'Earlier, the staff member said' : 'Earlier, idk replied'}: ${row.body}` });
    }
    return parts;
  }

  async #fileParts(files: readonly AttachmentRow[]): Promise<ModelInputPart[]> {
    const parts: ModelInputPart[] = [];
    for (const file of files) {
      if (file.media_type === 'text/plain') {
        const bytes = await this.deps.objects.get(file.object_key);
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

  /** Append to this reply, by its id, while it is still streaming. Anything else means it was stopped. */
  async #append(plan: TurnPlan, text: string, emit: Emit): Promise<void> {
    const appended = await this.deps.db.transaction(scopeOf(plan.person), (tx) => tx.query(
      `UPDATE idk.messages SET body = body || $4, updated_at = $5
       WHERE owner_id = $1 AND conversation_id = $2 AND id = $3 AND status = 'streaming'`,
      [plan.person.principal.id, plan.conversationId, plan.replyId, text, new Date(this.now()).toISOString()]));
    if (appended.rowCount === 0) {
      this.#running.get(plan.replyId)?.abort();
      throw new Stopped();
    }
    emit('delta', { replyId: plan.replyId, text });
  }

  async #finish(plan: TurnPlan, status: 'complete' | 'stopped' | 'failed', detail: MessageDetail): Promise<void> {
    const at = new Date(this.now()).toISOString();
    await this.deps.db.transaction(scopeOf(plan.person), async (tx) => {
      // The status changes only from streaming: a stop recorded by another request stands.
      await tx.query(
        `UPDATE idk.messages SET detail = $4, updated_at = $6,
           status = CASE WHEN status = 'streaming' THEN $5 ELSE status END
         WHERE owner_id = $1 AND conversation_id = $2 AND id = $3`,
        [plan.person.principal.id, plan.conversationId, plan.replyId, JSON.stringify(detail), status, at]);
      await tx.query(`UPDATE idk.conversations SET updated_at = $3 WHERE owner_id = $1 AND id = $2`,
        [plan.person.principal.id, plan.conversationId, at]);
    });
  }
}

function titleOf(row: DraftRow, template: IdkAskTemplate): string {
  return row.fields.find((field) => field.key === template.titleFieldKey)?.value.trim().slice(0, 240) ?? '';
}

/** Whether the shared latch is engaged. Read before any model call, mock or live, on every instance. */
export async function modelCallsLatched(tx: Queryable): Promise<boolean> {
  const latch = await tx.query<{ engaged: boolean }>(`SELECT engaged FROM idk.kill_switches WHERE name = 'model-calls'`);
  return latch.rows[0]?.engaged === true;
}

function failureOf(error: unknown): { code: string; message: string; retryable: boolean } {
  if (error instanceof TurnFailure) return { code: error.code, message: error.message, retryable: error.retryable };
  if (error instanceof ModelSpendLimitError) {
    return { code: 'spend_limit', message: "idk has reached this month's limit. You can still file your request in Basecamp the usual way.", retryable: false };
  }
  if (error instanceof ModelAccessError) {
    return { code: 'model_unavailable', message: 'idk cannot answer right now. You can still file your request in Basecamp the usual way.', retryable: false };
  }
  if (error instanceof ModelProviderError && (error.failure === 'rate_limited' || error.failure === 'overloaded')) {
    return { code: 'busy', message: 'idk is busy right now. Try again in a minute.', retryable: true };
  }
  return { code: 'unavailable', message: 'idk could not answer just now. Try again in a moment.', retryable: true };
}
