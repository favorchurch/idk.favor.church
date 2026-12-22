import { z } from 'zod';
import { AgentVersionBody, AudienceSettings, SettingsBody, StateSetting } from '../knowledge/settings.js';
import { b3Kinds } from '../../../domain/idk/activity.js';
import { LIMITS } from '../../../domain/idk/blocks.js';
import { gapResolutions, gapStatuses, gapTriages } from '../../../domain/idk/steward.js';
import type { PublishOutcome } from '../../../ports/idk/publisher.js';
import type { RequestAuthenticator, WorkerContext } from '../../../ports/idk/request-context.js';
import { jsonResponse, type RouteDefinition, type RouteHandler } from '../../router.js';
import { TOOLS } from '../mcp/tools.js';
import type { StewardConfig } from './config.js';
import { ASSET_MEDIA_TYPES, type StewardControlPlane } from './control-plane.js';
import { fail, HttpError, readJson, requireScope, uuidParam, workerRoute } from './http.js';

/**
 * `/v1/steward/*`: Bananabot's control plane, version 1. Worker credential only, one scope per
 * route; a person session is refused before anything is read. steward/API.md is the reference.
 *
 * The scopes are the identity lane's `WORKER_SCOPES` (src/domain/idk/authorization.ts): a scope
 * the credential verifier does not know is dropped from every real token, so a route must never
 * need one. A test holds the two lists together.
 */
export const STEWARD_SCOPES = {
  gapsRead: 'gaps:read',
  gapsWrite: 'gaps:write',
  knowledgeRead: 'knowledge:read',
  knowledgePublish: 'knowledge:publish',
  /** A message to a Google Chat space: B3's lightweight, discretionary way to ask for help. */
  ask: 'escalations:write',
  signals: 'signals:read',
  activity: 'activity:write',
  health: 'health:read',
} as const;

export const CONTROL_PLANE_VERSION = 1;

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const text = (max: number) => z.string().trim().min(1).max(max);
const key = z.string().regex(/^[A-Za-z0-9:._-]{1,128}$/);
const slugId = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(120);
const audience = z.enum(['signed-in', 'leaders', 'staff']);
/** A time Postgres can store: its UTC year is between 1 and 9999 (a year-0 date is refused there). */
const storable = (value: string): boolean => {
  const year = new Date(value).getUTCFullYear();
  return Number.isFinite(year) && year >= 1 && year <= 9999;
};
const instant = z.string().datetime({ offset: true }).refine(storable, 'A date between the years 1 and 9999.');

const Progress = z.object({
  status: z.literal('researching').optional(),
  triage: z.enum(gapTriages).optional(),
  outcome: text(600).optional(),
  expectedBy: instant.nullable().optional(),
}).strict();
const Resolve = z.object({
  resolution: z.enum(gapResolutions),
  triage: z.enum(gapTriages).optional(),
  outcome: text(600).optional(),
  articleId: uuid.optional(),
}).strict();
const FollowUp = z.object({ key, text: text(2000).optional(), articleId: uuid.optional() }).strict();
const Chat = z.object({
  key,
  recipient: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('asker'), caseId: uuid }).strict(),
    z.object({ kind: z.literal('space'), space: slugId, caseId: uuid.optional() }).strict(),
  ]),
  text: text(2000),
}).strict();
const Publish = z.object({
  articleId: uuid,
  baseRevisionId: uuid.nullable(),
  gapCaseId: uuid.optional(),
  settings: SettingsBody.extend({ agentVersion: AgentVersionBody.nullable().optional() }).optional(),
  create: z.object({ slug: slugId, familyOf: uuid.optional(), nodeId: slugId.optional(), proposerId: text(150).optional() }).strict().optional(),
  title: text(200),
  summary: z.string().max(LIMITS.summary),
  blocks: z.array(z.unknown()).max(LIMITS.blocks),
  change: z.enum(['published', 'updated', 'corrected', 'rolled-back']),
  note: z.string().max(600),
  sources: z.array(z.object({ sourceId: text(120), sourceVersion: text(120), evidenceId: text(200) }).strict()).max(40),
}).strict();
// keepScope only narrows: a caller that may not change who reads an article asks for it.
const Rollback = z.object({ articleId: uuid, expectedRevisionId: uuid, reason: text(600), keepScope: z.literal(true).optional() }).strict();
const Deprecate = z.object({ articleId: uuid, expectedRevisionId: uuid, replacementId: uuid.nullable().default(null),
  reason: text(600) }).strict();
const Source = z.object({
  expectedVersion: text(120).nullable(),
  version: text(120),
  enabled: z.boolean(),
  audienceKeys: z.array(z.enum(['signed-in', 'leaders', 'staff', 'admins'])).min(1).max(4),
  campusKeys: z.array(slugId).max(50),
  coversCentral: z.boolean(),
  connectorKey: slugId,
  details: z.record(z.string(), z.unknown()).default({}),
}).strict();
const Asset = z.object({
  id: slugId,
  kind: z.enum(['image', 'file']),
  mediaType: z.enum(ASSET_MEDIA_TYPES),
  audience: audience.optional(),
  audiences: AudienceSettings.optional(),
  bytesBase64: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/).max(2_800_000),
  width: z.number().int().positive().max(20_000).optional(),
  height: z.number().int().positive().max(20_000).optional(),
}).strict();
const Activity = z.object({
  eventId: z.string().regex(/^[A-Za-z0-9:._-]{1,128}$/),
  kind: z.enum(b3Kinds),
  articleId: uuid,
  sequence: z.number().int().nonnegative(),
  issuedAt: z.number().int().positive(),
  expiresAt: z.number().int().positive(),
  revisionId: uuid.optional(),
}).strict();

async function body<T>(request: Request, schema: z.ZodType<T>, maxBytes = 16_384): Promise<T> {
  const parsed = schema.safeParse(await readJson(request, maxBytes));
  if (!parsed.success) fail(400, 'invalid_request', parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`));
  return parsed.data;
}

const PUBLISH_STATUS: Record<Exclude<PublishOutcome, { ok: true }>['reason'], number> = {
  stale: 409, invalid: 422, forbidden: 403, 'not-found': 404, 'switched-off': 503,
};

function published(outcome: PublishOutcome): Response {
  return outcome.ok ? jsonResponse(200, outcome) : jsonResponse(PUBLISH_STATUS[outcome.reason], {
    error: outcome.reason, detail: outcome.detail,
  });
}

function intParam(url: URL, name: string, fallback: number, max: number): number {
  const raw = url.searchParams.get(name);
  const value = raw === null ? fallback : Number(raw);
  return Number.isInteger(value) && value >= 0 ? Math.min(value, max) : fallback;
}

function gapFilter(url: URL) {
  const statuses = (url.searchParams.get('status') ?? '').split(',').filter((s) => s !== '');
  if (statuses.some((s) => !(gapStatuses as readonly string[]).includes(s))) fail(400, 'invalid_request', ['status']);
  const resolution = url.searchParams.get('resolution');
  if (resolution !== null && !(gapResolutions as readonly string[]).includes(resolution)) fail(400, 'invalid_request', ['resolution']);
  const after = url.searchParams.get('updatedAfter');
  if (after !== null && (Number.isNaN(Date.parse(after)) || !storable(after))) fail(400, 'invalid_request', ['updatedAfter']);
  const answers = url.searchParams.get('hasAnswers');
  return {
    status: statuses.length === 0 ? undefined : statuses as typeof gapStatuses[number][],
    resolution: (resolution ?? undefined) as typeof gapResolutions[number] | undefined,
    updatedAfter: after === null ? undefined : new Date(after).toISOString(),
    hasAnswers: answers === null ? undefined : answers === 'true',
    limit: Math.max(1, intParam(url, 'limit', 50, 200)),
  };
}

const ROUTE_TOOL_NAME = new Map<string, string>(
  TOOLS.map((tool) => [`${tool.route.method} ${tool.route.pattern}`, tool.name]),
);

const sameStringSet = (a: readonly string[], b: readonly string[]): boolean => {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((item) => right.has(item));
};

export function stewardRoutes({ auth, plane, workerToolLimits }: {
  auth: RequestAuthenticator;
  plane: StewardControlPlane;
  workerToolLimits?: StewardConfig['workerToolLimits'];
}): RouteDefinition[] {
  const S = STEWARD_SCOPES;
  const checkPublishPolicy = async (worker: WorkerContext, input: z.infer<typeof Publish>): Promise<void> => {
    if (workerToolLimits === undefined || !workerToolLimits.subjects.has(worker.principal.id)) return;
    if (input.change === 'rolled-back' && !workerToolLimits.tools.has('knowledge_rollback')) fail(403, 'forbidden');
    if (input.settings?.state === 'inactive' && !workerToolLimits.tools.has('knowledge_deprecate')) fail(403, 'forbidden');
    if (input.gapCaseId !== undefined && !workerToolLimits.tools.has('questions_read')) fail(403, 'forbidden');
    if (workerToolLimits.forbidAudienceChange && input.baseRevisionId !== null && input.settings !== undefined) {
      let current: { audiences?: readonly string[]; campuses?: readonly string[] } | undefined;
      try {
        const read = await plane.article(worker, input.articleId) as { article?: { audiences?: readonly string[]; campuses?: readonly string[] } };
        current = read.article;
      } catch (error) {
        // A refusal (no such article) stands. Otherwise the check could not be made, so the change
        // is not let through unchecked.
        if (error instanceof HttpError) throw error;
        fail(503, 'unavailable');
      }
      if (current?.audiences !== undefined && current.campuses !== undefined &&
          (!sameStringSet(current.audiences, input.settings.audiences) || !sameStringSet(current.campuses, input.settings.campuses))) {
        fail(403, 'forbidden');
      }
    }
  };

  const rawRoutes: RouteDefinition[] = [
    {
      // What is waiting. Read-only: it leases nothing. Bananabot's queues and schedules live in Dots.
      pattern: '/v1/steward/work',
      methods: {
        GET: workerRoute(auth, S.gapsRead, async (worker) =>
          jsonResponse(200, { version: CONTROL_PLANE_VERSION, ...(await plane.waiting(worker)) })),
      },
    },
    {
      pattern: '/v1/steward/gaps',
      methods: {
        GET: workerRoute(auth, S.gapsRead, async (worker, request) =>
          jsonResponse(200, await plane.listGaps(worker, gapFilter(new URL(request.url))))),
      },
    },
    {
      pattern: '/v1/steward/gaps/:caseId',
      methods: {
        GET: workerRoute(auth, S.gapsRead, async (worker, _request, params) =>
          jsonResponse(200, await plane.readGap(worker, uuidParam(params, 'caseId')))),
      },
    },
    {
      pattern: '/v1/steward/gaps/:caseId/status',
      methods: {
        POST: workerRoute(auth, S.gapsWrite, async (worker, request, params) =>
          jsonResponse(200, await plane.updateGap(worker, uuidParam(params, 'caseId'), await body(request, Progress)))),
      },
    },
    {
      pattern: '/v1/steward/gaps/:caseId/outcome',
      methods: {
        POST: workerRoute(auth, S.gapsWrite, async (worker, request, params) =>
          jsonResponse(200, await plane.resolve(worker, uuidParam(params, 'caseId'), await body(request, Resolve)))),
      },
    },
    {
      pattern: '/v1/steward/gaps/:caseId/follow-ups',
      methods: {
        POST: workerRoute(auth, S.gapsWrite, async (worker, request, params) => {
          const result = await plane.followUp(worker, uuidParam(params, 'caseId'), await body(request, FollowUp));
          return jsonResponse(result.queued ? 201 : 200, result);
        }),
      },
    },
    {
      pattern: '/v1/steward/chat-messages',
      methods: {
        // The scope depends on the recipient: `gaps:write` for the asker, `escalations:write` for a space.
        POST: workerRoute(auth, null, async (worker, request) => {
          const input = await body(request, Chat);
          requireScope(worker, input.recipient.kind === 'space' ? S.ask : S.gapsWrite);
          // Naming a question means reading it to check the message against it, so a space
          // message that names one needs the questions scope too.
          if (input.recipient.kind === 'space' && input.recipient.caseId !== undefined) requireScope(worker, S.gapsWrite);
          // A worker held to a list of tools gets here the same limits as through MCP: writing to an
          // asker is a follow-up, and naming a question reads it.
          if (workerToolLimits !== undefined && workerToolLimits.subjects.has(worker.principal.id)) {
            if (input.recipient.kind === 'asker' && !workerToolLimits.tools.has('questions_post_follow_up')) fail(403, 'forbidden');
            if (input.recipient.kind === 'space' && input.recipient.caseId !== undefined && !workerToolLimits.tools.has('questions_read')) fail(403, 'forbidden');
          }
          const result = await plane.chat(worker, input);
          return jsonResponse(result.created ? 201 : 200, result);
        }),
      },
    },
    {
      pattern: '/v1/steward/articles',
      methods: {
        GET: workerRoute(auth, S.knowledgeRead, async (worker, request) => {
          const url = new URL(request.url);
          const state = StateSetting.or(z.literal('all')).safeParse(url.searchParams.get('state') ?? 'active');
          if (!state.success) fail(400, 'invalid_request', ['state']);
          return jsonResponse(200, await plane.searchArticles(worker, {
            q: (url.searchParams.get('q') ?? '').slice(0, 200), state: state.data,
            limit: Math.max(1, intParam(url, 'limit', 25, 100)), offset: intParam(url, 'offset', 0, 10_000),
          }));
        }),
      },
    },
    {
      pattern: '/v1/steward/articles/:id',
      methods: {
        GET: workerRoute(auth, S.knowledgeRead, async (worker, _request, params) =>
          jsonResponse(200, await plane.article(worker, uuidParam(params, 'id')))),
      },
    },
    {
      pattern: '/v1/steward/articles/:id/revisions/:revisionId',
      methods: {
        GET: workerRoute(auth, S.knowledgeRead, async (worker, _request, params) =>
          jsonResponse(200, await plane.revision(worker, uuidParam(params, 'id'), uuidParam(params, 'revisionId')))),
      },
    },
    {
      pattern: '/v1/steward/publish',
      methods: {
        POST: workerRoute(auth, S.knowledgePublish, async (worker, request) => {
          const input = await body(request, Publish, 262_144);
          await checkPublishPolicy(worker, input);
          return published(await plane.publish(worker, input));
        }),
      },
    },
    {
      pattern: '/v1/steward/rollback',
      methods: {
        POST: workerRoute(auth, S.knowledgePublish, async (worker, request) => {
          const { keepScope, ...input } = await body(request, Rollback);
          const locked = workerToolLimits !== undefined && workerToolLimits.subjects.has(worker.principal.id) &&
            workerToolLimits.forbidAudienceChange;
          return published(await plane.rollback(worker, { ...input, ...(locked || keepScope === true ? { keepScope: true } : {}) }));
        }),
      },
    },
    {
      pattern: '/v1/steward/deprecate',
      methods: {
        POST: workerRoute(auth, S.knowledgePublish, async (worker, request) =>
          published(await plane.deprecate(worker, await body(request, Deprecate)))),
      },
    },
    {
      pattern: '/v1/steward/age-articles',
      methods: { POST: workerRoute(auth, S.knowledgePublish, async (worker) => jsonResponse(200, await plane.ageArticles(worker))) },
    },
    {
      pattern: '/v1/steward/articles/:id/review',
      methods: { POST: workerRoute(auth, S.knowledgePublish, async (worker, request, params) => {
        const input = await body(request, z.object({ revisionId: uuid }).strict());
        return jsonResponse(200, await plane.confirmReview(worker, uuidParam(params, 'id'), input.revisionId));
      }) },
    },
    {
      pattern: '/v1/steward/articles/:id/endorse',
      methods: { POST: workerRoute(auth, S.knowledgePublish, async (worker, request, params) => {
        const input = await body(request, z.object({ revisionId: uuid, withdraw: z.boolean().optional() }).strict());
        return jsonResponse(200, await plane.endorse(worker, uuidParam(params, 'id'), input.revisionId, input.withdraw));
      }) },
    },
    {
      pattern: '/v1/steward/suggestions',
      methods: { GET: workerRoute(auth, S.knowledgeRead, async (worker) => jsonResponse(200, await plane.suggestions(worker))) },
    },
    {
      pattern: '/v1/steward/suggestions/:id',
      methods: { POST: workerRoute(auth, S.knowledgePublish, async (worker, request, params) => {
        const input = await body(request, z.discriminatedUnion('action', [
          z.object({ action: z.literal('publish') }).strict(),
          z.object({ action: z.enum(['reject', 'follow-up']), note: text(600) }).strict(),
        ]));
        const id = uuidParam(params, 'id');
        if (input.action === 'publish') return published(await plane.publishSuggestion(worker, id));
        return jsonResponse(200, await plane.returnSuggestion(worker, id, input.action, input.note));
      }) },
    },
    {
      pattern: '/v1/steward/sources',
      methods: {
        GET: workerRoute(auth, S.knowledgeRead, async (worker) => jsonResponse(200, await plane.sources(worker))),
      },
    },
    {
      pattern: '/v1/steward/sources/:sourceId',
      methods: {
        PUT: workerRoute(auth, S.knowledgePublish, async (worker, request, params) => {
          const id = slugId.safeParse(params['sourceId'] ?? '');
          if (!id.success) fail(404, 'not_found');
          const result = await plane.putSource(worker, id.data, await body(request, Source));
          return jsonResponse(result.created ? 201 : 200, result);
        }),
      },
    },
    {
      pattern: '/v1/steward/assets',
      methods: {
        POST: workerRoute(auth, S.knowledgePublish, async (worker, request) => {
          const result = await plane.uploadAsset(worker, await body(request, Asset, 3_000_000));
          return jsonResponse(result.created ? 201 : 200, result);
        }),
      },
    },
    {
      pattern: '/v1/steward/signals',
      methods: {
        GET: workerRoute(auth, S.signals, async (worker) => jsonResponse(200, await plane.signals(worker))),
      },
    },
    {
      pattern: '/v1/steward/activity',
      methods: {
        POST: workerRoute(auth, S.activity, async (worker, request) => {
          const result = await plane.emitActivity(worker, await body(request, Activity));
          if (result.accepted) return jsonResponse(201, result);
          return result.reason === 'stale' ? jsonResponse(409, { error: 'stale' }) : jsonResponse(200, result);
        }),
      },
    },
    {
      pattern: '/v1/steward/health',
      methods: {
        GET: workerRoute(auth, S.health, async (worker) =>
          jsonResponse(200, { version: CONTROL_PLANE_VERSION, ...(await plane.health(worker)) })),
      },
    },
  ];
  if (workerToolLimits === undefined) return rawRoutes;
  return rawRoutes.map((route) => {
    const wrapped: Record<string, RouteHandler> = {};
    for (const [method, handler] of Object.entries(route.methods)) {
      if (handler === undefined) continue;
      const toolName = ROUTE_TOOL_NAME.get(`${method} ${route.pattern}`);
      wrapped[method] = async (request, params) => {
        const worker = await auth.worker(request);
        if (worker !== null && workerToolLimits.subjects.has(worker.principal.id)) {
          if (toolName === undefined || !workerToolLimits.tools.has(toolName)) {
            return jsonResponse(403, { error: 'forbidden' });
          }
        }
        return handler(request, params);
      };
    }
    return { pattern: route.pattern, methods: wrapped };
  });
}
