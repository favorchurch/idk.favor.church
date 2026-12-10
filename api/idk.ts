// Builds the idk application from the environment (ADR 0019). Part of the composition root, so it
// may import adapters. Returns undefined, and idk stays unmounted, unless the deployment has been
// given idk's database, sign-in, Rock key and origin. Nothing here enables live model calls,
// filing, delivery or storage: those stay refused until their gates are opened in code review.
import { PgDatabase } from '../src/adapters/postgres/index.js';
import { PostgresCapabilityGrants } from '../src/adapters/postgres/identity-grants.js';
import { createIdkSignInFromEnv } from '../src/adapters/auth0/idk.js';
import { createIdkRockReaders } from '../src/adapters/rock/idk.js';
import type { DeployedEnvironment } from '../src/config/environment.js';
import { createModelGateway } from '../src/model-gateway/gateway.js';
import type { StateStore } from '../src/ports/state-store.js';
import { createIdkApplication } from '../src/service/idk/compose.js';
import { createTemplateCatalog, filingTargetsFromEnv, TemplateCatalogError } from '../src/service/idk/ask/template-catalog.js';
import { NATIVE_ASK_SETTINGS } from '../src/service/idk/ask/native-settings.js';
import { createWorkerTokenVerifier, type WorkerTokenVerifier } from '../src/service/idk/identity/worker-credentials.js';
import { stewardConfigFromEnv } from '../src/service/idk/steward/config.js';
// Dots bridge (docs/architecture/idk-dots-bridge.md).
import { createDotsBridge, dotsBridgeConfigFromEnv, eitherWorkerVerifier, type DotsBridge } from '../src/service/idk/oauth/index.js';

type Env = Readonly<Record<string, string | undefined>>;

const list = (value: string | undefined): string[] =>
  (value ?? '').split(',').map((item) => item.trim()).filter((item) => item !== '');

/** Bananabot's verifier, or one that refuses every token until its configuration is complete. */
function workerTokens(env: Env, now: () => number, log: (message: string) => void): WorkerTokenVerifier {
  try {
    const keys: unknown = JSON.parse(env['IDK_WORKER_PUBLIC_KEYS'] ?? '[]');
    return createWorkerTokenVerifier({
      issuer: env['IDK_WORKER_ISSUER']?.trim() ?? '',
      audience: env['IDK_WORKER_AUDIENCE']?.trim() ?? '',
      publicKeys: Array.isArray(keys) ? keys : [],
      subjects: list(env['IDK_WORKER_SUBJECTS']),
      now,
    });
  } catch (error) {
    log(`Bananabot credentials are refused: ${error instanceof Error ? error.message : 'invalid configuration'}`);
    return { verify: () => Promise.resolve(null) };
  }
}

export function createIdkFromEnv(
  env: Env,
  environment: DeployedEnvironment,
  modelMode: 'mock' | 'live',
  sessions: StateStore | undefined,
  log: (message: string) => void,
): ReturnType<typeof createIdkApplication> | undefined {
  const appUrl = env['IDK_DATABASE_APP_URL']?.trim();
  if (appUrl === undefined || appUrl === '') return undefined; // not provisioned (issue #61)
  if (modelMode === 'live') {
    log('idk is not mounted: live model calls need the reviewed activation wiring first.');
    return undefined;
  }
  const grantEnvironment = environment === 'deployed-production' ? 'production' : 'preview';
  const serviceOrigin = env['IDK_SERVICE_ORIGIN']?.trim() ?? '';
  const rockUrl = env['IDK_ROCK_API_URL']?.trim() ?? '';
  const rockKey = env['IDK_ROCK_API_KEY']?.trim() ?? '';
  const signIn = createIdkSignInFromEnv(env, grantEnvironment, (url, init) => fetch(url, init));
  const missing = [
    serviceOrigin === '' ? 'IDK_SERVICE_ORIGIN' : null,
    rockUrl === '' || rockKey === '' ? 'IDK_ROCK_API_URL/IDK_ROCK_API_KEY' : null,
    signIn === undefined ? 'AUTH0_*' : null,
    sessions === undefined ? 'a session store' : null,
  ].filter((name) => name !== null);
  if (missing.length > 0 || signIn === undefined || sessions === undefined) {
    log(`idk is not mounted: missing ${missing.join(', ')}.`);
    return undefined;
  }

  // The template catalog is reviewed in git (proposed per #19). Filing targets come only from
  // configuration; a template without one can be drafted but never filed.
  let templates;
  try {
    templates = createTemplateCatalog({ filingTargets: filingTargetsFromEnv(env) });
  } catch (error) {
    if (!(error instanceof TemplateCatalogError)) throw error;
    log(`idk is not mounted: the request template catalog is invalid (${error.message}).`);
    return undefined;
  }

  const worker = env['IDK_DATABASE_WORKER_URL']?.trim();
  const db = new PgDatabase({ urls: { app: appUrl, ...(worker ? { worker } : {}) } });
  const now = Date.now;
  // One least-privilege key for every Rock read idk makes: person standing, Ask Rock's internal-Rock
  // rule (ask, request) and the tier memberships. Never Ask Rock's ROCK_API_KEY, never an admin key.
  const rock = createIdkRockReaders({ apiUrl: rockUrl, apiKey: rockKey, transport: (url, init) => fetch(url, init) });

  // ---- Dots bridge: off unless IDK_MCP_CLIENT_IDS and IDK_MCP_REDIRECT_URIS are set. A bad setting
  // leaves it off and says so; it never widens anything.
  let dots: DotsBridge | undefined;
  try {
    const steward = stewardConfigFromEnv(env);
    const bridgeConfig = dotsBridgeConfigFromEnv(env, grantEnvironment, serviceOrigin, steward.stewardSubject);
    dots = bridgeConfig === undefined ? undefined : createDotsBridge(bridgeConfig, now, (url, init) => fetch(url, init));
  } catch (error) {
    log(`The Dots bridge is off: ${error instanceof Error ? error.message : 'invalid configuration'}`);
  }
  // ---- end Dots bridge

  return createIdkApplication({
    db,
    serviceOrigin,
    identity: {
      environment: grantEnvironment,
      serviceOrigin,
      embedOrigins: list(env['IDK_EMBED_ORIGINS']),
      signIn,
      sessions,
      grants: new PostgresCapabilityGrants(db),
      memberships: rock.memberships,
      personStanding: rock.personStanding,
      internalAccess: rock.internalAccess,
      workerTokens: eitherWorkerVerifier(workerTokens(env, now, log), dots?.minter.verifier),
      now,
    },
    gateway: createModelGateway({ env }),
    model: NATIVE_ASK_SETTINGS.model,
    linkHosts: list(env['IDK_LINK_HOSTS']),
    templates,
    steward: stewardConfigFromEnv(env),
    cronSecret: env['IDK_CRON_SECRET']?.trim() || undefined,
    now,
    ...(dots === undefined ? {} : { dotsBridge: dots }),
  });
}
