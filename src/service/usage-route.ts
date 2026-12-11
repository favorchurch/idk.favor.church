import { summarizeUsage } from '../model-gateway/usage-summary.js';
import type { UsageLedger } from '../model-gateway/usage-ledger.js';
import type { AskRockCaller } from './ask-rock/dependencies.js';
import { jsonResponse, type RouteDefinition } from './router.js';

export interface UsageRouteOptions {
  readonly identify: (request: Request) => Promise<AskRockCaller>;
  readonly ledger: UsageLedger;
  /** Rock person IDs allowed to see usage (`RI_USAGE_VIEWERS`). Empty means nobody. */
  readonly viewers: ReadonlySet<string>;
  /** The Rock page's origin, the only browser origin allowed. */
  readonly allowedOrigin: string;
  readonly now?: () => number;
}

const DAY_MS = 86_400_000;

/**
 * `GET /v1/admin/model-usage?days=N`: model calls, failures and rate-limit
 * hits per day for the last N days (default 30, at most 62). Counts only, no
 * purpose text, no person. For the people named in `RI_USAGE_VIEWERS`; anyone
 * else signed in gets the same `404` as a path that does not exist.
 */
export function createUsageRoute(options: UsageRouteOptions): RouteDefinition {
  const now = options.now ?? Date.now;
  return {
    pattern: '/v1/admin/model-usage',
    cors: { allowedOrigin: options.allowedOrigin },
    methods: {
      async GET(request) {
        const caller = await options.identify(request);
        if (caller.kind === 'anonymous') return jsonResponse(401, { error: 'sign_in_required' });
        if (caller.kind !== 'internal' || !options.viewers.has(caller.viewer.rockPersonId)) {
          return jsonResponse(404, { error: 'not_found' });
        }
        const raw = new URL(request.url).searchParams.get('days');
        const days = raw === null ? 30 : Number(raw);
        if (!Number.isSafeInteger(days) || days < 1 || days > 62) {
          return jsonResponse(400, { error: 'days_out_of_range' });
        }
        const to = new Date(now());
        const from = new Date(to.getTime() - days * DAY_MS);
        let records;
        try {
          records = await options.ledger.recordsBetween(from, to);
        } catch {
          return jsonResponse(503, { error: 'usage_unavailable' });
        }
        return jsonResponse(200, summarizeUsage(records, from, to), { 'cache-control': 'no-store' });
      },
    },
  };
}

/** `RI_USAGE_VIEWERS`: comma-separated Rock person IDs. Anything else in it is an error, not ignored. */
export function parseUsageViewers(raw: string | undefined): ReadonlySet<string> {
  const ids = (raw ?? '').split(',').map((part) => part.trim()).filter((part) => part !== '');
  for (const id of ids) {
    if (!/^[1-9][0-9]{0,9}$/.test(id)) throw new Error('RI_USAGE_VIEWERS must be comma-separated Rock person IDs.');
  }
  return new Set(ids);
}
