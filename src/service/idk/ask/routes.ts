import { z } from 'zod';
import { uploadLimitBytes } from '../../../domain/idk/attachments.js';
import { billingPeriodContaining } from '../../../model-gateway/spend-guard.js';
import { IdentityUnavailableError, type Capability, type PersonContext } from '../../../ports/idk/request-context.js';
import { jsonResponse, type RouteDefinition, type RouteHandler, type RouteParams } from '../../router.js';
import { AttachmentService } from '../attachments/index.js';
import { ConnectionService, safeReturnPath } from './connections.js';
import { createPrivacyRoutes } from '../privacy/routes.js';
import { activeDeviceKey } from '../privacy/device-keys.js';
import {
  deleteConversation,
  insertConversation,
  insertDeviceConversation,
  listConversations,
  MESSAGE_COLUMNS,
  NEW_TITLE,
  ownedConversation,
  projectMessage,
  protectionView,
  readConversation,
  scopeOf,
  selectMessages,
  SENT_QUESTIONS_NOTE,
} from './conversations.js';
import type { AskDependencies } from './dependencies.js';
import { acceptOffer, clientEnvelope, OfferBodySchema, SealedBodySchema, storeSealed } from './device.js';
import { NATIVE_ASK_SETTINGS } from './native-settings.js';
import { RenameBodySchema, renameConversation } from './rename.js';
import { ConfirmBodySchema, EditBodySchema, RequestService, SubmitBodySchema, type RequestOutcome } from './requests.js';
import { RetryBodySchema, sseResponse, TurnBodySchema, TurnEngine, type RetryBody } from './turns.js';

const JSON_LIMIT = 64 * 1024;
/** What the browser hands back sealed after a turn: the person's words and the whole reply. */
const SEALED_LIMIT = 768 * 1024;
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const ConversationBodySchema = z.object({
  title: z.string().trim().max(120).optional(),
  /** Absent means standard. A device-protected conversation names the passkey it is sealed with. */
  protection: z.enum(['standard', 'device']).optional(),
  deviceKeyId: z.uuid().optional(),
  /** Device protection: the title as the browser sealed it. The service never sees it in clear. */
  sealedTitle: z.string().max(8192).regex(/^[A-Za-z0-9+/]+={0,2}$/).optional(),
}).strict();
const ReserveBodySchema = z.object({
  conversationId: z.uuid(),
  name: z.string().trim().min(1).max(255),
  type: z.string().min(1).max(100),
  size: z.number().int().positive(),
}).strict();
const StartBodySchema = z.object({ return: z.string().max(500).optional() }).strict();

class BadBody extends Error {}

async function readJson(request: Request, limit = JSON_LIMIT): Promise<unknown> {
  const type = request.headers.get('content-type') ?? '';
  if (!type.toLowerCase().startsWith('application/json')) throw new BadBody();
  // The limit counts characters. A character is at most three bytes of UTF-8 (four for a pair that
  // counts as two), so reading stops at three bytes a character, before the whole body is held.
  const bytes = await readAtMost(request, limit * 3);
  if (bytes === null) throw new BadBody();
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new BadBody();
  }
  if (text.length > limit) throw new BadBody();
  try {
    return JSON.parse(text);
  } catch {
    throw new BadBody();
  }
}

async function body<T>(request: Request, schema: z.ZodType<T>, limit = JSON_LIMIT): Promise<T> {
  const parsed = schema.safeParse(await readJson(request, limit));
  if (!parsed.success) throw new BadBody();
  return parsed.data;
}

/** A retry's body: nothing (or `{}`) for a standard conversation; the browser's history for a device one. */
async function retryBody(request: Request): Promise<RetryBody | undefined> {
  const type = request.headers.get('content-type') ?? '';
  if (!type.toLowerCase().startsWith('application/json')) return undefined;
  const raw = await readJson(request);
  if (raw !== null && typeof raw === 'object' && Object.keys(raw).length === 0) return undefined;
  const parsed = RetryBodySchema.safeParse(raw);
  if (!parsed.success) throw new BadBody();
  return parsed.data;
}

const outcome = (result: RequestOutcome) => jsonResponse(result.status, result.body);

export interface AskRouteOptions {
  /** The model budget's reset day, for the operators' usage view. Default 23 (ADR 0019). */
  readonly spendResetDay?: number;
}

/**
 * The Ask and requests routes of the idk API (docs/architecture/idk-api.md). Every route decides
 * who is calling before it reads anything: no session is `401 signed_out` and nothing else; another
 * person's conversation, draft or file is `404 not_found`, exactly like one that does not exist.
 * Unsafe methods must come from the service's own origin.
 */
export function createAskRoutes(deps: AskDependencies, options: AskRouteOptions = {}): RouteDefinition[] {
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const turns = new TurnEngine(deps, now, newId);
  const requests = new RequestService(deps, now, newId);
  const files = new AttachmentService(deps.db, deps.objects, deps.scanner, deps.sealer, now, newId);
  const connections = new ConnectionService(deps, now);

  const person = (capability: Capability | null, handle: (request: Request, params: RouteParams, who: PersonContext) => Promise<Response>): RouteHandler =>
    async (request, params) => {
      if (UNSAFE.has(request.method) && request.headers.get('origin') !== deps.serviceOrigin) {
        return jsonResponse(403, { error: 'origin_not_allowed' });
      }
      let who: PersonContext | null;
      try {
        who = await deps.authenticate.person(request);
      } catch (error) {
        if (error instanceof IdentityUnavailableError) return jsonResponse(503, { error: 'unavailable' });
        who = null;
      }
      if (who === null) return jsonResponse(401, { error: 'signed_out' });
      if (capability !== null && !who.capabilities.has(capability)) return jsonResponse(403, { error: 'forbidden' });
      try {
        return await handle(request, params, who);
      } catch (error) {
        if (error instanceof BadBody) return jsonResponse(400, { error: 'invalid_request' });
        return jsonResponse(500, { error: 'unavailable' });
      }
    };

  const id = (params: RouteParams, name: string) => params[name] ?? '';

  return [
    ...createPrivacyRoutes(deps, { now, newId }),
    {
      pattern: '/v1/conversations',
      methods: {
        GET: person('ask', async (request, _params, who) => {
          const q = (new URL(request.url).searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 120);
          // Titles are sealed: the owner's own are opened and matched in the application.
          const rows = await deps.db.transaction(scopeOf(who), (tx) => listConversations(tx, deps.sealer, who.principal.id, q));
          return jsonResponse(200, {
            conversations: rows.map((row) => ({
              id: row.id, title: row.title, startedAt: new Date(row.started_at).toISOString(), updatedAt: new Date(row.updated_at).toISOString(),
              ...(row.request_state === null || row.request_state === undefined ? {} : { requestState: row.request_state }),
              ...protectionView(row),
            })),
          });
        }),
        POST: person('ask', async (request, _params, who) => {
          const input = await body(request, ConversationBodySchema);
          const conversationId = newId();
          const at = new Date(now()).toISOString();
          const device = input.protection === 'device';
          // A device-protected conversation never sends its title in clear, and needs one of the person's own passkeys.
          if (device ? input.title !== undefined || input.deviceKeyId === undefined : input.deviceKeyId !== undefined || input.sealedTitle !== undefined) {
            throw new BadBody();
          }
          const sealedTitle = input.sealedTitle === undefined ? null : clientEnvelope(input.sealedTitle, 4096);
          if (device && input.sealedTitle !== undefined && sealedTitle === null) throw new BadBody();
          const created = await deps.db.transaction(scopeOf(who), async (tx) => {
            if (device) {
              if (!(await activeDeviceKey(tx, who.principal.id, input.deviceKeyId ?? ''))) return 'no_key' as const;
              await insertDeviceConversation(tx, who.principal.id, conversationId, input.deviceKeyId ?? '', sealedTitle, at);
            } else {
              await insertConversation(tx, deps.sealer, who.principal.id, conversationId,
                input.title === undefined || input.title === '' ? NEW_TITLE : input.title, at);
            }
            const row = await ownedConversation(tx, deps.sealer, who.principal.id, conversationId);
            return row === null ? null : readConversation(tx, deps, who, row, now());
          });
          if (created === 'no_key') return jsonResponse(422, { error: 'device_key_unavailable' });
          return jsonResponse(201, { conversation: created });
        }),
      },
    },
    {
      pattern: '/v1/conversations/:id',
      methods: {
        GET: person('ask', async (_request, params, who) => {
          const conversation = await deps.db.transaction(scopeOf(who), async (tx) => {
            const row = await ownedConversation(tx, deps.sealer, who.principal.id, id(params, 'id'));
            return row === null ? null : readConversation(tx, deps, who, row, now());
          });
          return conversation === null ? jsonResponse(404, { error: 'not_found' }) : jsonResponse(200, { conversation });
        }),
        DELETE: person('ask', async (_request, params, who) => {
          const result = await deleteConversation(deps, who, id(params, 'id'), now());
          if (result.kind === 'not_found') return jsonResponse(404, { error: 'not_found' });
          if (result.kind === 'filing_unresolved') {
            return jsonResponse(409, { error: 'filing_unresolved', detail: ['A request from this conversation may still be reaching Basecamp. Check its status first.'] });
          }
          return jsonResponse(200, { deleted: true, sentQuestions: result.sentQuestions, note: SENT_QUESTIONS_NOTE });
        }),
        PATCH: person('ask', async (request, params, who) => {
          const input = await body(request, RenameBodySchema);
          const renamed = await renameConversation(deps.db, deps.sealer, who, id(params, 'id'), input.title, now());
          if (renamed.kind === 'not_found') return jsonResponse(404, { error: 'not_found' });
          if (renamed.kind === 'device_protected') return jsonResponse(409, { error: 'device_protected' });
          return jsonResponse(200, { id: renamed.id, title: renamed.title, updatedAt: renamed.updatedAt });
        }),
      },
    },
    {
      pattern: '/v1/conversations/:id/turns',
      methods: {
        POST: person('ask', async (request, params, who) => {
          const input = await body(request, TurnBodySchema);
          const started = await turns.start(who, id(params, 'id'), input);
          if (started.kind === 'error') {
            return jsonResponse(started.status, { error: started.error, ...(started.detail === undefined ? {} : { detail: started.detail }) });
          }
          if (started.kind === 'replay') {
            const reply = started.reply;
            return sseResponse(async (emit) => {
              emit('message', { messageId: started.messageId, replyId: reply.id });
              const message = await deps.db.transaction(scopeOf(who), async (tx) => {
                const fresh = await selectMessages(tx, deps.sealer, who.principal.id,
                  `SELECT ${MESSAGE_COLUMNS} FROM idk.messages WHERE owner_id = $1 AND id = $2`, [who.principal.id, reply.id]);
                return fresh[0] === undefined ? null : projectMessage(tx, deps, who, fresh[0], new Map(), now());
              });
              if (message !== null && message.text !== '') emit('delta', { replyId: reply.id, text: message.text });
              emit('done', { replyId: reply.id, status: message?.streaming === true ? 'streaming' : message?.stopped === true ? 'stopped' : message?.failed === true ? 'failed' : 'complete', replay: true });
            });
          }
          return sseResponse((emit) => turns.run(started.plan, emit));
        }),
      },
    },
    {
      pattern: '/v1/conversations/:id/turns/:replyId/stop',
      methods: {
        POST: person('ask', async (_request, params, who) => {
          const result = await turns.stop(who, id(params, 'id'), id(params, 'replyId'));
          if (result === 'not_found') return jsonResponse(404, { error: 'not_found' });
          if (result === 'not_streaming') return jsonResponse(409, { error: 'not_streaming' });
          return jsonResponse(200, { replyId: id(params, 'replyId'), status: 'stopped' });
        }),
      },
    },
    {
      pattern: '/v1/conversations/:id/turns/:replyId/retry',
      methods: {
        POST: person('ask', async (request, params, who) => {
          const started = await turns.retry(who, id(params, 'id'), id(params, 'replyId'), await retryBody(request));
          if (started.kind === 'error') return jsonResponse(started.status, { error: started.error });
          if (started.kind === 'replay') return jsonResponse(409, { error: 'not_interrupted' });
          return sseResponse((emit) => turns.run(started.plan, emit));
        }),
      },
    },
    {
      pattern: '/v1/conversations/:id/sealed',
      methods: {
        // Device protection: what the browser sealed, handed back after a turn. Never opened here.
        PUT: person('ask', async (request, params, who) => {
          const result = await storeSealed(deps, who, id(params, 'id'), await body(request, SealedBodySchema, SEALED_LIMIT), now());
          if (result.kind === 'stored') return jsonResponse(200, { stored: result.messages, title: result.title });
          if (result.kind === 'not_found') return jsonResponse(404, { error: 'not_found' });
          if (result.kind === 'not_device') return jsonResponse(409, { error: 'not_device' });
          if (result.kind === 'not_sealable') return jsonResponse(409, { error: 'not_sealable', ids: result.ids });
          return jsonResponse(400, { error: 'invalid_request' });
        }),
      },
    },
    {
      pattern: '/v1/conversations/:id/request',
      methods: {
        // Device protection: the person chose to start the request idk offered. It is kept with standard protection.
        POST: person('request', async (request, params, who) => {
          const result = await acceptOffer(deps, who, id(params, 'id'), await body(request, OfferBodySchema), now(), newId);
          if (result.kind === 'started') return jsonResponse(201, { artifact: result.artifact });
          if (result.kind === 'not_found') return jsonResponse(404, { error: 'not_found' });
          if (result.kind === 'unknown_template') return jsonResponse(422, { error: 'unknown_template' });
          return jsonResponse(409, { error: result.kind });
        }),
        PATCH: person('request', async (request, params, who) => outcome(await requests.edit(who, id(params, 'id'), await body(request, EditBodySchema)))),
      },
    },
    {
      pattern: '/v1/conversations/:id/request/confirm',
      methods: {
        POST: person('request', async (request, params, who) => outcome(await requests.confirm(who, id(params, 'id'), await body(request, ConfirmBodySchema)))),
      },
    },
    {
      pattern: '/v1/conversations/:id/request/submit',
      methods: {
        POST: person('request', async (request, params, who) => outcome(await requests.submit(who, id(params, 'id'), await body(request, SubmitBodySchema)))),
      },
    },
    {
      pattern: '/v1/conversations/:id/request/status',
      methods: {
        GET: person('request', async (_request, params, who) => outcome(await requests.status(who, id(params, 'id')))),
      },
    },
    {
      pattern: '/v1/connections/basecamp',
      methods: {
        GET: person(null, async (_request, _params, who) => jsonResponse(200, await connections.status(who))),
        DELETE: person(null, async (_request, _params, who) => {
          await connections.disconnect(who);
          return jsonResponse(200, { status: 'not_connected' });
        }),
      },
    },
    {
      pattern: '/v1/connections/basecamp/start',
      methods: {
        POST: person(null, async (request, _params, who) => {
          const input = await body(request, StartBodySchema);
          const started = await connections.start(who, safeReturnPath(input.return));
          return started === null ? jsonResponse(503, { error: 'connections_unavailable' }) : jsonResponse(200, started);
        }),
      },
    },
    {
      pattern: '/v1/connections/basecamp/callback',
      methods: {
        GET: person(null, async (request, _params, who) => {
          const query = new URL(request.url).searchParams;
          const location = await connections.callback(who, { code: query.get('code'), state: query.get('state'), error: query.get('error') });
          return new Response(null, { status: 303, headers: { location, 'cache-control': 'no-store' } });
        }),
      },
    },
    {
      pattern: '/v1/attachments',
      methods: {
        POST: person('ask', async (request, _params, who) => {
          const result = await files.reserve(who, await body(request, ReserveBodySchema));
          if (result.ok) return jsonResponse(201, { id: result.id, uploadUrl: result.uploadUrl, keptUntil: result.keptUntil });
          return jsonResponse(result.error === 'not_found' ? 404 : 422, { error: result.error });
        }),
      },
    },
    {
      pattern: '/v1/attachments/:id/content',
      methods: {
        PUT: person('ask', async (request, params, who) => {
          const declared = Number(request.headers.get('content-length') ?? '0');
          if (declared > uploadLimitBytes) return jsonResponse(413, { error: 'too_large' });
          // Read no more than the limit, whatever the header said: a body with no length is cut off too.
          const bytes = await readAtMost(request, uploadLimitBytes);
          if (bytes === null) return jsonResponse(413, { error: 'too_large' });
          const result = await files.upload(who, id(params, 'id'), bytes);
          if (result.ok) return jsonResponse(200, { status: 'ready' });
          return jsonResponse(result.error === 'not_found' ? 404 : result.error === 'expired' ? 410 : 422, { error: result.error });
        }),
      },
    },
    {
      pattern: '/v1/attachments/:id',
      methods: {
        GET: person('ask', async (_request, params, who) => {
          const file = await files.download(who, id(params, 'id'));
          if (file === null) return jsonResponse(404, { error: 'not_found' });
          return new Response(new Uint8Array(file.bytes), {
            status: 200,
            headers: {
              'content-type': file.type,
              'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
              'cache-control': 'no-store',
              'x-content-type-options': 'nosniff',
            },
          });
        }),
        DELETE: person('ask', async (_request, params, who) => {
          const removed = await files.remove(who, id(params, 'id'));
          return removed ? jsonResponse(200, { removed: true }) : jsonResponse(404, { error: 'not_found' });
        }),
      },
    },
    {
      pattern: '/v1/usage',
      methods: {
        GET: person('operate', async (_request, _params, who) => {
          const period = billingPeriodContaining(new Date(now()), options.spendResetDay ?? NATIVE_ASK_SETTINGS.resetDay);
          const key = period.start.toISOString().slice(0, 10);
          const read = await deps.db.transaction(scopeOf(who), async (tx) => {
            const spend = await tx.query<{ limit_micros: string; reserved_micros: string; settled_micros: string }>(
              `SELECT limit_micros, reserved_micros, settled_micros FROM idk.spend_periods WHERE period_start = $1`, [key]);
            const latch = await tx.query<{ engaged: boolean; reason: string }>(
              `SELECT engaged, reason FROM idk.kill_switches WHERE name = 'model-calls'`);
            return { spend: spend.rows[0] ?? null, latch: latch.rows[0] ?? null };
          });
          const usd = (micros: string | undefined) => Number(micros ?? 0) / 1_000_000;
          return jsonResponse(200, {
            periodStart: period.start.toISOString(),
            periodEnd: period.end.toISOString(),
            limitUsd: read.spend === null ? null : usd(read.spend.limit_micros),
            settledUsd: usd(read.spend?.settled_micros),
            reservedUsd: usd(read.spend?.reserved_micros),
            modelCalls: read.latch === null ? 'not_armed' : read.latch.engaged ? 'latched' : 'armed',
          });
        }),
      },
    },
  ];
}

/** The request body, or null as soon as it passes `max` bytes. Never holds more than `max` + one chunk. */
export async function readAtMost(request: Request, max: number): Promise<Uint8Array | null> {
  if (request.body === null) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
