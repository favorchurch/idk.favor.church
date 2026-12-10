import { z } from 'zod';
import { billingPeriodContaining } from '../../../model-gateway/spend-guard.js';
import type { Capability, PersonContext } from '../../../ports/idk/request-context.js';
import { jsonResponse, type RouteDefinition, type RouteHandler, type RouteParams } from '../../router.js';
import { AttachmentService } from '../attachments/index.js';
import { ConnectionService, safeReturnPath } from './connections.js';
import {
  deleteConversation,
  MESSAGE_COLUMNS,
  NEW_TITLE,
  ownedConversation,
  projectMessage,
  readConversation,
  scopeOf,
  SENT_QUESTIONS_NOTE,
  type MessageRow,
} from './conversations.js';
import type { AskDependencies } from './dependencies.js';
import { NATIVE_ASK_SETTINGS } from './native-settings.js';
import { RenameBodySchema, renameConversation } from './rename.js';
import { ConfirmBodySchema, EditBodySchema, RequestService, SubmitBodySchema, type RequestOutcome } from './requests.js';
import { sseResponse, TurnBodySchema, TurnEngine } from './turns.js';

const JSON_LIMIT = 64 * 1024;
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const ConversationBodySchema = z.object({ title: z.string().trim().max(120).optional() }).strict();
const ReserveBodySchema = z.object({
  conversationId: z.uuid(),
  name: z.string().trim().min(1).max(255),
  type: z.string().min(1).max(100),
  size: z.number().int().positive(),
}).strict();
const StartBodySchema = z.object({ return: z.string().max(500).optional() }).strict();

class BadBody extends Error {}

async function readJson(request: Request): Promise<unknown> {
  const type = request.headers.get('content-type') ?? '';
  if (!type.toLowerCase().startsWith('application/json')) throw new BadBody();
  const text = await request.text();
  if (text.length > JSON_LIMIT) throw new BadBody();
  try {
    return JSON.parse(text);
  } catch {
    throw new BadBody();
  }
}

async function body<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await readJson(request));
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
  const files = new AttachmentService(deps.db, deps.objects, deps.scanner, now, newId);
  const connections = new ConnectionService(deps, now);

  const person = (capability: Capability, handle: (request: Request, params: RouteParams, who: PersonContext) => Promise<Response>): RouteHandler =>
    async (request, params) => {
      if (UNSAFE.has(request.method) && request.headers.get('origin') !== deps.serviceOrigin) {
        return jsonResponse(403, { error: 'origin_not_allowed' });
      }
      let who: PersonContext | null;
      try {
        who = await deps.authenticate.person(request);
      } catch {
        who = null;
      }
      if (who === null) return jsonResponse(401, { error: 'signed_out' });
      if (!who.capabilities.has(capability)) return jsonResponse(403, { error: 'forbidden' });
      try {
        return await handle(request, params, who);
      } catch (error) {
        if (error instanceof BadBody) return jsonResponse(400, { error: 'invalid_request' });
        return jsonResponse(500, { error: 'unavailable' });
      }
    };

  const id = (params: RouteParams, name: string) => params[name] ?? '';

  return [
    {
      pattern: '/v1/conversations',
      methods: {
        GET: person('ask', async (request, _params, who) => {
          const q = (new URL(request.url).searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 120);
          const pattern = `%${q.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
          const rows = await deps.db.transaction(scopeOf(who), (tx) => tx.query<{ id: string; title: string; started_at: Date; updated_at: Date; request_state: string | null }>(
            `SELECT c.id, c.title, c.started_at, c.updated_at,
               -- The request's state only, for the list's one-word label; the same draft currentDraft() reads.
               (SELECT d.state FROM idk.request_drafts d WHERE d.owner_id = c.owner_id AND d.conversation_id = c.id
                 ORDER BY (d.state = 'submitted'), d.updated_at DESC LIMIT 1) AS request_state
             FROM idk.conversations c
             WHERE c.owner_id = $1 AND c.deleted_at IS NULL AND ($2 = '' OR lower(c.title) LIKE $3)
             ORDER BY c.updated_at DESC, c.id LIMIT 200`, [who.principal.id, q, pattern]));
          return jsonResponse(200, {
            conversations: rows.rows.map((row) => ({
              id: row.id, title: row.title, startedAt: new Date(row.started_at).toISOString(), updatedAt: new Date(row.updated_at).toISOString(),
              ...(row.request_state === null ? {} : { requestState: row.request_state }),
            })),
          });
        }),
        POST: person('ask', async (request, _params, who) => {
          const input = await body(request, ConversationBodySchema);
          const conversationId = newId();
          const at = new Date(now()).toISOString();
          const created = await deps.db.transaction(scopeOf(who), async (tx) => {
            await tx.query(
              `INSERT INTO idk.conversations (owner_id, id, title, started_at, updated_at) VALUES ($1, $2, $3, $4, $4)`,
              [who.principal.id, conversationId, input.title === undefined || input.title === '' ? NEW_TITLE : input.title, at]);
            const row = await ownedConversation(tx, who.principal.id, conversationId);
            return row === null ? null : readConversation(tx, deps, who, row, now());
          });
          return jsonResponse(201, { conversation: created });
        }),
      },
    },
    {
      pattern: '/v1/conversations/:id',
      methods: {
        GET: person('ask', async (_request, params, who) => {
          const conversation = await deps.db.transaction(scopeOf(who), async (tx) => {
            const row = await ownedConversation(tx, who.principal.id, id(params, 'id'));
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
          const renamed = await renameConversation(deps.db, who, id(params, 'id'), input.title, now());
          return renamed.kind === 'not_found'
            ? jsonResponse(404, { error: 'not_found' })
            : jsonResponse(200, { id: renamed.id, title: renamed.title, updatedAt: renamed.updatedAt });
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
                const fresh = await tx.query<MessageRow>(`SELECT ${MESSAGE_COLUMNS} FROM idk.messages WHERE owner_id = $1 AND id = $2`,
                  [who.principal.id, reply.id]);
                return fresh.rows[0] === undefined ? null : projectMessage(tx, deps, who, fresh.rows[0], new Map(), now());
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
        POST: person('ask', async (_request, params, who) => {
          const started = await turns.retry(who, id(params, 'id'), id(params, 'replyId'));
          if (started.kind === 'error') return jsonResponse(started.status, { error: started.error });
          if (started.kind === 'replay') return jsonResponse(409, { error: 'not_interrupted' });
          return sseResponse((emit) => turns.run(started.plan, emit));
        }),
      },
    },
    {
      pattern: '/v1/conversations/:id/request',
      methods: {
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
        GET: person('request', async (_request, _params, who) => jsonResponse(200, await connections.status(who))),
        DELETE: person('request', async (_request, _params, who) => {
          await connections.disconnect(who);
          return jsonResponse(200, { status: 'not_connected' });
        }),
      },
    },
    {
      pattern: '/v1/connections/basecamp/start',
      methods: {
        POST: person('request', async (request, _params, who) => {
          const input = await body(request, StartBodySchema);
          const started = await connections.start(who, safeReturnPath(input.return));
          return started === null ? jsonResponse(503, { error: 'connections_unavailable' }) : jsonResponse(200, started);
        }),
      },
    },
    {
      pattern: '/v1/connections/basecamp/callback',
      methods: {
        GET: person('request', async (request, _params, who) => {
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
          if (declared > 10 * 1024 * 1024) return jsonResponse(413, { error: 'too_large' });
          const bytes = new Uint8Array(await request.arrayBuffer());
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
          return new Response(file.bytes, {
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
