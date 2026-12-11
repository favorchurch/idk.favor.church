// Builds PR 43's Ask Rock routes from the environment, for the integration owner to mount beside
// idk (founder direction 2026-12-10: preserve the original Request Intelligence). Part of the
// composition root, so it may import adapters. Like `api/idk.ts` it fails closed: it returns
// undefined, and nothing is mounted, unless every piece is configured. It never enables live model
// calls, filing or production: Ask Rock here drafts on the mock model, in preview only, and a
// request is filed only through a filer that a later, reviewed change supplies.
import { createIdkSignInFromEnv } from '../src/adapters/auth0/idk.js';
import { createRockInternalAccessFromEnv } from '../src/adapters/rock/index.js';
import type { DeployedEnvironment } from '../src/config/environment.js';
import { createModelGateway } from '../src/model-gateway/gateway.js';
import type { UsageLedger } from '../src/model-gateway/usage-ledger.js';
import type { StateStore } from '../src/ports/state-store.js';
import { createAskRockRoutes } from '../src/service/ask-rock/routes.js';
import { createTemplateCatalog } from '../src/service/idk/ask/template-catalog.js';
import type { RouteDefinition } from '../src/service/router.js';
import { createSessions } from '../src/service/session.js';
import { createUsageRoute, parseUsageViewers } from '../src/service/usage-route.js';

type Env = Readonly<Record<string, string | undefined>>;
type Transport = (url: string, init: RequestInit) => Promise<Response>;

/** The Rock page's origin: the only browser origin Ask Rock answers, and where sign-in returns. */
export const ASK_ROCK_PAGE_ORIGIN_ENV = 'ASK_ROCK_PAGE_ORIGIN';
/** This service's own origin, for the sign-in callback (`/v1/auth/callback`). */
export const ASK_ROCK_SERVICE_ORIGIN_ENV = 'ASK_ROCK_SERVICE_ORIGIN';

export interface AskRockFromEnvOptions {
  /** Defaults to `fetch`. Nothing is fetched while building; only when a request needs it. */
  readonly transport?: Transport;
  /** When given with `RI_USAGE_VIEWERS`, `GET /v1/admin/model-usage` is mounted too. */
  readonly usageLedger?: UsageLedger;
  readonly now?: () => number;
}

function origin(raw: string | undefined): string | null {
  const value = raw?.trim() ?? '';
  if (value === '') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value.replace(/\/$/, '') ? url.origin : null;
  } catch {
    return null;
  }
}

export function createAskRockFromEnv(
  env: Env,
  environment: DeployedEnvironment,
  modelMode: 'mock' | 'live',
  store: StateStore | undefined,
  log: (message: string) => void,
  options: AskRockFromEnvOptions = {},
): { readonly routes: RouteDefinition[] } | undefined {
  if ((env[ASK_ROCK_PAGE_ORIGIN_ENV]?.trim() ?? '') === '') return undefined; // not provisioned
  if (environment !== 'deployed-preview') {
    log('Ask Rock is not mounted: it runs in preview only until its production gate is opened.');
    return undefined;
  }
  if (modelMode === 'live') {
    log('Ask Rock is not mounted: live model calls need the reviewed activation wiring first.');
    return undefined;
  }
  const transport: Transport = options.transport ?? ((url, init) => fetch(url, init));
  const pageOrigin = origin(env[ASK_ROCK_PAGE_ORIGIN_ENV]);
  const serviceOrigin = origin(env[ASK_ROCK_SERVICE_ORIGIN_ENV]);
  let access;
  let signIn;
  try {
    access = createRockInternalAccessFromEnv(env, transport);
    signIn = createIdkSignInFromEnv(env, 'preview', transport);
  } catch (error) {
    log(`Ask Rock is not mounted: ${error instanceof Error ? error.message : 'invalid configuration'}`);
    return undefined;
  }
  const missing = [
    pageOrigin === null ? `${ASK_ROCK_PAGE_ORIGIN_ENV} (an https origin)` : null,
    serviceOrigin === null ? `${ASK_ROCK_SERVICE_ORIGIN_ENV} (an https origin)` : null,
    access === undefined ? 'ROCK_API_URL/ROCK_API_KEY' : null,
    signIn === undefined ? 'AUTH0_*' : null,
    store === undefined ? 'a state store' : null,
  ].filter((name) => name !== null);
  if (missing.length > 0 || pageOrigin === null || serviceOrigin === null || access === undefined || signIn === undefined || store === undefined) {
    log(`Ask Rock is not mounted: missing ${missing.join(', ')}.`);
    return undefined;
  }

  const sessions = createSessions({
    store, signIn, access, serviceOrigin, pageOrigin, ...(options.now === undefined ? {} : { now: options.now }),
  });
  const routes: RouteDefinition[] = [
    ...sessions.routes,
    ...createAskRockRoutes({
      environment,
      allowedOrigin: pageOrigin,
      store,
      identify: (request) => sessions.identify(request),
      // The same reviewed catalog idk drafts from. No filing targets: Ask Rock has no filer here.
      templates: createTemplateCatalog(),
      gateway: createModelGateway({ env }),
      model: env['RI_MODEL_ALLOWLIST']?.split(',')[0]?.trim() || 'mock',
      filer: null,
      ...(options.now === undefined ? {} : { now: options.now }),
    }),
  ];
  if (options.usageLedger !== undefined) {
    try {
      const viewers = parseUsageViewers(env['RI_USAGE_VIEWERS']);
      if (viewers.size > 0) {
        routes.push(createUsageRoute({ identify: (request) => sessions.identify(request), ledger: options.usageLedger, viewers, allowedOrigin: pageOrigin }));
      }
    } catch (error) {
      log(`Ask Rock's usage view is not mounted: ${error instanceof Error ? error.message : 'invalid configuration'}`);
    }
  }
  return { routes };
}
