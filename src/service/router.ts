import type { RuntimeEnvironment } from '../config/environment.js';
import type { StateStore } from '../ports/state-store.js';

/** The whole service, as a function on web-standard types. Any host can call it. */
export type ServiceHandler = (request: Request) => Promise<Response>;

export interface ServiceOptions {
  /** What this process resolved to. Reported by the health path. */
  readonly environment: RuntimeEnvironment;
  /** Whether a model call can leave this process. Reported by the health path. */
  readonly modelMode: 'mock' | 'live';
  /**
   * Durable state. No route uses it yet; it is accepted here so the first
   * route that needs it receives it from the same place. Absent when the
   * deployment has not been given a database.
   */
  readonly store?: StateStore;
}

interface Route {
  readonly method: 'GET';
  readonly handle: (request: Request) => Response;
}

export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  });
}

/**
 * Build the router. Routes are matched on the exact path. A known path with a
 * method it does not serve answers 405 and names the method it does. Anything
 * else answers 404. There is no framework and no catch-all.
 */
export function createService(options: ServiceOptions): ServiceHandler {
  const routes = new Map<string, Route>([
    [
      '/health',
      {
        method: 'GET',
        // Exactly these three fields. Never an environment dump, a credential or another system's address.
        handle: () =>
          jsonResponse(200, { status: 'ok', environment: options.environment, modelMode: options.modelMode }),
      },
    ],
  ]);

  return (request) => {
    const route = routes.get(new URL(request.url).pathname);
    if (route === undefined) {
      return Promise.resolve(jsonResponse(404, { error: 'not_found' }));
    }
    if (request.method !== route.method) {
      return Promise.resolve(jsonResponse(405, { error: 'method_not_allowed' }, { allow: route.method }));
    }
    return Promise.resolve(route.handle(request));
  };
}
