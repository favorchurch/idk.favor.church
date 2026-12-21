// Small, strict HTTP helpers for the knowledge routes. No framework.
import type { ActorScope } from '../../../ports/idk/database.js';
import { IdentityUnavailableError, type PersonContext, type RequestAuthenticator } from '../../../ports/idk/request-context.js';
import { jsonResponse } from '../../router.js';

export const notFound = (): Response => jsonResponse(404, { error: 'not_found' });
export const signedOut = (): Response => jsonResponse(401, { error: 'signed_out' });
export const badRequest = (detail: readonly string[] = []): Response =>
  jsonResponse(400, detail.length > 0 ? { error: 'bad_request', detail } : { error: 'bad_request' });
export const forbidden = (): Response => jsonResponse(403, { error: 'forbidden' });
export const conflict = (error: string, detail: readonly string[] = []): Response =>
  jsonResponse(409, detail.length > 0 ? { error, detail } : { error });
export const invalid = (detail: readonly string[]): Response => jsonResponse(422, { error: 'invalid', detail });
export const noContent = (): Response => new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
export const ok = (body: unknown): Response => jsonResponse(200, body);

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Unsafe methods need the request's own origin (the API map's same-origin rule). */
export function sameOrigin(request: Request): boolean {
  if (!UNSAFE.has(request.method)) return true;
  const origin = request.headers.get('origin');
  return origin !== null && origin === new URL(request.url).origin;
}

/** The person's transaction scope: the app role, their id, the tiers they may read now. */
export const personScope = (person: PersonContext): ActorScope => ({
  role: 'app',
  actorId: person.principal.id,
  audiences: [...person.audiences],
  ...(person.knowledge === undefined ? {} : { knowledge: person.knowledge }),
});

export class BodyError extends Error {
  constructor(readonly response: Response) {
    super('Request body refused.');
  }
}

/** A JSON object body, read up to `cap` bytes. Anything else is refused before it is parsed. */
export async function readJson(request: Request, cap: number): Promise<Record<string, unknown>> {
  const type = request.headers.get('content-type') ?? '';
  if (!/^application\/json\b/i.test(type)) throw new BodyError(jsonResponse(415, { error: 'unsupported_media_type' }));
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > cap) throw new BodyError(jsonResponse(413, { error: 'too_large' }));
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader !== undefined) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > cap) {
        await reader.cancel().catch(() => undefined);
        throw new BodyError(jsonResponse(413, { error: 'too_large' }));
      }
      chunks.push(value);
    }
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new BodyError(badRequest(['The body is not JSON.']));
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new BodyError(badRequest(['The body must be a JSON object.']));
  }
  return parsed as Record<string, unknown>;
}

export type PersonHandler = (request: Request, params: Readonly<Record<string, string>>, person: PersonContext) => Promise<Response>;

/**
 * A person route: same-origin for unsafe methods, a verified person session, then the handler.
 * Signed out answers 401 with nothing else. A body problem answers with its own response, and any
 * other failure answers 500 `unavailable` (503 when identity could not be checked).
 */
export function personRoute(auth: RequestAuthenticator, handler: PersonHandler) {
  return async (request: Request, params: Readonly<Record<string, string>>): Promise<Response> => {
    if (!sameOrigin(request)) return jsonResponse(403, { error: 'origin_not_allowed' });
    let person: PersonContext | null;
    try {
      person = await auth.person(request);
    } catch (error) {
      if (error instanceof IdentityUnavailableError) return jsonResponse(503, { error: 'unavailable' });
      person = null;
    }
    if (person === null) return signedOut();
    try {
      return await handler(request, params, person);
    } catch (error) {
      if (error instanceof BodyError) return error.response;
      // Like every other lane: an outage is said as one, and nothing of the error leaves the service.
      if (error instanceof IdentityUnavailableError) return jsonResponse(503, { error: 'unavailable' });
      return jsonResponse(500, { error: 'unavailable' });
    }
  };
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const iso = (value: unknown): string => (value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString());
export const isoOrNull = (value: unknown): string | null => (value === null || value === undefined ? null : iso(value));
