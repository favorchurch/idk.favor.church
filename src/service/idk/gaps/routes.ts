import { z } from 'zod';
import type { RequestAuthenticator } from '../../../ports/idk/request-context.js';
import { jsonResponse, type RouteDefinition } from '../../router.js';
import { fail, personRoute, readJson, uuidParam } from '../steward/http.js';
import { CONVERSATION_MAX_CHARS, type GapIntake } from './intake.js';

/** The person's side of sending a question to Bananabot. docs/architecture/idk-api.md. */

// Room for a device-protected conversation's own messages, which only the browser can supply.
const BODY_MAX = 131_072;
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const Choice = z.object({
  shared: z.enum(['summary', 'conversation']),
  summary: z.string().max(4000).optional(),
  attachmentIds: z.array(uuid).max(20).default([]),
  /**
   * Device protection only, with `conversation`: the messages the person chose to send, opened by their browser.
   * Bounded loosely here and by the body size: the service measures the conversation as a whole and
   * says to send a summary instead, which a bare refusal here would not.
   */
  messages: z.array(z.object({ from: z.enum(['you', 'idk']), text: z.string().max(CONVERSATION_MAX_CHARS) }).strict()).max(1000).optional(),
}).strict();
const Send = Choice.extend({ digest: z.string().regex(/^[a-f0-9]{64}$/) }).strict();

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) fail(400, 'invalid_request');
  return result.data;
}

export interface GapRouteOptions {
  readonly auth: RequestAuthenticator;
  readonly intake: GapIntake;
  readonly serviceOrigin: string | null;
}

export function gapRoutes({ auth, intake, serviceOrigin }: GapRouteOptions): RouteDefinition[] {
  return [
    {
      pattern: '/v1/conversations/:id/gaps/preview',
      methods: {
        POST: personRoute(auth, serviceOrigin, async (person, request, params) => {
          const choice = parse(Choice, await readJson(request, BODY_MAX));
          return jsonResponse(200, await intake.preview(person, uuidParam(params, 'id'), choice));
        }),
      },
    },
    {
      pattern: '/v1/conversations/:id/gaps',
      methods: {
        POST: personRoute(auth, serviceOrigin, async (person, request, params) => {
          const body = parse(Send, await readJson(request, BODY_MAX));
          const { receipt, created } = await intake.send(person, uuidParam(params, 'id'), body);
          return jsonResponse(created ? 201 : 200, { receipt });
        }),
      },
    },
    {
      pattern: '/v1/me/gaps',
      methods: {
        GET: personRoute(auth, serviceOrigin, async (person) => jsonResponse(200, { gaps: await intake.list(person) })),
      },
    },
    {
      pattern: '/v1/me/gaps/:id/withdraw',
      methods: {
        POST: personRoute(auth, serviceOrigin, async (person, _request, params) =>
          jsonResponse(200, { receipt: await intake.withdraw(person, uuidParam(params, 'id')) })),
      },
    },
  ];
}
