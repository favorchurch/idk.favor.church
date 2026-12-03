import { z } from 'zod';
import {
  draftContentFingerprint,
  evaluateSubmission,
  RequestDraftSchema,
  type RequestDraft,
  type SubmissionBlocker,
} from '../../domain/request-draft.js';
import { ModelAccessError, ModelProviderError, ModelSpendLimitError } from '../../model-gateway/errors.js';
import type { ModelInputPart } from '../../model-gateway/types.js';
import { jsonResponse, type RouteDefinition } from '../router.js';
import {
  ASK_ROCK_CONTRACT_VERSION,
  AskRockArtifactSchema,
  AskRockFieldEditSchema,
  AskRockReadinessSchema,
  AskRockSubmissionRequestSchema,
  AskRockTurnEventSchema,
  AskRockTurnRequestSchema,
  type AskRockArtifact,
  type AskRockReadiness,
  type AskRockTurnEvent,
} from './contract.js';
import type { AskRockDependencies, AskRockTemplate, AskRockViewer } from './dependencies.js';
import { presentDraft } from './present-draft.js';
import {
  DECLINE_TEXT,
  DRAFT_MAX_OUTPUT_TOKENS,
  DRAFT_PURPOSE,
  draftSystem,
  SCOPE_MAX_OUTPUT_TOKENS,
  SCOPE_PURPOSE,
  SCOPE_SYSTEM,
} from './prompts.js';

/** Conversations and drafts are kept for 30 days from their last change (ADR 0012: short retention). */
const RETENTION_SECONDS = 30 * 24 * 60 * 60;
/** A turn's outcome is kept for a day, long enough for any retry of it. */
const TURN_SECONDS = 24 * 60 * 60;
/**
 * How long a draft's lock can outlive a request that died holding it. Each holder only reads and
 * writes the draft (no model or filing call), so it is held for milliseconds.
 */
const DRAFT_LOCK_SECONDS = 30;

/** A draft lock held past half its lease: the holder writes nothing and the request is refused as busy. */
class DraftLockLapsed extends Error {}
/** Earlier turns sent to the model, newest last. Older ones are dropped, never summarised. */
const HISTORY_TURNS = 12;

const BASE = '/v1/ask-rock';

const ConversationSchema = z
  .object({
    owner: z.string().min(1),
    messages: z.array(z.object({ role: z.enum(['staff', 'ask-rock']), text: z.string() }).strict()),
    draftId: z.string().min(1).nullable(),
  })
  .strict();
type Conversation = z.infer<typeof ConversationSchema>;

const FilingSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('none') }).strict(),
  z.object({ state: z.literal('submitting'), idempotencyKey: z.string() }).strict(),
  z.object({ state: z.literal('unknown'), idempotencyKey: z.string() }).strict(),
  z
    .object({
      state: z.literal('submitted'),
      idempotencyKey: z.string(),
      receipt: z.object({ url: z.string(), destination: z.string(), submittedAt: z.string() }).strict(),
    })
    .strict(),
]);

const StoredDraftSchema = z
  .object({
    owner: z.string().min(1),
    conversationId: z.string().min(1),
    revision: z.number().int().nonnegative(),
    draft: RequestDraftSchema,
    filing: FilingSchema,
  })
  .strict();
type StoredDraft = z.infer<typeof StoredDraftSchema>;

const TurnRecordSchema = z.union([
  z.object({ state: z.literal('running') }).strict(),
  z.object({ state: z.literal('done'), events: z.array(AskRockTurnEventSchema) }).strict(),
]);

const ScopeAnswerSchema = z.object({ kind: z.enum(['in_scope', 'adjacent', 'other_team', 'unrelated']) });
const DraftAnswerSchema = z.object({
  reply: z.string().trim().min(1).max(4000),
  templateId: z.string().min(1).nullable(),
  fields: z.record(z.string(), z.string()).default({}),
  unknowns: z
    .array(z.object({ key: z.string().trim().min(1).max(80), question: z.string().trim().min(1).max(300) }))
    .max(20)
    .default([]),
});

const BLOCKER_MESSAGES: Record<SubmissionBlocker, string> = {
  'draft-invalid': 'This request cannot be read. Start a new one.',
  'acting-person-is-not-requester': 'Only the person who started this request can file it.',
  'template-source-changed': 'This template changed after you started. File this one by hand, or start again.',
  'unknowns-outstanding': 'There is still a question to answer before this can be filed.',
  'required-field-missing': 'Something required is still empty.',
  'attestation-not-stated-by-requester': 'A confirmation only you can give is still missing.',
  'not-confirmed': 'Review the request and confirm it first.',
  'confirmed-by-someone-else': 'Only the person who started this request can confirm it.',
  'confirmation-stale': 'This request changed after you reviewed it. Review it again.',
};

/** Parse a model's JSON answer, tolerating a fenced block. Returns null when it is not the expected shape. */
function parseModelJson<T>(text: string, schema: z.ZodType<T>): T | null {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    const parsed = schema.safeParse(JSON.parse(trimmed));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function sse(event: AskRockTurnEvent): string {
  return `event: ${event.event}\ndata: ${JSON.stringify(event.data)}\n\n`;
}

function streamOf(events: readonly AskRockTurnEvent[]): Response {
  return new Response(events.map(sse).join(''), {
    status: 200,
    headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' },
  });
}

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

/**
 * The Ask Rock routes of the wire contract (ADR 0016), on the dependencies a
 * deployment supplies. Every route identifies the caller first: `401` when not
 * signed in, `403` when they cannot see
 * internal Rock. A draft or conversation belonging to
 * someone else answers `404`, as if it did not exist.
 */
export function createAskRockRoutes(deps: AskRockDependencies): RouteDefinition[] {
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const cors = { allowedOrigin: deps.allowedOrigin };
  const store = deps.store;

  const conversationKey = (id: string) => `ask-rock:conversation:${id}`;
  const draftKey = (id: string) => `ask-rock:draft:${id}`;
  const turnKey = (person: string, clientTurnId: string) => `ask-rock:turn:${person}:${clientTurnId}`;
  const filingKey = (idempotencyKey: string) => `ask-rock:filing:${idempotencyKey}`;
  const draftLockKey = (id: string) => `ask-rock:draft-lock:${id}`;

  async function load<T>(key: string, schema: z.ZodType<T>): Promise<T | null> {
    const raw = await store.get(key);
    if (raw === null) return null;
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  }
  const save = (key: string, value: unknown, ttlSeconds = RETENTION_SECONDS) =>
    store.set(key, JSON.stringify(value), { ttlSeconds });

  /**
   * Run `change` holding the draft's lock, or report that another request holds it. Every writer of
   * an existing draft (a turn, an edit, a submission, a status check) re-reads the draft inside the
   * lock, so none can save a copy read before a submission and reopen a draft that was sent: that
   * would let it be filed twice.
   *
   * The store has no compare-and-swap, so this is a lease, not a fence. `change` calls `assertFresh`
   * just before each write and gives up once half the lease has gone, and the lock is released only
   * by the holder that took it. A holder stalled across its single write after that check could still
   * write late: closing that needs a conditional write in the store (recorded as an open decision,
   * and required before filing is switched on).
   */
  async function withDraftLock<T>(
    draftId: string,
    change: (assertFresh: () => void) => Promise<T>,
  ): Promise<{ held: true; value: T } | { held: false }> {
    const key = draftLockKey(draftId);
    const token = crypto.randomUUID();
    if (!(await store.setIfAbsent(key, token, { ttlSeconds: DRAFT_LOCK_SECONDS }))) return { held: false };
    const acquiredAt = Date.now();
    const assertFresh = () => {
      if (Date.now() - acquiredAt > (DRAFT_LOCK_SECONDS * 1000) / 2) throw new DraftLockLapsed();
    };
    try {
      return { held: true, value: await change(assertFresh) };
    } catch (error) {
      if (error instanceof DraftLockLapsed) return { held: false };
      throw error;
    } finally {
      // Release only our own lock, and never let a failed release undo the change it guarded:
      // an unreleased lock simply expires.
      try {
        if ((await store.get(key)) === token) await store.delete(key);
      } catch {
        // Expires on its own.
      }
    }
  }

  async function staffOnly(
    request: Request,
    then: (viewer: AskRockViewer) => Promise<Response>,
  ): Promise<Response> {
    const caller = await deps.identify(request);
    if (caller.kind === 'anonymous') return jsonResponse(401, { error: 'not_signed_in' });
    if (caller.kind === 'no_internal_access') return jsonResponse(403, { error: 'no_internal_access' });
    try {
      return await then(caller.viewer);
    } catch (error) {
      if (error instanceof TemplateGone) {
        return jsonResponse(422, { error: 'refused', message: BLOCKER_MESSAGES['template-source-changed'] });
      }
      throw error;
    }
  }

  async function templateById(id: string): Promise<AskRockTemplate | null> {
    return (await deps.templates.list()).find((template) => template.id === id) ?? null;
  }

  /** Thrown when a stored draft names a template the catalog no longer has. Answered as 422, not 500. */
  class TemplateGone extends Error {}

  async function artifactFor(stored: StoredDraft, viewer: AskRockViewer): Promise<AskRockArtifact> {
    const template = await templateById(stored.draft.template.id);
    if (template === null) {
      throw new TemplateGone();
    }
    const view = presentDraft(stored.draft, template, {
      actingRockPersonId: viewer.rockPersonId,
      actingDisplayName: viewer.displayName,
      destination: template.destination,
      revision: stored.revision,
    });
    const filing = stored.filing;
    let artifact: AskRockArtifact = view;
    if (filing.state === 'submitted') {
      artifact = {
        ...view,
        state: 'submitted',
        problem: null,
        receipt: {
          title: view.title === '' ? template.label : view.title,
          url: filing.receipt.url,
          destination: filing.receipt.destination,
          submittedAt: filing.receipt.submittedAt,
          verified: true,
        },
      };
    } else if (filing.state === 'submitting' || filing.state === 'unknown') {
      artifact = {
        ...view,
        state: 'action_required',
        problem: {
          code: 'filing-unconfirmed',
          message: "We couldn't confirm that Basecamp received this. Check its status before trying again.",
          action: 'check_status',
        },
      };
    }
    return AskRockArtifactSchema.parse(artifact);
  }

  /** Read a draft the viewer owns, or answer 404. */
  async function ownedDraft(draftId: string, viewer: AskRockViewer): Promise<StoredDraft | null> {
    const stored = await load(draftKey(draftId), StoredDraftSchema);
    return stored !== null && stored.owner === viewer.rockPersonId ? stored : null;
  }

  // Readiness ----------------------------------------------------------------

  async function readiness(viewer: AskRockViewer): Promise<Response> {
    const basecamp: AskRockReadiness['connectors']['basecamp'] =
      deps.filer === null
        ? { status: 'unavailable', detail: 'Filing to Basecamp is not set up here yet. You can still prepare a request.' }
        : await deps.filer.status(viewer);
    const conversation: AskRockReadiness['conversation'] =
      deps.gateway === null
        ? { status: 'unavailable', reason: 'Conversation is not switched on here yet.' }
        : deps.gateway.access.mode === 'mock'
          ? { status: 'available', reason: 'Preview: replies are scripted, not written by a model.' }
          : { status: 'available' };
    const body: AskRockReadiness = {
      contractVersion: ASK_ROCK_CONTRACT_VERSION,
      environment: deps.environment,
      viewer: { displayName: viewer.displayName },
      conversation,
      connectors: { basecamp },
      ownAgent: { status: 'unavailable', detail: 'Rock MCP has no request tools yet.' },
      history: { supported: false },
    };
    return jsonResponse(200, AskRockReadinessSchema.parse(body));
  }

  // Turns --------------------------------------------------------------------

  async function runTurn(
    viewer: AskRockViewer,
    turn: z.infer<typeof AskRockTurnRequestSchema>,
  ): Promise<AskRockTurnEvent[]> {
    const gateway = deps.gateway;
    const events: AskRockTurnEvent[] = [];
    const failed = (code: string, message: string, retryable: boolean) => {
      events.push({ event: 'turn.failed', data: { code, message, retryable } });
      return events;
    };
    if (gateway === null) {
      return failed('conversation_unavailable', 'Conversation is not switched on here yet.', false);
    }

    let conversationId: string;
    let conversation: Conversation;
    if (turn.conversationId !== null) {
      conversationId = turn.conversationId;
      const loaded = await load(conversationKey(conversationId), ConversationSchema);
      if (loaded === null || loaded.owner !== viewer.rockPersonId) {
        return failed('conversation_not_found', 'That conversation has ended. Start a new request.', false);
      }
      conversation = loaded;
    } else {
      conversationId = newId();
      conversation = { owner: viewer.rockPersonId, messages: [], draftId: null };
    }
    events.push({ event: 'turn.started', data: { conversationId } });

    const history: ModelInputPart[] = conversation.messages.slice(-HISTORY_TURNS * 2).map((message) => ({
      role: 'untrusted-record',
      text: `${message.role === 'staff' ? 'Earlier, the staff member said' : 'Earlier, Ask Rock replied'}: ${message.text}`,
    }));
    const current: ModelInputPart = { role: 'staff', text: turn.message };

    try {
      events.push({ event: 'activity', data: { id: 'scope', label: 'Checked this is a request to Tech', status: 'running' } });
      const scopeResult = await gateway.complete({
        purpose: SCOPE_PURPOSE,
        model: deps.model,
        system: SCOPE_SYSTEM,
        input: [...history, current],
        maxOutputTokens: SCOPE_MAX_OUTPUT_TOKENS,
      });
      const scope = parseModelJson(scopeResult.text, ScopeAnswerSchema);
      if (scope === null) {
        events.push({ event: 'activity', data: { id: 'scope', label: 'Checked this is a request to Tech', status: 'failed' } });
        return failed('reply_unreadable', 'Ask Rock could not read its own answer. Try again.', true);
      }
      events.push({ event: 'activity', data: { id: 'scope', label: 'Checked this is a request to Tech', status: 'done' } });

      let reply: string;
      if (scope.kind === 'other_team' || scope.kind === 'unrelated') {
        reply = DECLINE_TEXT[scope.kind];
        events.push({ event: 'message.delta', data: { text: reply } });
        events.push({ event: 'scope', data: { kind: scope.kind } });
      } else {
        events.push({ event: 'activity', data: { id: 'templates', label: 'Read the request templates', status: 'running' } });
        const templates = await deps.templates.list();
        events.push({ event: 'activity', data: { id: 'templates', label: 'Read the request templates', status: 'done' } });

        const existing = conversation.draftId === null ? null : await ownedDraft(conversation.draftId, viewer);
        const draftContext: ModelInputPart[] =
          existing === null
            ? []
            : [
                {
                  role: 'untrusted-record',
                  text: `The current draft: ${JSON.stringify({
                    templateId: existing.draft.template.id,
                    fields: Object.fromEntries(existing.draft.fields.map((field) => [field.key, field.value])),
                    openQuestions: existing.draft.unknowns,
                  })}`,
                },
              ];

        const draftResult = await gateway.complete({
          purpose: DRAFT_PURPOSE,
          model: deps.model,
          system: draftSystem(templates),
          input: [...history, ...draftContext, current],
          maxOutputTokens: DRAFT_MAX_OUTPUT_TOKENS,
        });
        const answer = parseModelJson(draftResult.text, DraftAnswerSchema);
        if (answer === null) {
          return failed('reply_unreadable', 'Ask Rock could not read its own answer. Try again.', true);
        }
        reply = answer.reply;

        const template = answer.templateId === null ? null : (templates.find((t) => t.id === answer.templateId) ?? null);
        // A draft that was ever sent (submitting, submitted, or unknown) is never reworked: an unknown
        // filing may exist in Basecamp, and reworking it would let it be filed again.
        if (template !== null && existing === null) {
          const stored = mergeDraft(null, template, answer, viewer, conversationId);
          await save(draftKey(stored.draft.draftId), stored);
          conversation.draftId = stored.draft.draftId;
          events.push({ event: 'artifact.updated', data: { artifact: await artifactFor(stored, viewer) } });
        } else if (template !== null && existing !== null && existing.filing.state === 'none') {
          // The draft was read before the model call. Re-read it under the lock: if it was submitted
          // meanwhile it is left alone, and an edit made meanwhile is kept, because the answer is
          // merged into the latest copy.
          const merged = await withDraftLock(existing.draft.draftId, async (assertFresh) => {
            const latest = await ownedDraft(existing.draft.draftId, viewer);
            if (latest === null || latest.filing.state !== 'none') return null;
            const stored = mergeDraft(latest, template, answer, viewer, conversationId);
            assertFresh();
            await save(draftKey(stored.draft.draftId), stored);
            return stored;
          });
          if (!merged.held) {
            return failed('draft_busy', 'Your request was being changed at the same moment. Send your message again.', true);
          }
          if (merged.value !== null) {
            // A template switch starts a new draft, and the conversation follows it.
            conversation.draftId = merged.value.draft.draftId;
            events.push({ event: 'artifact.updated', data: { artifact: await artifactFor(merged.value, viewer) } });
          }
        }
        events.push({ event: 'message.delta', data: { text: reply } });
      }

      conversation.messages.push({ role: 'staff', text: turn.message }, { role: 'ask-rock', text: reply });
      await save(conversationKey(conversationId), conversation);
      events.push({ event: 'turn.completed', data: {} });
      return events;
    } catch (error) {
      if (error instanceof ModelSpendLimitError) {
        return failed(
          'spend_limit',
          "Ask Rock has reached this month's limit. You can still file your request in Basecamp the usual way.",
          false,
        );
      }
      if (error instanceof ModelAccessError) {
        // The gateway refused before calling (for example an unarmed or wiped usage ledger). Retrying
        // cannot help until someone fixes it, so say so and point to the usual way.
        return failed(
          'model_unavailable',
          'Ask Rock is switched off for now. You can still file your request in Basecamp the usual way.',
          false,
        );
      }
      if (error instanceof ModelProviderError && (error.failure === 'rate_limited' || error.failure === 'overloaded')) {
        // Said plainly, so a rate-limit hit is visible to the person it happened to.
        return failed('busy', 'Ask Rock is busy right now. Try again in a minute.', true);
      }
      return failed('unavailable', 'Ask Rock could not answer just now. Try again in a moment.', true);
    }
  }

  function mergeDraft(
    existing: StoredDraft | null,
    template: AskRockTemplate,
    answer: z.infer<typeof DraftAnswerSchema>,
    viewer: AskRockViewer,
    conversationId: string,
  ): StoredDraft {
    const sameTemplate = existing !== null && existing.draft.template.id === template.id;
    const base: RequestDraft = sameTemplate
      ? existing.draft
      : {
          schemaVersion: 1,
          draftId: newId(),
          template: { id: template.id, version: template.version, sourceFingerprint: template.currentSourceFingerprint },
          requester: { rockPersonId: viewer.rockPersonId },
          fields: [],
          unknowns: [],
          approvalsNeeded: [],
          attachments: [],
          confirmation: null,
        };
    const fields = new Map(base.fields.map((field) => [field.key, field]));
    for (const field of template.fields) {
      const value = answer.fields[field.key]?.trim();
      // A model never states an attestation, and never overwrites what the requester wrote themselves.
      if (value === undefined || value === '' || field.kind === 'attestation') continue;
      if (fields.get(field.key)?.provenance === 'requester-stated') continue;
      fields.set(field.key, { key: field.key, value: value.slice(0, 6000), provenance: 'model-suggested' });
    }
    const templateKeys = new Set(template.fields.map((field) => field.key));
    const draft: RequestDraft = {
      ...base,
      fields: template.fields.flatMap((field) => {
        const held = fields.get(field.key);
        return held === undefined ? [] : [held];
      }),
      unknowns: answer.unknowns.filter((unknown) => templateKeys.has(unknown.key)),
      confirmation: null,
    };
    return {
      owner: viewer.rockPersonId,
      conversationId,
      revision: sameTemplate ? existing.revision + 1 : 1,
      draft,
      filing: { state: 'none' },
    };
  }

  async function turns(request: Request, viewer: AskRockViewer): Promise<Response> {
    const parsed = AskRockTurnRequestSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      return jsonResponse(400, { error: 'invalid_request', message: 'That message could not be read.' });
    }
    const key = turnKey(viewer.rockPersonId, parsed.data.clientTurnId);
    const claimed = await store.setIfAbsent(key, JSON.stringify({ state: 'running' }), { ttlSeconds: TURN_SECONDS });
    if (!claimed) {
      // A retry of a turn the service already received is answered once: with what that turn said.
      const previous = await load(key, TurnRecordSchema);
      if (previous?.state === 'done') return streamOf(previous.events);
      return streamOf([
        {
          event: 'turn.failed',
          data: { code: 'turn_in_progress', message: 'Ask Rock is still answering that. Try again in a moment.', retryable: true },
        },
      ]);
    }
    let events: AskRockTurnEvent[];
    try {
      events = await runTurn(viewer, parsed.data);
      const last = events.at(-1);
      if (last?.event === 'turn.failed' && last.data.retryable) {
        // Nothing to replay: let the same clientTurnId try again.
        await store.delete(key);
      } else {
        await save(key, { state: 'done', events }, TURN_SECONDS);
      }
    } catch (error) {
      // Never leave the turn claimed as running: a retry would be refused for a day.
      await store.delete(key).catch(() => undefined);
      throw error;
    }
    return streamOf(events);
  }

  // Drafts -------------------------------------------------------------------

  async function readDraft(viewer: AskRockViewer, draftId: string): Promise<Response> {
    let stored = await ownedDraft(draftId, viewer);
    if (stored === null) return jsonResponse(404, { error: 'not_found' });
    // An unclear filing is resolved only by asking the request system, never by guessing. Only
    // `unknown`: a `submitting` draft may have a filing call still running in another request, and
    // reopening it then would let a second submit file again. Refiling after `unknown` reuses the same
    // idempotency key, which the filer turns into the same record.
    if (stored.filing.state === 'unknown' && deps.filer !== null) {
      const idempotencyKey = stored.filing.idempotencyKey;
      try {
        const receipt = await deps.filer.find(idempotencyKey, viewer);
        const settled = await withDraftLock(draftId, async (assertFresh) => {
          const latest = await ownedDraft(draftId, viewer);
          // Settle only the unclear filing this read asked about. If another read settled it and the
          // draft was edited or submitted since, this answer is stale and changes nothing.
          if (latest === null || latest.filing.state !== 'unknown' || latest.filing.idempotencyKey !== idempotencyKey) {
            return latest;
          }
          const next: StoredDraft =
            receipt === null ? { ...latest, filing: { state: 'none' } } : { ...latest, filing: { state: 'submitted', idempotencyKey, receipt } };
          assertFresh();
          await save(draftKey(draftId), next);
          if (receipt === null) await store.delete(filingKey(idempotencyKey));
          return next;
        });
        if (settled.held && settled.value !== null) stored = settled.value;
      } catch {
        // Still unknown. The page keeps offering "Check status".
      }
    }
    return jsonResponse(200, { artifact: await artifactFor(stored, viewer) });
  }

  async function editField(request: Request, viewer: AskRockViewer, draftId: string, key: string): Promise<Response> {
    const parsed = AskRockFieldEditSchema.safeParse(await readJson(request));
    if (!parsed.success) return jsonResponse(400, { error: 'invalid_request', message: 'That edit could not be read.' });
    const edited = await withDraftLock(draftId, (assertFresh) => applyEdit(viewer, draftId, key, parsed.data, assertFresh));
    if (!edited.held) {
      return jsonResponse(409, { error: 'conflict', message: 'This request was being changed at the same moment. Try again.' });
    }
    return edited.value;
  }

  async function applyEdit(
    viewer: AskRockViewer,
    draftId: string,
    key: string,
    edit: { value: string; baseRevision: number },
    assertFresh: () => void,
  ): Promise<Response> {
    const stored = await ownedDraft(draftId, viewer);
    if (stored === null) return jsonResponse(404, { error: 'not_found' });
    if (stored.filing.state !== 'none') {
      return jsonResponse(409, { error: 'conflict', message: 'This request has already been sent to Basecamp.' });
    }
    if (edit.baseRevision !== stored.revision) {
      return jsonResponse(412, { error: 'stale', message: 'This request changed while you were editing.' });
    }
    const template = await templateById(stored.draft.template.id);
    const field = template?.fields.find((candidate) => candidate.key === key);
    if (field === undefined || field.kind === 'attestation') {
      return jsonResponse(422, { error: 'not_editable', message: 'That part of the request cannot be edited here.' });
    }
    const value = edit.value.trim();
    const others = stored.draft.fields.filter((candidate) => candidate.key !== key);
    const order = template?.fields.map((candidate) => candidate.key) ?? [];
    const fields = value === '' ? others : [...others, { key, value, provenance: 'requester-stated' as const }];
    fields.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
    const next: StoredDraft = {
      ...stored,
      revision: stored.revision + 1,
      draft: {
        ...stored.draft,
        fields,
        unknowns: stored.draft.unknowns.filter((unknown) => unknown.key !== key || value === ''),
        confirmation: null,
      },
    };
    assertFresh();
    await save(draftKey(draftId), next);
    return jsonResponse(200, { artifact: await artifactFor(next, viewer) });
  }

  async function submit(request: Request, viewer: AskRockViewer, draftId: string): Promise<Response> {
    const parsed = AskRockSubmissionRequestSchema.safeParse(await readJson(request));
    if (!parsed.success) return jsonResponse(400, { error: 'invalid_request', message: 'That confirmation could not be read.' });
    const claimed = await withDraftLock(draftId, (assertFresh) =>
      claimFiling(viewer, draftId, parsed.data.confirmedContentFingerprint, assertFresh),
    );
    if (!claimed.held) {
      return jsonResponse(409, { error: 'refused', message: 'This request was being changed at the same moment. Look at it again, then send it.' });
    }
    if (claimed.value.kind === 'answer') return claimed.value.response;
    const { filer, submitting, confirmed, idempotencyKey, title } = claimed.value;
    let next: StoredDraft;
    try {
      const receipt = await filer.file({ idempotencyKey, draft: confirmed, title, viewer });
      next = { ...submitting, filing: { state: 'submitted', idempotencyKey, receipt } };
    } catch {
      next = { ...submitting, filing: { state: 'unknown', idempotencyKey } };
    }
    await save(draftKey(draftId), next);
    return jsonResponse(200, { artifact: await artifactFor(next, viewer) });
  }

  /**
   * Under the draft's lock: check the confirmation, claim the filing and mark the draft `submitting`.
   * The filing call itself runs after the lock is released; nothing reopens a `submitting` draft.
   */
  async function claimFiling(
    viewer: AskRockViewer,
    draftId: string,
    confirmedContentFingerprint: string,
    assertFresh: () => void,
  ): Promise<
    | { kind: 'answer'; response: Response }
    | {
        kind: 'file';
        filer: NonNullable<AskRockDependencies['filer']>;
        submitting: StoredDraft;
        confirmed: RequestDraft;
        idempotencyKey: string;
        title: string;
      }
  > {
    const answer = (response: Response) => ({ kind: 'answer' as const, response });
    const stored = await ownedDraft(draftId, viewer);
    if (stored === null) return answer(jsonResponse(404, { error: 'not_found' }));
    if (stored.filing.state === 'submitted' || stored.filing.state === 'submitting' || stored.filing.state === 'unknown') {
      // Already sent once: answer with where it stands, and never file again.
      return answer(jsonResponse(200, { artifact: await artifactFor(stored, viewer) }));
    }
    const template = await templateById(stored.draft.template.id);
    if (template === null) {
      return answer(jsonResponse(422, { error: 'refused', message: BLOCKER_MESSAGES['template-source-changed'] }));
    }
    const current = draftContentFingerprint(stored.draft);
    if (confirmedContentFingerprint !== current) {
      return answer(jsonResponse(409, { error: 'refused', message: BLOCKER_MESSAGES['confirmation-stale'] }));
    }
    const confirmed: RequestDraft = {
      ...stored.draft,
      confirmation: { byRockPersonId: viewer.rockPersonId, contentFingerprint: current, at: new Date(now()).toISOString() },
    };
    const decision = evaluateSubmission(confirmed, {
      actingRockPersonId: viewer.rockPersonId,
      currentTemplateSourceFingerprint: template.currentSourceFingerprint,
      requiredFieldKeys: template.fields.filter((field) => field.required).map((field) => field.key),
      attestationFieldKeys: template.fields.filter((field) => field.kind === 'attestation').map((field) => field.key),
    });
    if (!decision.allowed) {
      const first = decision.blockers[0] ?? 'draft-invalid';
      return answer(jsonResponse(422, { error: 'refused', message: BLOCKER_MESSAGES[first] }));
    }
    if (template.destination === null || !template.destination.verified) {
      return answer(jsonResponse(422, { error: 'refused', message: 'Where this request goes is not set up yet, so it cannot be filed here.' }));
    }
    if (deps.filer === null) {
      return answer(jsonResponse(422, {
        error: 'refused',
        message: 'Filing to Basecamp is not set up here yet. Nothing was filed.',
      }));
    }

    const { idempotencyKey } = decision;
    assertFresh();
    const won = await store.setIfAbsent(filingKey(idempotencyKey), 'submitting', { ttlSeconds: RETENTION_SECONDS });
    if (!won) {
      const latest = (await ownedDraft(draftId, viewer)) ?? stored;
      return answer(jsonResponse(200, { artifact: await artifactFor(latest, viewer) }));
    }
    const submitting: StoredDraft = { ...stored, draft: confirmed, filing: { state: 'submitting', idempotencyKey } };
    assertFresh();
    await save(draftKey(draftId), submitting);
    const title = confirmed.fields.find((field) => field.key === template.titleFieldKey)?.value ?? template.label;
    return { kind: 'file', filer: deps.filer, submitting, confirmed, idempotencyKey, title };
  }

  return [
    {
      pattern: `${BASE}/readiness`,
      cors,
      methods: { GET: (request) => staffOnly(request, readiness) },
    },
    {
      pattern: `${BASE}/turns`,
      cors,
      methods: { POST: (request) => staffOnly(request, (viewer) => turns(request, viewer)) },
    },
    {
      pattern: `${BASE}/drafts/:draftId`,
      cors,
      methods: { GET: (request, params) => staffOnly(request, (viewer) => readDraft(viewer, params['draftId'] ?? '')) },
    },
    {
      pattern: `${BASE}/drafts/:draftId/fields/:key`,
      cors,
      methods: {
        PATCH: (request, params) =>
          staffOnly(request, (viewer) => editField(request, viewer, params['draftId'] ?? '', params['key'] ?? '')),
      },
    },
    {
      pattern: `${BASE}/drafts/:draftId/submissions`,
      cors,
      methods: { POST: (request, params) => staffOnly(request, (viewer) => submit(request, viewer, params['draftId'] ?? '')) },
    },
  ];
}
