import { z } from 'zod';
import { b3Kinds } from '../../../domain/idk/activity.js';
import { escalationReasons, gapTriages, stewardSettableStatuses } from '../../../domain/idk/steward.js';
import type { PublishOutcome } from '../../../ports/idk/publisher.js';
import type { RequestAuthenticator } from '../../../ports/idk/request-context.js';
import { jsonResponse, type RouteDefinition } from '../../router.js';
import type { StewardControlPlane } from './control-plane.js';
import { fail, readJson, uuidParam, workerRoute } from './http.js';

/**
 * `/v1/steward/*`: the control plane's HTTP face. Worker credential only, one scope per route;
 * a person session is refused before anything is read. docs/architecture/idk-steward.md lists the
 * scopes and what each route writes.
 */
export const STEWARD_SCOPES = {
  work: 'steward:work',
  gapsRead: 'gaps:read',
  gapsWrite: 'gaps:write',
  knowledgeRead: 'knowledge:read',
  knowledgePublish: 'knowledge:publish',
  escalate: 'escalations:raise',
  signals: 'signals:read',
  activity: 'activity:emit',
  notices: 'notices:send',
  health: 'health:read',
} as const;

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const text = (max: number) => z.string().trim().min(1).max(max);

const Fence = z.object({ fence: z.number().int().positive() }).strict();
const Failure = Fence.extend({ error: text(500), retryable: z.boolean().default(true) }).strict();
const GapStatusBody = z.object({
  status: z.enum(stewardSettableStatuses),
  triage: z.enum(gapTriages).optional(),
  outcome: text(600).optional(),
  articleId: uuid.optional(),
  workItemId: uuid.optional(),
}).strict();
const WorkItem = z.object({ title: text(120), body: text(4000) }).strict();
const Notice = z.object({ text: text(1000), caseId: uuid.optional() }).strict();
const Publish = z.object({
  articleId: uuid,
  baseRevisionId: uuid.nullable(),
  title: text(200),
  summary: z.string().max(600),
  blocks: z.array(z.unknown()).max(400),
  change: z.enum(['published', 'updated', 'corrected', 'rolled-back']),
  note: z.string().max(600),
  sources: z.array(z.object({ sourceId: text(120), sourceVersion: text(120), evidenceId: text(200) }).strict()).max(50),
}).strict();
const Rollback = z.object({ articleId: uuid, expectedRevisionId: uuid, reason: text(600) }).strict();
const Escalation = z.object({
  articleId: uuid,
  reason: z.enum(escalationReasons),
  summary: text(600),
  why: text(1200),
  evidence: z.array(z.object({ source: text(200), kind: text(60), says: text(1200) }).strict()).max(20),
  proposalRevisionId: uuid.optional(),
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

export function stewardRoutes({ auth, plane }: { auth: RequestAuthenticator; plane: StewardControlPlane }): RouteDefinition[] {
  const S = STEWARD_SCOPES;
  return [
    {
      pattern: '/v1/steward/work',
      methods: {
        GET: workerRoute(auth, S.work, async (worker, request) => {
          const raw = Number(new URL(request.url).searchParams.get('limit') ?? '5');
          const limit = Number.isInteger(raw) && raw > 0 ? Math.min(raw, 20) : 5;
          const jobs = await plane.lease(worker, limit);
          return jsonResponse(200, { jobs: jobs.map(({ id, kind, payload, fence, attempts, leaseUntil }) =>
            ({ id, kind, payload, fence, attempts, leaseUntil })) });
        }),
      },
    },
    {
      pattern: '/v1/steward/jobs/:id/complete',
      methods: {
        POST: workerRoute(auth, S.work, async (worker, request, params) => {
          const { fence } = await body(request, Fence);
          await plane.complete(worker, uuidParam(params, 'id'), fence);
          return jsonResponse(200, { state: 'done' });
        }),
      },
    },
    {
      pattern: '/v1/steward/jobs/:id/fail',
      methods: {
        POST: workerRoute(auth, S.work, async (worker, request, params) => {
          const input = await body(request, Failure);
          const state = await plane.fail(worker, uuidParam(params, 'id'), input.fence, input.error, input.retryable);
          return jsonResponse(200, { state });
        }),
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
          jsonResponse(200, await plane.updateGap(worker, uuidParam(params, 'caseId'), await body(request, GapStatusBody)))),
      },
    },
    {
      pattern: '/v1/steward/gaps/:caseId/work-items',
      methods: {
        POST: workerRoute(auth, S.gapsWrite, async (worker, request, params) =>
          jsonResponse(201, await plane.openWorkItem(worker, uuidParam(params, 'caseId'), await body(request, WorkItem)))),
      },
    },
    {
      pattern: '/v1/steward/notices',
      methods: {
        POST: workerRoute(auth, S.notices, async (worker, request) =>
          jsonResponse(201, await plane.notice(worker, await body(request, Notice)))),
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
        POST: workerRoute(auth, S.knowledgePublish, async (worker, request) =>
          published(await plane.publish(worker, await body(request, Publish, 262_144)))),
      },
    },
    {
      pattern: '/v1/steward/rollback',
      methods: {
        POST: workerRoute(auth, S.knowledgePublish, async (worker, request) =>
          published(await plane.rollback(worker, await body(request, Rollback)))),
      },
    },
    {
      pattern: '/v1/steward/escalations',
      methods: {
        POST: workerRoute(auth, S.escalate, async (worker, request) =>
          jsonResponse(201, await plane.escalate(worker, await body(request, Escalation, 65_536)))),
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
        GET: workerRoute(auth, S.health, async (worker) => jsonResponse(200, await plane.health(worker))),
      },
    },
  ];
}
