import { createHash } from 'node:crypto';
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
import { StateStoreUnavailableError, type ConditionalChange } from '../../ports/state-store.js';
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
 * A filing still `submitting` after this long was abandoned by a request that died: no function
 * runs this long. Reading the draft then asks the request system, by the filing's idempotency
 * key, whether it arrived (ADR 0001: Basecamp is the record).
 */
const STUCK_SUBMITTING_MS = 15 * 60 * 1000;
/**
 * How long a running turn holds its client turn id. Short, so a claim a crashed or cut-off
 * request could not release (a storage outage, a killed instance) lapses within minutes. If a
 * retry ever overlaps a turn still running, the conversation's conditional write lets only one
 * of them land.
 */
const RUNNING_TURN_SECONDS = 5 * 60;
const STORAGE_UNAVAILABLE =
  "Ask Rock can't reach its storage right now. Try again in a minute. You can still file your request in Basecamp the usual way.";
const SIGN_IN_UNAVAILABLE =
  "Ask Rock can't check your sign-in right now. Try again in a minute. You can still file your request in Basecamp the usual way.";
/** Earlier turns sent to the model, newest last. Older ones are dropped, never summarised. */
const HISTORY_TURNS = 12;
const SENT_NOTE =
  'The request drafted earlier in this conversation has already been sent and can no longer change. Say so plainly, and if the staff member wants something new or different, tell them to start a new request.';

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
  z.object({ state: z.literal('submitting'), idempotencyKey: z.string(), since: z.string().optional() }).strict(),
  z.object({ state: z.literal('unknown'), idempotencyKey: z.string(), since: z.string().optional() }).strict(),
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
  // `token` names the run holding the claim; only that run may complete or release it.
  // `request` is a digest of what the turn was sent (absent in records written before it existed).
  z.object({ state: z.literal('running'), token: z.string().optional(), request: z.string().optional() }).strict(),
  z.object({ state: z.literal('done'), events: z.array(AskRockTurnEventSchema), request: z.string().optional() }).strict(),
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

/** Said in place of the model's reply when the draft it changed was sent, or ended, while it was
 *  answering: the reply would describe changes that are never saved. */
const DRAFT_GONE_REPLY =
  'That request was sent or closed while I was answering, so nothing in it changed. If you need something new or different, start a new request.';

/** A sent request whose template has since been retired: it was sent, and nothing more is needed. */
const SENT_BUT_TEMPLATE_GONE =
  'This request was already sent. Its form has since been retired, so idk can’t show it here any more. Nothing more needs sending.';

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

/** A stored record that is not JSON reads as no record: a damaged value is never a crash. */
function storedJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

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

  async function load<T>(key: string, schema: z.ZodType<T>): Promise<T | null> {
    const raw = await store.get(key);
    if (raw === null) return null;
    const parsed = schema.safeParse(storedJson(raw));
    return parsed.success ? parsed.data : null;
  }

  /**
   * The fence: write `next` only if the key still holds exactly `raw`, the value this request read
   * (`null`: still absent). A writer working from a stale copy loses instead of overwriting.
   */
  const saveIfUnchanged = (key: string, raw: string | null, next: unknown, ttlSeconds = RETENTION_SECONDS) =>
    store.applyIfUnchanged({ expect: [{ key, value: raw }], write: [{ key, value: JSON.stringify(next), ttlSeconds }] });

  async function staffOnly(
    request: Request,
    then: (viewer: AskRockViewer) => Promise<Response>,
  ): Promise<Response> {
    let caller: Awaited<ReturnType<typeof deps.identify>>;
    try {
      caller = await deps.identify(request);
    } catch (error) {
      // Who is asking could not be checked (storage, or Rock, not answering): said as an outage,
      // with this route's own headers, never as a crash the page cannot read.
      if (error instanceof StateStoreUnavailableError) {
        return jsonResponse(503, { error: 'storage_unavailable', message: STORAGE_UNAVAILABLE });
      }
      return jsonResponse(503, { error: 'unavailable', message: SIGN_IN_UNAVAILABLE });
    }
    if (caller.kind === 'anonymous') return jsonResponse(401, { error: 'not_signed_in' });
    if (caller.kind === 'no_internal_access') return jsonResponse(403, { error: 'no_internal_access' });
    try {
      return await then(caller.viewer);
    } catch (error) {
      if (error instanceof StateStoreUnavailableError) {
        return jsonResponse(503, { error: 'storage_unavailable', message: STORAGE_UNAVAILABLE });
      }
      if (error instanceof TemplateGone) {
        // A request already sent must never be answered with "file this one by hand": that would
        // make a second request. Its own template having gone changes nothing about what was sent.
        if (error.sent) return jsonResponse(409, { error: 'refused', message: SENT_BUT_TEMPLATE_GONE });
        return jsonResponse(422, { error: 'refused', message: BLOCKER_MESSAGES['template-source-changed'] });
      }
      throw error;
    }
  }

  async function templateById(id: string): Promise<AskRockTemplate | null> {
    return (await deps.templates.list()).find((template) => template.id === id) ?? null;
  }

  /** Thrown when a stored draft names a template the catalog no longer has. Answered as 422, not 500. */
  class TemplateGone extends Error {
    constructor(readonly sent: boolean) {
      super('The template is no longer in the catalog.');
    }
  }

  async function artifactFor(stored: StoredDraft, viewer: AskRockViewer): Promise<AskRockArtifact> {
    const template = await templateById(stored.draft.template.id);
    if (template === null) {
      throw new TemplateGone(stored.filing.state !== 'none');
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
    return (await ownedDraftRaw(draftId, viewer))?.stored ?? null;
  }

  /** The same, with the exact stored value, which a later conditional write expects to find unchanged. */
  async function ownedDraftRaw(draftId: string, viewer: AskRockViewer): Promise<{ stored: StoredDraft; raw: string } | null> {
    const raw = await store.get(draftKey(draftId));
    if (raw === null) return null;
    const parsed = StoredDraftSchema.safeParse(storedJson(raw));
    return parsed.success && parsed.data.owner === viewer.rockPersonId ? { stored: parsed.data, raw } : null;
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

  /**
   * `claim` is this run's hold on the client turn id, exactly as written. The turn's outcome is
   * committed only while the claim is still this run's, together with the record a retry replays.
   */
  async function runTurn(
    viewer: AskRockViewer,
    turn: z.infer<typeof AskRockTurnRequestSchema>,
    claim: { key: string; raw: string; request: string },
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
    // The conversation exactly as read: it is saved at the end only if no other turn changed it meanwhile.
    let conversationRaw: string | null = null;
    if (turn.conversationId !== null) {
      conversationId = turn.conversationId;
      conversationRaw = await store.get(conversationKey(conversationId));
      const parsed = conversationRaw === null ? null : ConversationSchema.safeParse(storedJson(conversationRaw));
      if (parsed === null || !parsed.success || parsed.data.owner !== viewer.rockPersonId) {
        return failed('conversation_not_found', 'That conversation has ended. Start a new request.', false);
      }
      conversation = parsed.data;
      // Its request is gone (it lapsed on its own clock, or can no longer be read): the conversation
      // has ended with it. Starting another request here could send a second one from one conversation.
      if (conversation.draftId !== null && (await ownedDraftRaw(conversation.draftId, viewer)) === null) {
        return failed('conversation_not_found', 'That conversation has ended. Start a new request.', false);
      }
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
        thinking: 'off',
      });
      const scope = parseModelJson(scopeResult.text, ScopeAnswerSchema);
      if (scope === null) {
        events.push({ event: 'activity', data: { id: 'scope', label: 'Checked this is a request to Tech', status: 'failed' } });
        return failed('reply_unreadable', 'Ask Rock could not read its own answer. Try again.', true);
      }
      events.push({ event: 'activity', data: { id: 'scope', label: 'Checked this is a request to Tech', status: 'done' } });

      let reply: string;
      let declined: Extract<AskRockTurnEvent, { event: 'scope' }> | null = null;
      let draftUpdate: {
        template: AskRockTemplate;
        answer: z.infer<typeof DraftAnswerSchema>;
        existingId: string | null;
        existingRaw: string | null;
      } | null = null;
      if (scope.kind === 'other_team' || scope.kind === 'unrelated') {
        declined = { event: 'scope', data: { kind: scope.kind } };
        reply = DECLINE_TEXT[scope.kind];
      } else {
        events.push({ event: 'activity', data: { id: 'templates', label: 'Read the request templates', status: 'running' } });
        const templates = await deps.templates.list();
        events.push({ event: 'activity', data: { id: 'templates', label: 'Read the request templates', status: 'done' } });

        // Read with its exact value: a template switch later requires the draft unchanged since this
        // read, the one the model saw.
        const drafted = conversation.draftId === null ? null : await ownedDraftRaw(conversation.draftId, viewer);
        // A draft that was already sent is never reworked (see below). The model is told so instead of
        // being shown it as the current draft, which would have it describe changes that are never saved.
        const sent = drafted !== null && drafted.stored.filing.state !== 'none';
        const existingRead = sent ? null : drafted;
        const existing = existingRead?.stored ?? null;
        const draftContext: ModelInputPart[] = sent
          ? [{ role: 'untrusted-record', text: SENT_NOTE }]
          : existing === null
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
          thinking: 'off',
        });
        const answer = parseModelJson(draftResult.text, DraftAnswerSchema);
        if (answer === null) {
          return failed('reply_unreadable', 'Ask Rock could not read its own answer. Try again.', true);
        }
        reply = answer.reply;

        const template = answer.templateId === null ? null : (templates.find((t) => t.id === answer.templateId) ?? null);
        // Nothing is drafted over a sent request, and no second draft is started from it: one built
        // from the same conversation could file the same request twice.
        if (template !== null && !sent) {
          draftUpdate = { template, answer, existingId: existing?.draft.draftId ?? null, existingRaw: existingRead?.raw ?? null };
        }
      }

      conversation.messages.push({ role: 'staff', text: turn.message }, { role: 'ask-rock', text: reply });
      // Only the last turns are ever read back, so only those are kept.
      conversation.messages = conversation.messages.slice(-HISTORY_TURNS * 2);

      // The turn's whole outcome is written in one conditional change at the end: the draft, the
      // conversation, and the record a retry of this turn replays. Only if this run still holds the
      // turn's claim, the conversation is exactly as this turn read it, and the draft as just read.
      // A turn that loses leaves nothing of itself behind.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const change: { expect: ConditionalChange['expect'][number][]; write: ConditionalChange['write'][number][] } = {
          expect: [
            { key: claim.key, value: claim.raw },
            { key: conversationKey(conversationId), value: conversationRaw },
          ],
          write: [],
        };
        let next: StoredDraft | null = null;
        if (draftUpdate !== null && draftUpdate.existingId === null) {
          // A new draft under a fresh id: written only if that id is still free.
          next = mergeDraft(null, draftUpdate.template, draftUpdate.answer, viewer, conversationId);
          change.expect.push({ key: draftKey(next.draft.draftId), value: null });
        } else if (draftUpdate !== null && draftUpdate.existingId !== null) {
          const latest = await ownedDraftRaw(draftUpdate.existingId, viewer);
          // A draft that was ever sent (submitting, submitted, or unknown) is never reworked: an
          // unknown filing may exist in Basecamp, and reworking it would let it be filed again.
          if (latest !== null && latest.stored.filing.state === 'none') {
            next = mergeDraft(latest.stored, draftUpdate.template, draftUpdate.answer, viewer, conversationId);
            if (next.draft.draftId === latest.stored.draft.draftId) {
              // The same draft: merged into the latest copy, so an edit made meanwhile is kept.
              change.expect.push({ key: draftKey(latest.stored.draft.draftId), value: latest.raw });
            } else {
              // A template switch: the old draft must be exactly what the model saw. One changed
              // meanwhile (edited, or submitted) is never replaced by a new draft.
              change.expect.push(
                { key: draftKey(latest.stored.draft.draftId), value: draftUpdate.existingRaw },
                { key: draftKey(next.draft.draftId), value: null },
              );
            }
          }
        }
        // The draft this turn changed was sent or ended meanwhile: nothing is saved to it, so the
        // reply must not say it was changed.
        const gone = draftUpdate !== null && draftUpdate.existingId !== null && next === null;
        const said = gone ? DRAFT_GONE_REPLY : reply;
        const told: Conversation = gone
          ? { ...conversation, messages: conversation.messages.map((m, i, all) => (i === all.length - 1 ? { ...m, text: said } : m)) }
          : conversation;
        // A template switch starts a new draft, and the conversation follows it.
        const saved: Conversation = next === null ? told : { ...told, draftId: next.draft.draftId };
        // Everything the page is told is prepared before the commit, so nothing can fail after it.
        const outcome: AskRockTurnEvent[] = [...events];
        if (next !== null) outcome.push({ event: 'artifact.updated', data: { artifact: await artifactFor(next, viewer) } });
        outcome.push({ event: 'message.delta', data: { text: said } });
        if (declined !== null) outcome.push(declined);
        outcome.push({ event: 'turn.completed', data: {} });
        if (next !== null) {
          change.write.push({ key: draftKey(next.draft.draftId), value: JSON.stringify(next), ttlSeconds: RETENTION_SECONDS });
        }
        change.write.push(
          { key: conversationKey(conversationId), value: JSON.stringify(saved), ttlSeconds: RETENTION_SECONDS },
          { key: claim.key, value: JSON.stringify({ state: 'done', events: outcome, request: claim.request }), ttlSeconds: TURN_SECONDS },
        );
        if (await store.applyIfUnchanged(change)) return outcome;
        // Lost. Another run of this same turn took over its claim; or another turn answered in this
        // conversation; or only the draft changed (an edit, a submission), and the merge is retried.
        if ((await store.get(claim.key)) !== claim.raw) {
          return failed('turn_in_progress', 'Ask Rock is still answering that. Try again in a moment.', true);
        }
        if ((await store.get(conversationKey(conversationId))) !== conversationRaw) {
          return failed(
            'conversation_busy',
            'Another message in this conversation was answered at the same moment. Send yours again.',
            true,
          );
        }
      }
      return failed('draft_busy', 'Your request was being changed at the same moment. Send your message again.', true);
    } catch (error) {
      if (error instanceof StateStoreUnavailableError) {
        return failed('storage_unavailable', STORAGE_UNAVAILABLE, true);
      }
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
      // A question about a field the requester has since answered themselves is not asked again:
      // the model's answer may have been written before their edit.
      unknowns: answer.unknowns.filter((unknown) => templateKeys.has(unknown.key) && fields.get(unknown.key)?.provenance !== 'requester-stated'),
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
    const requestDigest = createHash('sha256')
      .update(JSON.stringify([parsed.data.conversationId, parsed.data.message]))
      .digest('base64url');
    const claimRaw = JSON.stringify({ state: 'running', token: newId(), request: requestDigest });
    let claimed: boolean;
    try {
      claimed = await store.setIfAbsent(key, claimRaw, { ttlSeconds: RUNNING_TURN_SECONDS });
    } catch (error) {
      // A claim that timed out may still have been stored. Its token is this run's alone, so read
      // it back: if it is there, the claim is this run's, and the turn goes on rather than being
      // told it is "still answering" until the claim lapses.
      const stored = await store.get(key).catch(() => null);
      if (stored !== claimRaw) throw error;
      claimed = true;
    }
    if (!claimed) {
      // A retry of a turn the service already received is answered once: with what that turn said.
      const previous = await load(key, TurnRecordSchema);
      if (previous?.request !== undefined && previous.request !== requestDigest) {
        // The same turn id with a different message is not a retry: replaying the other answer, or
        // telling it to wait, would pass that answer off as this message's.
        return streamOf([
          {
            event: 'turn.failed',
            data: { code: 'turn_id_reused', message: 'That message could not be matched to its reply. Send it again.', retryable: false },
          },
        ]);
      }
      if (previous?.state === 'done') return streamOf(previous.events);
      return streamOf([
        {
          event: 'turn.failed',
          data: { code: 'turn_in_progress', message: 'Ask Rock is still answering that. Try again in a moment.', retryable: true },
        },
      ]);
    }
    // Only while the claim is still this run's: a run that outlived its claim never touches the
    // claim of the run that took over. If the store is down this fails too, and the claim lapses.
    const settle = (value: string | null) =>
      store
        .applyIfUnchanged({
          expect: [{ key, value: claimRaw }],
          write: [value === null ? { key, value: null } : { key, value, ttlSeconds: TURN_SECONDS }],
        })
        .catch(() => false);
    let events: AskRockTurnEvent[];
    try {
      events = await runTurn(viewer, parsed.data, { key, raw: claimRaw, request: requestDigest });
    } catch (error) {
      // Never leave the turn claimed as running: a retry would be refused until the claim lapses.
      await settle(null);
      throw error;
    }
    const last = events.at(-1);
    if (last?.event === 'turn.failed') {
      // A retryable failure has nothing to replay: the same clientTurnId may try again. A final one is
      // answered the same way to every retry. A completed turn recorded itself with its outcome.
      await settle(last.data.retryable ? null : JSON.stringify({ state: 'done', events, request: requestDigest }));
    }
    return streamOf(events);
  }

  // Drafts -------------------------------------------------------------------

  async function readDraft(viewer: AskRockViewer, draftId: string): Promise<Response> {
    const found = await ownedDraftRaw(draftId, viewer);
    if (found === null) return jsonResponse(404, { error: 'not_found' });
    let stored = found.stored;
    // An unclear filing is resolved only by asking the request system, never by guessing: an
    // `unknown` one, or a `submitting` one abandoned longer than any request can run. A
    // `submitting` draft younger than that may have a filing call still running, and reopening it
    // then would let a second submit file again. Refiling after this reuses the same idempotency
    // key, which the filer turns into the same record.
    const filing = stored.filing;
    const abandoned =
      filing.state === 'submitting' && filing.since !== undefined && now() - Date.parse(filing.since) > STUCK_SUBMITTING_MS;
    if ((filing.state === 'unknown' || abandoned) && deps.filer !== null) {
      const idempotencyKey = filing.idempotencyKey;
      let receipt: Awaited<ReturnType<NonNullable<AskRockDependencies['filer']>['find']>>;
      try {
        receipt = await deps.filer.find(idempotencyKey, viewer);
      } catch {
        // Still unclear. The page keeps offering "Check status".
        return jsonResponse(200, { artifact: await artifactFor(stored, viewer) });
      }
      // A record the request system has not shown yet may still be on its way: an `unknown` filing
      // is reopened only once it is older than any filing call can run.
      const settledLong = filing.state !== 'unknown' || filing.since === undefined || now() - Date.parse(filing.since) > STUCK_SUBMITTING_MS;
      if (receipt === null && !settledLong) return jsonResponse(200, { artifact: await artifactFor(stored, viewer) });
      const next: StoredDraft =
        receipt === null ? { ...stored, filing: { state: 'none' } } : { ...stored, filing: { state: 'submitted', idempotencyKey, receipt } };
      const write: { key: string; value: string | null; ttlSeconds?: number }[] = [
        { key: draftKey(draftId), value: JSON.stringify(next), ttlSeconds: RETENTION_SECONDS },
      ];
      // Nothing arrived: free the claim with the draft, in the same step, so the person can send again.
      if (receipt === null) write.push({ key: filingKey(idempotencyKey), value: null });
      // Only if the draft is still exactly what this read saw: a slower check never overwrites a newer outcome.
      const settled = await store.applyIfUnchanged({ expect: [{ key: draftKey(draftId), value: found.raw }], write });
      stored = settled ? next : ((await ownedDraft(draftId, viewer)) ?? stored);
    }
    return jsonResponse(200, { artifact: await artifactFor(stored, viewer) });
  }

  async function editField(request: Request, viewer: AskRockViewer, draftId: string, key: string): Promise<Response> {
    const parsed = AskRockFieldEditSchema.safeParse(await readJson(request));
    if (!parsed.success) return jsonResponse(400, { error: 'invalid_request', message: 'That edit could not be read.' });
    const found = await ownedDraftRaw(draftId, viewer);
    if (found === null) return jsonResponse(404, { error: 'not_found' });
    const stored = found.stored;
    if (stored.filing.state !== 'none') {
      return jsonResponse(409, { error: 'conflict', message: 'This request has already been sent to Basecamp.' });
    }
    if (parsed.data.baseRevision !== stored.revision) {
      return jsonResponse(412, { error: 'stale', message: 'This request changed while you were editing.' });
    }
    const template = await templateById(stored.draft.template.id);
    const field = template?.fields.find((candidate) => candidate.key === key);
    if (field === undefined || field.kind === 'attestation') {
      return jsonResponse(422, { error: 'not_editable', message: 'That part of the request cannot be edited here.' });
    }
    const value = parsed.data.value.trim();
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
    // Anything that changed the draft since it was read (a turn, a submission, another edit) wins.
    // The conversation is kept as long as its request: written again, unchanged, with a fresh lapse,
    // so sending the request later never finds its conversation gone.
    const conversationRaw = await store.get(conversationKey(stored.conversationId));
    const kept = conversationRaw === null ? [] : [{ key: conversationKey(stored.conversationId), value: conversationRaw }];
    const change: ConditionalChange = {
      expect: [{ key: draftKey(draftId), value: found.raw }, ...kept],
      write: [
        { key: draftKey(draftId), value: JSON.stringify(next), ttlSeconds: RETENTION_SECONDS },
        ...kept.map((entry) => ({ ...entry, ttlSeconds: RETENTION_SECONDS })),
      ],
    };
    if (!(await store.applyIfUnchanged(change))) {
      return jsonResponse(412, { error: 'stale', message: 'This request changed while you were editing.' });
    }
    return jsonResponse(200, { artifact: await artifactFor(next, viewer) });
  }

  async function submit(request: Request, viewer: AskRockViewer, draftId: string): Promise<Response> {
    const parsed = AskRockSubmissionRequestSchema.safeParse(await readJson(request));
    if (!parsed.success) return jsonResponse(400, { error: 'invalid_request', message: 'That confirmation could not be read.' });
    const claim = await claimFiling(viewer, draftId, parsed.data.confirmedContentFingerprint);
    if (claim.kind === 'answer') return claim.response;
    const { filer, submitting, submittingRaw, confirmed, idempotencyKey, title } = claim;
    let next: StoredDraft;
    try {
      const receipt = await filer.file({ idempotencyKey, draft: confirmed, title, viewer });
      next = { ...submitting, filing: { state: 'submitted', idempotencyKey, receipt } };
    } catch {
      next = { ...submitting, filing: { state: 'unknown', idempotencyKey, since: new Date(now()).toISOString() } };
    }
    // Recorded only over the `submitting` draft this request wrote. If a status check settled an
    // abandoned filing meanwhile, its answer stands and is shown.
    try {
      if (!(await saveIfUnchanged(draftKey(draftId), submittingRaw, next))) {
        const latest = (await ownedDraft(draftId, viewer)) ?? next;
        return jsonResponse(200, { artifact: await artifactFor(latest, viewer) });
      }
    } catch (error) {
      if (!(error instanceof StateStoreUnavailableError)) throw error;
      // The filing call has already run. The answer says what it came to (filed, or unclear), never
      // "file it in Basecamp yourself", which would make a second request. The draft stays
      // `submitting` in the store, and a status check settles it once that is safe.
    }
    return jsonResponse(200, { artifact: await artifactFor(next, viewer) });
  }

  /**
   * Check the confirmation, then claim the filing and mark the draft `submitting` in one atomic
   * step: the claim and the draft change together or not at all, and only over the exact draft
   * the person confirmed. The filing call runs afterwards; nothing reopens a `submitting` draft
   * until it has been abandoned longer than any request can run.
   */
  async function claimFiling(
    viewer: AskRockViewer,
    draftId: string,
    confirmedContentFingerprint: string,
  ): Promise<
    | { kind: 'answer'; response: Response }
    | {
        kind: 'file';
        filer: NonNullable<AskRockDependencies['filer']>;
        submitting: StoredDraft;
        submittingRaw: string;
        confirmed: RequestDraft;
        idempotencyKey: string;
        title: string;
      }
  > {
    const answer = (response: Response) => ({ kind: 'answer' as const, response });
    const found = await ownedDraftRaw(draftId, viewer);
    if (found === null) return answer(jsonResponse(404, { error: 'not_found' }));
    const stored = found.stored;
    if (stored.filing.state === 'submitted' || stored.filing.state === 'submitting' || stored.filing.state === 'unknown') {
      // Already sent once: answer with where it stands, and never file again.
      return answer(jsonResponse(200, { artifact: await artifactFor(stored, viewer) }));
    }
    // A template switch starts a new draft and the conversation follows it. The old draft is no
    // longer this conversation's request, and filing it as well would send two from one conversation.
    const conversationRaw = await store.get(conversationKey(stored.conversationId));
    const conversation = conversationRaw === null ? null : ConversationSchema.safeParse(storedJson(conversationRaw));
    if (!conversation?.success || conversation.data.draftId !== draftId) {
      return answer(jsonResponse(409, { error: 'refused', message: 'This request was replaced by a newer one in the same conversation. Look at that one, then send it.' }));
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
    const submitting: StoredDraft = {
      ...stored,
      draft: confirmed,
      filing: { state: 'submitting', idempotencyKey, since: new Date(now()).toISOString() },
    };
    const submittingRaw = JSON.stringify(submitting);
    const claimed = await store.applyIfUnchanged({
      expect: [
        { key: draftKey(draftId), value: found.raw },
        { key: filingKey(idempotencyKey), value: null },
        // The conversation still points at this draft: a switch that lands meanwhile wins, and this waits.
        { key: conversationKey(stored.conversationId), value: conversationRaw },
      ],
      write: [
        { key: draftKey(draftId), value: submittingRaw, ttlSeconds: RETENTION_SECONDS },
        { key: filingKey(idempotencyKey), value: 'submitting', ttlSeconds: RETENTION_SECONDS },
      ],
    });
    if (!claimed) {
      const latest = (await ownedDraft(draftId, viewer)) ?? stored;
      if (latest.filing.state !== 'none') return answer(jsonResponse(200, { artifact: await artifactFor(latest, viewer) }));
      return answer(
        jsonResponse(409, { error: 'refused', message: 'This request was being changed at the same moment. Look at it again, then send it.' }),
      );
    }
    const title = confirmed.fields.find((field) => field.key === template.titleFieldKey)?.value ?? template.label;
    return { kind: 'file', filer: deps.filer, submitting, submittingRaw, confirmed, idempotencyKey, title };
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
