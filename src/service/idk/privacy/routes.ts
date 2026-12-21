import type { z } from 'zod';
import { IdentityUnavailableError, type PersonContext } from '../../../ports/idk/request-context.js';
import { jsonResponse, type RouteDefinition, type RouteHandler, type RouteParams } from '../../router.js';
import { scopeOf } from '../ask/conversations.js';
import { readAtMost } from '../ask/routes.js';
import type { AskDependencies } from '../ask/dependencies.js';
import { AssertBodySchema, ChallengeBodySchema, DeviceKeys, deviceKeysOf, RegisterBodySchema } from './device-keys.js';
import { accessLogOf, ReasonBodySchema, tracedConversationRead } from './traced-read.js';

/**
 * Privacy routes (docs/architecture/idk-api.md, "Privacy"):
 *
 * - `GET /v1/me/privacy`: the person's passkeys for device protection and their access log.
 * - `POST /v1/me/device-keys/challenge`, `POST /v1/me/device-keys`, `POST /v1/me/device-keys/assert`,
 *   `DELETE /v1/me/device-keys/:id`: turning device protection on, checking a passkey, turning one off.
 * - `POST /v1/admin/conversations/:ownerId/:id/read`: the traced read. `operate` only; anyone else,
 *   signed in, gets `404` as if the address did not exist.
 */

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const JSON_LIMIT = 32 * 1024;

class BadBody extends Error {}

async function body<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const type = request.headers.get('content-type') ?? '';
  if (!type.toLowerCase().startsWith('application/json')) throw new BadBody();
  // Bytes, not characters, and never more than the limit read.
  const bytes = await readAtMost(request, JSON_LIMIT);
  if (bytes === null) throw new BadBody();
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new BadBody();
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new BadBody();
  return parsed.data;
}

export function createPrivacyRoutes(deps: AskDependencies, clock: { now: () => number; newId: () => string }): RouteDefinition[] {
  const keys = new DeviceKeys(deps.db, deps.serviceOrigin, clock.now, clock.newId);

  /** `capability` missing: `403`, or `404` for the operator's address, which nobody else may know of. */
  const person = (capability: 'ask' | 'operate' | null, handle: (request: Request, params: RouteParams, who: PersonContext) => Promise<Response>): RouteHandler =>
    async (request, params) => {
      let who: PersonContext | null;
      try {
        who = await deps.authenticate.person(request);
      } catch (error) {
        if (error instanceof IdentityUnavailableError) return jsonResponse(503, { error: 'unavailable' });
        who = null;
      }
      if (who === null) return jsonResponse(401, { error: 'signed_out' });
      if (capability !== null && !who.capabilities.has(capability)) {
        return capability === 'operate' ? jsonResponse(404, { error: 'not_found' }) : jsonResponse(403, { error: 'forbidden' });
      }
      if (UNSAFE.has(request.method) && request.headers.get('origin') !== deps.serviceOrigin) {
        return jsonResponse(403, { error: 'origin_not_allowed' });
      }
      try {
        return await handle(request, params, who);
      } catch (error) {
        if (error instanceof BadBody) return jsonResponse(400, { error: 'invalid_request' });
        return jsonResponse(500, { error: 'unavailable' });
      }
    };

  return [
    {
      pattern: '/v1/me/privacy',
      methods: {
        // Who opened their conversations, and the passkeys they hold, stay theirs to see and turn
        // off after they can no longer ask: an operator can still read those conversations then.
        GET: person(null, async (_request, _params, who) => {
          const settings = await deps.db.transaction(scopeOf(who), async (tx) => ({
            deviceKeys: await deviceKeysOf(tx, who.principal.id),
            accessLog: await accessLogOf(tx, who.principal.id),
          }));
          return jsonResponse(200, settings);
        }),
      },
    },
    {
      pattern: '/v1/me/device-keys/challenge',
      methods: {
        POST: person('ask', async (request, _params, who) => {
          const input = await body(request, ChallengeBodySchema);
          return jsonResponse(200, await keys.challenge(who, input.purpose));
        }),
      },
    },
    {
      pattern: '/v1/me/device-keys',
      methods: {
        POST: person('ask', async (request, _params, who) => {
          const result = await keys.register(who, await body(request, RegisterBodySchema));
          return result.ok ? jsonResponse(201, { deviceKey: result.value }) : jsonResponse(result.status, { error: result.error });
        }),
      },
    },
    {
      pattern: '/v1/me/device-keys/assert',
      methods: {
        POST: person('ask', async (request, _params, who) => {
          const result = await keys.assert(who, await body(request, AssertBodySchema));
          return result.ok ? jsonResponse(200, result.value) : jsonResponse(result.status, { error: result.error });
        }),
      },
    },
    {
      pattern: '/v1/me/device-keys/:id',
      methods: {
        DELETE: person(null, async (_request, params, who) => {
          const done = await keys.disable(who, params['id'] ?? '');
          return done ? jsonResponse(200, { disabled: true }) : jsonResponse(404, { error: 'not_found' });
        }),
      },
    },
    {
      pattern: '/v1/admin/conversations/:ownerId/:id/read',
      methods: {
        POST: person('operate', async (request, params, who) => {
          const input = await body(request, ReasonBodySchema);
          const result = await tracedConversationRead({ db: deps.db, sealer: deps.sealer, now: clock.now }, who,
            params['ownerId'] ?? '', params['id'] ?? '', input.reason);
          const never = { 'cache-control': 'no-store, private', pragma: 'no-cache' };
          if (result.kind === 'too_many') return jsonResponse(429, { error: 'too_many' }, never);
          if (result.kind === 'not_found') return jsonResponse(404, { error: 'not_found' }, never);
          if (result.kind === 'device_locked') {
            return jsonResponse(409, {
              error: 'device_protected',
              accessId: result.accessId,
              detail: ['This conversation is locked to the person’s own devices. idk holds nothing it can open. The attempt is in their access log.'],
            }, never);
          }
          return jsonResponse(200, { accessId: result.accessId, conversation: result.conversation }, never);
        }),
      },
    },
  ];
}
