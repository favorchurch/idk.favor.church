import { createHash, timingSafeEqual } from 'node:crypto';
import { jsonResponse, type RouteDefinition, type RouteHandler } from '../../router.js';
import type { Batch } from './runner.js';

/**
 * `POST /internal/jobs/run?kind=`: runs one bounded batch of a scheduled kind. Authorized by the
 * cron secret, compared in constant time; each scheduled job also needs its own setting switched on. A person session or a worker credential is not a
 * cron secret and gets nothing. GET is served too, because Vercel Cron calls with GET and
 * `Authorization: Bearer <CRON_SECRET>`.
 */
export interface CronRouteOptions {
  /** From `cronSecretFromEnv`. Unset or short: the route refuses everything. */
  readonly secret: string | undefined;
  readonly batches: Readonly<Record<string, Batch>>;
  /**
   * The scheduled jobs switched on, from `scheduledJobsFromEnv`. A scheduled job not in it does
   * nothing, whoever calls: the secret alone starts none of them. Absent: all of them are off.
   */
  readonly switchedOn?: ReadonlySet<string>;
}

/**
 * The jobs `vercel.json` schedules, each with its own setting. A job runs only when its setting is
 * exactly `enabled`; unset, empty or anything else is off. One secret used to start all of them,
 * so a deployment that wanted follow-ups also got the file purge.
 */
export const SCHEDULED_JOB_SETTINGS: Readonly<Record<string, string>> = {
  'gap.follow-up': 'IDK_JOB_GAP_FOLLOW_UP',
  'steward.outbox': 'IDK_JOB_STEWARD_OUTBOX',
  'attachments.purge': 'IDK_JOB_ATTACHMENTS_PURGE',
  'sessions.purge': 'IDK_JOB_SESSIONS_PURGE',
};

/** The scheduled jobs whose setting is exactly `enabled`. A mistyped name or value leaves a job off. */
export function scheduledJobsFromEnv(env: Readonly<Record<string, string | undefined>>): ReadonlySet<string> {
  return new Set(Object.entries(SCHEDULED_JOB_SETTINGS)
    .filter(([, name]) => env[name]?.trim() === 'enabled')
    .map(([kind]) => kind));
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
    // A scheduled job that is off answers 200 with nothing run, so the scheduler does not count it
    // as a failure. Jobs that are not scheduled (run by hand, such as `data.rewrap`) are not gated.
    if (Object.hasOwn(SCHEDULED_JOB_SETTINGS, kind) && options.switchedOn?.has(kind) !== true) {
      return jsonResponse(200, { kind, ran: false, reason: 'switched_off', setting: SCHEDULED_JOB_SETTINGS[kind] });
    }
    try {
      return jsonResponse(200, { kind, result: await batch() });
    } catch {
      return jsonResponse(500, { error: 'batch_failed', kind });
    }
  };
  return [{ pattern: '/internal/jobs/run', methods: { POST: run, GET: run } }];
}
