import type { RuntimeEnvironment } from '../config/environment.js';
import type { StateStore } from '../ports/state-store.js';

/** The whole service, as a function on web-standard types. Any host can call it. */
export type ServiceHandler = (request: Request) => Promise<Response>;

export type RouteMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** Values taken from `:name` segments of a route pattern, already URI-decoded. */
export type RouteParams = Readonly<Record<string, string>>;

export type RouteHandler = (request: Request, params: RouteParams) => Promise<Response>;

/**
 * Who may call a route from a browser. A route with a policy answers `OPTIONS`
 * for that origin, sends credentials-allowed CORS headers to it, and refuses
 * any other origin, and any unsafe method with no origin at all, before the
 * handler runs. That refusal is the cross-site request check: a cookie set for
 * this host is also sent by every other site on the same registrable domain.
 */
export interface CorsPolicy {
  /** Exactly one origin, for example `https://rock-preview.example.test`. Never a wildcard. */
  readonly allowedOrigin: string;
}

export interface RouteDefinition {
  /** A path with optional `:name` segments, matched segment by segment and exactly. */
  readonly pattern: string;
  readonly methods: Partial<Record<RouteMethod, RouteHandler>>;
  readonly cors?: CorsPolicy;
}

export interface ServiceOptions {
  /** What this process resolved to. Reported by the health path. */
  readonly environment: RuntimeEnvironment;
  /** Whether a model call can leave this process. Reported by the health path. */
  readonly modelMode: 'mock' | 'live';
  /**
   * Durable state, passed to the routes that need it. Absent when the
   * deployment has not been given a database.
   */
  readonly store?: StateStore;
  /** Routes beyond `/health`. Built by whoever has their dependencies; see `start.ts`. */
  readonly routes?: readonly RouteDefinition[];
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

interface CompiledRoute {
  readonly segments: readonly string[];
  readonly definition: RouteDefinition;
}

function splitPath(path: string): string[] {
  return path.split('/').slice(1);
}

function match(route: CompiledRoute, segments: readonly string[]): RouteParams | null {
  if (route.segments.length !== segments.length) {
    return null;
  }
  const params: Record<string, string> = {};
  for (let index = 0; index < segments.length; index += 1) {
    const expected = route.segments[index] ?? '';
    const actual = segments[index] ?? '';
    if (expected.startsWith(':')) {
      let decoded: string;
      try {
        decoded = decodeURIComponent(actual);
      } catch {
        return null;
      }
      // A NUL cannot be stored or compared in Postgres text: such an address names nothing.
      if (decoded === '' || decoded.includes('/') || decoded.includes('\u0000')) {
        return null;
      }
      params[expected.slice(1)] = decoded;
    } else if (expected !== actual) {
      return null;
    }
  }
  return params;
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function hasNul(query: URLSearchParams): boolean {
  for (const [name, value] of query) if (name.includes('\u0000') || value.includes('\u0000')) return true;
  return false;
}

function corsHeaders(policy: CorsPolicy, methods: string): Record<string, string> {
  return {
    'access-control-allow-origin': policy.allowedOrigin,
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': methods,
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '600',
    vary: 'origin',
  };
}

function withHeaders(response: Response, headers: Record<string, string>): Response {
  const merged = new Headers(response.headers);
  for (const [name, value] of Object.entries(headers)) {
    merged.set(name, value);
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: merged });
}

/**
 * Build the router. Routes are matched on the exact path, segment by segment;
 * `:name` segments match one non-empty segment. A known path with a method it
 * does not serve answers 405 and names the methods it does. Anything else
 * answers 404. There is no framework and no catch-all.
 */
export function createService(options: ServiceOptions): ServiceHandler {
  const definitions: RouteDefinition[] = [
    {
      pattern: '/health',
      methods: {
        // Exactly these three fields. Never an environment dump, a credential or another system's address.
        GET: () =>
          Promise.resolve(
            jsonResponse(200, { status: 'ok', environment: options.environment, modelMode: options.modelMode }),
          ),
      },
    },
    ...(options.routes ?? []),
  ];
  const routes: CompiledRoute[] = definitions.map((definition) => ({
    segments: splitPath(definition.pattern),
    definition,
  }));

  return async (request) => {
    const segments = splitPath(new URL(request.url).pathname);
    let found: { route: CompiledRoute; params: RouteParams } | null = null;
    for (const route of routes) {
      const params = match(route, segments);
      if (params !== null) {
        found = { route, params };
        break;
      }
    }
    if (found === null) {
      return jsonResponse(404, { error: 'not_found' });
    }
    const { definition } = found.route;
    const allowed = Object.keys(definition.methods).join(', ');
    const policy = definition.cors;

    if (policy !== undefined) {
      const origin = request.headers.get('origin');
      if (origin !== null && origin !== policy.allowedOrigin) {
        return jsonResponse(403, { error: 'origin_not_allowed' });
      }
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: corsHeaders(policy, allowed) });
      }
      if (origin === null && UNSAFE.has(request.method)) {
        return jsonResponse(403, { error: 'origin_not_allowed' });
      }
    }

    const handle = definition.methods[request.method as RouteMethod];
    if (handle === undefined) {
      return jsonResponse(405, { error: 'method_not_allowed' }, { allow: allowed });
    }
    // A query value with a NUL in it would reach Postgres, which refuses it with an error that
    // routes report as an outage. It is the request that is wrong, so it is answered as such.
    const response = hasNul(new URL(request.url).searchParams)
      ? jsonResponse(400, { error: 'bad_request', detail: ['The address has a character idk does not accept.'] })
      : await handle(request, found.params);
    return policy === undefined ? response : withHeaders(response, corsHeaders(policy, allowed));
  };
}
