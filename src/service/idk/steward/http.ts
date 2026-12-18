import type { ActorScope } from '../../../ports/idk/database.js';
import { IdentityUnavailableError, type PersonContext, type RequestAuthenticator, type WorkerContext } from '../../../ports/idk/request-context.js';
import { jsonResponse, type RouteHandler, type RouteParams } from '../../router.js';
import { readAtMost } from '../ask/routes.js';

/** Small HTTP helpers shared by the steward lane's routes. Errors are `{ error, detail? }`. */

export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, readonly detail: readonly string[] = []) {
    super(code);
  }
}

export function fail(status: number, code: string, detail: readonly string[] = []): never {
  throw new HttpError(status, code, detail);
}

export async function readJson(request: Request, maxBytes: number): Promise<unknown> {
  const type = request.headers.get('content-type') ?? '';
  if (!/^application\/json\b/i.test(type)) fail(415, 'json_only');
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > maxBytes) fail(413, 'too_large');
  // Stop reading at the limit: a body sent with no length is never read whole first.
  const bytes = await readAtMost(request, maxBytes);
  if (bytes === null) fail(413, 'too_large');
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
  } catch {
    return fail(400, 'invalid_json');
  }
}

function respond(error: unknown): Response {
  if (error instanceof IdentityUnavailableError) return jsonResponse(503, { error: 'unavailable' });
  if (error instanceof HttpError) {
    return jsonResponse(error.status, error.detail.length > 0 ? { error: error.code, detail: error.detail } : { error: error.code });
  }
  return jsonResponse(500, { error: 'unavailable' });
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * A person route: a verified person session, and for unsafe methods the service's own origin.
 * A worker credential is not a person session and gets `401 signed_out`.
 */
export function personRoute(auth: RequestAuthenticator, serviceOrigin: string | null,
  handle: (person: PersonContext, request: Request, params: RouteParams) => Promise<Response>): RouteHandler {
  return async (request, params) => {
    try {
      const person = await auth.person(request);
      if (person === null) return jsonResponse(401, { error: 'signed_out' });
      if (UNSAFE.has(request.method) && (serviceOrigin === null || request.headers.get('origin') !== serviceOrigin)) {
        return jsonResponse(403, { error: 'origin_not_allowed' });
      }
      return await handle(person, request, params);
    } catch (error) {
      return respond(error);
    }
  };
}

/**
 * A control-plane route: a worker credential holding `scope`. A person session gets `401`. A null
 * scope means the handler checks it with `requireScope` once it knows which one applies.
 */
export function workerRoute(auth: RequestAuthenticator, scope: string | null,
  handle: (worker: WorkerContext, request: Request, params: RouteParams) => Promise<Response>): RouteHandler {
  return async (request, params) => {
    try {
      const worker = await auth.worker(request);
      if (worker === null) return jsonResponse(401, { error: 'unauthorized' });
      if (scope !== null && !worker.scopes.has(scope)) return jsonResponse(403, { error: 'forbidden' });
      return await handle(worker, request, params);
    } catch (error) {
      return respond(error);
    }
  };
}

export function requireScope(worker: WorkerContext, scope: string): void {
  if (!worker.scopes.has(scope)) fail(403, 'forbidden');
}

export function personScope(person: PersonContext): ActorScope {
  return {
    role: 'app', actorId: person.principal.id, audiences: [...person.audiences],
    ...(person.knowledge === undefined ? {} : { knowledge: person.knowledge }),
  };
}

export function workerScope(worker: WorkerContext): ActorScope {
  return { role: 'worker', actorId: worker.principal.id, audiences: [] };
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function uuidParam(params: RouteParams, name: string): string {
  const value = params[name] ?? '';
  if (!UUID.test(value)) fail(404, 'not_found');
  return value.toLowerCase();
}

export const iso = (value: string | Date | null): string | null =>
  value === null ? null : (value instanceof Date ? value : new Date(value)).toISOString();
