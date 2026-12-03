import type { StateStore } from '../ports/state-store.js';
import { jsonResponse, type RouteDefinition } from './router.js';

/**
 * TEMPORARY (founder, 2026-12-03). Remove before this pull request merges.
 *
 * `GET /v1/diagnostics/state-store`: proves a deployment can reach its state
 * store by reading one key inside its own namespace. It writes nothing and
 * reads a key nothing else uses, so it answers only `ok` or `failed`. Why it
 * failed goes to the log, never the response, with any URL removed so a
 * credential cannot ride along.
 *
 * Mounted only on Vercel branch previews, which sit behind Vercel sign-in.
 */
export const STORE_CHECK_KEY = 'diagnostics:reachability';

export function createStoreCheckRoute(store: StateStore, log: (message: string) => void): RouteDefinition {
  return {
    pattern: '/v1/diagnostics/state-store',
    methods: {
      async GET() {
        try {
          await store.get(STORE_CHECK_KEY);
          return jsonResponse(200, { store: 'ok' });
        } catch (error) {
          const reason = error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error';
          log(`State store check failed. ${redactUrls(reason).slice(0, 300)}`);
          return jsonResponse(503, { store: 'failed' });
        }
      },
    },
  };
}

function redactUrls(text: string): string {
  return text.replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[url]');
}
