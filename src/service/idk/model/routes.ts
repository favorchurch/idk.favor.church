import { z } from 'zod';
import { IdentityUnavailableError, type RequestAuthenticator, type PersonContext } from '../../../ports/idk/request-context.js';
import { jsonResponse, type RouteDefinition, type RouteHandler } from '../../router.js';
import { BodyError, readJson } from '../knowledge/http.js';
import { ADMIN_KEY_PATTERN, API_KEY_PATTERN, type ModelSettings } from './settings.js';

/**
 * Model settings routes (docs/architecture/idk-api.md, "Model"). `operate` only: a signed-in person
 * without it gets `404`, as if the address did not exist; signed out gets `401`. Every answer,
 * including every refusal, is `no-store`. No answer carries the key or anything derived from it.
 *
 * - `GET /v1/admin/model`
 * - `PUT /v1/admin/model/credential` `{ apiKey }`
 * - `DELETE /v1/admin/model/credential`
 * - `POST /v1/admin/model/live` `{ on }`
 */

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const BODY_LIMIT = 4 * 1024;
const NEVER = { 'cache-control': 'no-store, private', pragma: 'no-cache' };

class BadBody extends Error {}

async function body<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const type = request.headers.get('content-type') ?? '';
  if (type.split(';')[0]?.trim().toLowerCase() !== 'application/json') throw new BadBody();
  const parsed = schema.safeParse(await readJson(request, BODY_LIMIT));
  if (!parsed.success) throw new BadBody();
  return parsed.data;
}

// A failed check says only that the key is not acceptable; it never repeats any of it.
const KeyBody = z.object({ apiKey: z.string().regex(API_KEY_PATTERN) }).strict();
const LiveBody = z.object({ on: z.boolean() }).strict();
const AdminKeyBody = z.object({ apiKey: z.string().regex(ADMIN_KEY_PATTERN) }).strict();

export interface ModelRoutesOptions {
  readonly authenticate: RequestAuthenticator;
  readonly serviceOrigin: string;
  readonly settings: ModelSettings;
}

export function createModelRoutes(options: ModelRoutesOptions): RouteDefinition[] {
  const operator = (handle: (request: Request, who: PersonContext) => Promise<Response>): RouteHandler =>
    async (request) => {
      let who: PersonContext | null;
      try {
        who = await options.authenticate.person(request);
      } catch (error) {
        if (error instanceof IdentityUnavailableError) return jsonResponse(503, { error: 'unavailable' }, NEVER);
        who = null;
      }
      if (who === null) return jsonResponse(401, { error: 'signed_out' }, NEVER);
      if (!who.capabilities.has('operate')) return jsonResponse(404, { error: 'not_found' }, NEVER);
      if (UNSAFE.has(request.method) && request.headers.get('origin') !== options.serviceOrigin) {
        return jsonResponse(403, { error: 'origin_not_allowed' }, NEVER);
      }
      try {
        return await handle(request, who);
      } catch (error) {
        if (error instanceof BadBody || error instanceof BodyError) return jsonResponse(400, { error: 'invalid_request' }, NEVER);
        return jsonResponse(500, { error: 'unavailable' }, NEVER);
      }
    };

  return [
    {
      pattern: '/v1/admin/model',
      methods: {
        GET: operator(async (_request, who) => jsonResponse(200, await options.settings.status(who), NEVER)),
      },
    },
    {
      pattern: '/v1/admin/model/credential',
      methods: {
        PUT: operator(async (request, who) => {
          const input = await body(request, KeyBody);
          await options.settings.setCredential(who, input.apiKey);
          return jsonResponse(200, await options.settings.status(who), NEVER);
        }),
        DELETE: operator(async (_request, who) => {
          await options.settings.clearCredential(who);
          return jsonResponse(200, await options.settings.status(who), NEVER);
        }),
      },
    },
    {
      pattern: '/v1/admin/model/admin-credential',
      methods: {
        PUT: operator(async (request, who) => {
          const input = await body(request, AdminKeyBody);
          await options.settings.setAdminCredential(who, input.apiKey);
          return jsonResponse(200, await options.settings.status(who), NEVER);
        }),
        DELETE: operator(async (_request, who) => {
          await options.settings.clearAdminCredential(who);
          return jsonResponse(200, await options.settings.status(who), NEVER);
        }),
      },
    },
    {
      pattern: '/v1/admin/model/provider-exhaustion',
      methods: {
        DELETE: operator(async (_request, who) => {
          await options.settings.clearProviderExhaustion(who);
          return jsonResponse(200, await options.settings.status(who), NEVER);
        }),
      },
    },
    {
      pattern: '/v1/admin/model/live',
      methods: {
        POST: operator(async (request, who) => {
          const input = await body(request, LiveBody);
          const result = await options.settings.setLive(who, input.on);
          if (result.kind === 'key_not_set') return jsonResponse(409, { error: 'key_not_set' }, NEVER);
          if (result.kind === 'not_available') return jsonResponse(409, { error: 'live_not_available' }, NEVER);
          return jsonResponse(200, await options.settings.status(who), NEVER);
        }),
      },
    },
  ];
}
