import type { Database } from '../../../ports/idk/database.js';
import type { RequestAuthenticator } from '../../../ports/idk/request-context.js';
import { jsonResponse, type RouteDefinition } from '../../router.js';
import { createMcpRoutes } from '../mcp/server.js';
import { fail, personRoute, readJson, uuidParam } from '../steward/http.js';
import { createBrowserBridgeRoutes } from './browser.js';
import { createClientDirectory, type MetadataFetch } from './clients.js';
import type { DotsBridgeConfig } from './config.js';
import { createAuthorizationServerRoutes } from './server.js';
import { BridgeStore } from './store.js';
import { createWorkerMinter, type WorkerMinter } from './worker-minter.js';

export { dotsBridgeConfigFromEnv, DotsBridgeConfigError, type DotsBridgeConfig } from './config.js';
export { eitherWorkerVerifier } from './worker-minter.js';

/**
 * The Dots bridge: an OAuth 2.1 authorization server and an MCP endpoint, so Bananabot's dot, and any
 * other bot given its own identity, can use the control plane without holding a key (docs/architecture/idk-dots-bridge.md).
 *
 * Built in two steps because of who owns what: the composition root makes the bridge (its
 * in-memory signing key, whose verifier joins the identity lane's worker verifier), and the
 * application composes its routes once the control plane's routes exist.
 */
export interface DotsBridge {
  readonly config: DotsBridgeConfig;
  readonly minter: WorkerMinter;
  /** Fetches a client's metadata document. Absent: only pre-registered clients work. */
  readonly fetchMetadata?: MetadataFetch;
}

export function createDotsBridge(config: DotsBridgeConfig, now: () => number, fetchMetadata?: MetadataFetch): DotsBridge {
  const minter = createWorkerMinter({ environment: config.environment, issuer: config.issuer,
    subjects: config.identities.map((identity) => identity.subject), now });
  return { config, minter, ...(fetchMetadata === undefined ? {} : { fetchMetadata }) };
}

export function createDotsBridgeRoutes(deps: {
  readonly bridge: DotsBridge;
  readonly db: Database;
  readonly auth: RequestAuthenticator;
  readonly stewardRoutes: readonly RouteDefinition[];
  readonly now: () => number;
  readonly signOutPerson?: (request: Request) => Promise<Response>;
  readonly log?: (message: string) => void;
}): RouteDefinition[] {
  const { config, minter } = deps.bridge;
  const store = new BridgeStore(deps.db, config, deps.now);
  const clients = createClientDirectory(config, deps.bridge.fetchMetadata, deps.now);
  const origin = config.issuer;
  // The operator's view of live links: 404 for anyone without `operate`, as the admin gap view does.
  const operatorOnly = (handle: (operatorId: string, request: Request, params: Readonly<Record<string, string>>) => Promise<Response>) =>
    personRoute(deps.auth, origin, async (person, request, params) =>
      person.capabilities.has('operate') ? handle(person.principal.id, request, params) : jsonResponse(404, { error: 'not_found' }));
  return [
    ...createAuthorizationServerRoutes({ config, store, clients, auth: deps.auth }),
    ...createMcpRoutes({ config, store, minter, stewardRoutes: deps.stewardRoutes, ...(deps.log ? { log: deps.log } : {}) }),
    ...createBrowserBridgeRoutes({
      config, store, minter, auth: deps.auth, stewardRoutes: deps.stewardRoutes,
      ...(deps.signOutPerson === undefined ? {} : { signOutPerson: deps.signOutPerson }),
      ...(deps.log === undefined ? {} : { log: deps.log }),
    }),
    {
      pattern: '/v1/admin/mcp/grants',
      methods: { GET: operatorOnly(async (operatorId) => jsonResponse(200, { grants: await store.listGrants(operatorId) })) },
    },
    {
      // One switch per bot. Off stops its tool calls, links and token renewals; its link is kept,
      // so on again needs no new approval. Cutting a link is the revoke route below.
      pattern: '/v1/admin/mcp/bots',
      methods: {
        GET: operatorOnly(async (operatorId) => jsonResponse(200, await store.listBots(operatorId))),
        POST: operatorOnly(async (operatorId, request) => {
          const body = await readJson(request, 4096);
          const subject = isRecord(body) ? body['subject'] : undefined;
          const on = isRecord(body) ? body['on'] : undefined;
          if (typeof subject !== 'string' || subject.length > 200 || typeof on !== 'boolean') {
            fail(400, 'invalid_body', ['subject: a configured bot', 'on: true or false']);
          }
          if (!await store.setBot(operatorId, subject, on)) return jsonResponse(404, { error: 'not_found' });
          return jsonResponse(200, { subject, on });
        }),
      },
    },
    {
      pattern: '/v1/admin/mcp/grants/:grantId/revoke',
      methods: {
        POST: operatorOnly(async (operatorId, _request, params) => {
          const revoked = await store.operatorRevoke(operatorId, uuidParam(params, 'grantId'));
          return revoked ? jsonResponse(200, { revoked: true }) : jsonResponse(404, { error: 'not_found' });
        }),
      },
    },
  ];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
