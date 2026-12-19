import { z } from 'zod';
import { IdentityUnavailableError, type RequestAuthenticator, type PersonContext } from '../../../ports/idk/request-context.js';
import { jsonResponse, type RouteDefinition, type RouteHandler } from '../../router.js';
import { readJson } from '../knowledge/http.js';
import type { UsageService } from './usage.js';

const NEVER = { 'cache-control': 'no-store, private', pragma: 'no-cache' };
const Settings = z.object({
  // Kept to four decimal places, as stored: a smaller amount would round to zero and be refused there.
  limitUsd: z.number().finite().min(0.0001).max(1_000_000), resetDay: z.number().int().min(1).max(31),
  resetHour: z.number().int().min(0).max(23), resetMinute: z.number().int().min(0).max(59),
}).strict();

export function createUsageRoutes(auth: RequestAuthenticator, origin: string, usage: UsageService): RouteDefinition[] {
  const authorized = (capability: 'ask' | 'operate', handle: (request: Request, person: PersonContext) => Promise<Response>): RouteHandler => async (request) => {
    let person: PersonContext | null;
    try { person = await auth.person(request); } catch (error) {
      if (error instanceof IdentityUnavailableError) return jsonResponse(503, { error: 'unavailable' }, NEVER);
      person = null;
    }
    if (person === null) return jsonResponse(401, { error: 'signed_out' }, NEVER);
    if (!person.capabilities.has(capability)) return jsonResponse(404, { error: 'not_found' }, NEVER);
    if (request.method !== 'GET' && request.headers.get('origin') !== origin) return jsonResponse(403, { error: 'origin_not_allowed' }, NEVER);
    try { return await handle(request, person); } catch { return jsonResponse(503, { error: 'unavailable' }, NEVER); }
  };
  return [
    { pattern: '/v1/usage', methods: { GET: authorized('ask', async () => {
      const [reading, availability] = await Promise.all([usage.read(), usage.availability()]);
      // Stopped: it starts again when the stop's own period ends. Otherwise the percent is of the
      // configured period, so it resets when that period does.
      return jsonResponse(200, { percent: availability.reason !== null ? 100 : reading.percent, resetsAt: availability.reason !== null ? availability.resetsAt : reading.resetsAt, updatedAt: reading.updatedAt }, NEVER);
    }) } },
    { pattern: '/v1/usage/availability', methods: { GET: authorized('ask', async () => jsonResponse(200, await usage.availability(), NEVER)) } },
    { pattern: '/v1/admin/model/usage', methods: {
      GET: authorized('operate', async () => {
        const [reading, availability] = await Promise.all([usage.read(), usage.availability()]);
        return jsonResponse(200, { ...reading, percent: availability.reason === null ? reading.percent : 100, resetsAt: availability.reason === null ? reading.resetsAt : availability.resetsAt }, NEVER);
      }),
      PUT: authorized('operate', async (request, person) => {
        if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') return jsonResponse(400, { error: 'invalid_request' }, NEVER);
        let parsed: unknown;
        try { parsed = await readJson(request, 4096); } catch { return jsonResponse(400, { error: 'invalid_request' }, NEVER); }
        const input = Settings.safeParse(parsed);
        if (!input.success) return jsonResponse(400, { error: 'invalid_request' }, NEVER);
        await usage.configure(person, input.data);
        const [reading, availability] = await Promise.all([usage.read(), usage.availability()]);
        return jsonResponse(200, { ...reading, percent: availability.reason === null ? reading.percent : 100, resetsAt: availability.reason === null ? reading.resetsAt : availability.resetsAt }, NEVER);
      }),
    } },
  ];
}
