import { createHash, timingSafeEqual } from 'node:crypto';
import { jsonResponse, type RouteDefinition, type RouteHandler } from '../../router.js';
import type { Batch } from './runner.js';

/**
 * `POST /internal/jobs/run?kind=`: runs one bounded batch of a scheduled kind. Authorized by the
 * cron secret alone, compared in constant time. A person session or a worker credential is not a
 * cron secret and gets nothing. GET is served too, because Vercel Cron calls with GET and
 * `Authorization: Bearer <CRON_SECRET>`.
 */
export interface CronRouteOptions {
  /** From `cronSecretFromEnv`. Unset or short: the route refuses everything. */
  readonly secret: string | undefined;
  readonly batches: Readonly<Record<string, Batch>>;
}

/**
 * The secret scheduled calls carry. Vercel Cron sends the value of the variable named exactly
 * `CRON_SECRET`, and nothing it sends comes from `IDK_CRON_SECRET`, so `CRON_SECRET` wins.
 * `IDK_CRON_SECRET` is still read for a deployment that set only that one.
 */
export function cronSecretFromEnv(env: Readonly<Record<string, string | undefined>>): string | undefined {
  return env['CRON_SECRET']?.trim() || env['IDK_CRON_SECRET']?.trim() || undefined;
}

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

export function cronSecretMatches(presented: string | null, secret: string | undefined): boolean {
  if (secret === undefined || secret.length < 32 || presented === null) return false;
  // Hash both sides so the comparison takes the same time whatever the lengths.
  return timingSafeEqual(digest(presented), digest(secret));
}

function bearer(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (header === null) return null;
  const match = /^Bearer (.+)$/.exec(header);
  return match?.[1] ?? null;
}

export function cronRoutes(options: CronRouteOptions): RouteDefinition[] {
  const run: RouteHandler = async (request) => {
    if (options.secret === undefined || options.secret.length < 32) {
      return jsonResponse(503, { error: 'not_configured' });
    }
    if (!cronSecretMatches(bearer(request), options.secret)) {
      return jsonResponse(401, { error: 'unauthorized' });
    }
    const kind = new URL(request.url).searchParams.get('kind') ?? '';
    const batch = Object.hasOwn(options.batches, kind) ? options.batches[kind] : undefined;
    if (batch === undefined) return jsonResponse(404, { error: 'not_found' });
    try {
      return jsonResponse(200, { kind, result: await batch() });
    } catch {
      return jsonResponse(500, { error: 'batch_failed', kind });
    }
  };
  return [{ pattern: '/internal/jobs/run', methods: { POST: run, GET: run } }];
}
