// Builds the idk application from the environment (ADR 0019). Part of the composition root, so it
// may import adapters. Returns undefined, and idk stays unmounted, unless the deployment has been
// given idk's database, sign-in, Rock key, origin and its key for private content. Person sessions
// live in idk's own database (migration 0017): idk needs no Redis. Live model answers are decided per
// call from the operator's settings (migration 0019, `src/service/idk/model/`); filing, delivery and
// storage stay refused until their gates are opened in code review.
import { MAX_LINK_STORE_TTL_SECONDS, PgDatabase, PostgresSessionStore, SUPABASE_ROOT_CA_2021 } from '../src/adapters/postgres/index.js';
import { PostgresCapabilityGrants } from '../src/adapters/postgres/identity-grants.js';
import { LaunchpadAuthorizer } from '../src/adapters/basecamp/oauth.js';
import { EncryptedDelegatedSecrets } from '../src/service/idk/ask/delegated-secrets.js';
import { createIdkSignInFromEnv } from '../src/adapters/auth0/idk.js';
import { createVercelSignInFromEnv } from '../src/adapters/vercel/sign-in.js';
import { createIdkRockReaders } from '../src/adapters/rock/idk.js';
import { createRockAccessMapV2 } from '../src/adapters/rock/access-map-v2.js';
import { rockCampusGuids } from '../src/adapters/rock/campus-guids.js';
import { createRockFamilyCampus } from '../src/adapters/rock/family-campus.js';
import { createRockPrincipalMemberships, createRockRoleLabels } from '../src/adapters/rock/principal-memberships.js';
import { AesGcmEnvelopeCipher, keyringFromEnvironment } from '../src/adapters/crypto/aes-gcm-envelope.js';
import type { DeployedEnvironment } from '../src/config/environment.js';
import { PostgresSpendLedger } from '../src/adapters/postgres/spend-ledger.js';
import { createModelGateway, type ModelGateway } from '../src/model-gateway/gateway.js';
import { ModelAccessError } from '../src/model-gateway/errors.js';
import { createAdminAnalytics } from '../src/model-gateway/admin-analytics.js';
import { createStoredCredentialGateway } from '../src/model-gateway/stored-credential-gateway.js';
import { ModelSettings } from '../src/service/idk/model/settings.js';
import { Sealer } from '../src/service/idk/sealing.js';
import { createIdkApplication } from '../src/service/idk/compose.js';
import { cronSecretFromEnv } from '../src/service/idk/jobs/cron-route.js';
import { createTemplateCatalog, filingTargetsFromEnv, TemplateCatalogError } from '../src/service/idk/ask/template-catalog.js';
import { NATIVE_ASK_SETTINGS, nativeAskDepartures } from '../src/service/idk/ask/native-settings.js';
import { BROWSER_SESSION_IDLE_SECONDS } from '../src/service/idk/identity/sessions.js';
import { createWorkerTokenVerifier, type WorkerTokenVerifier } from '../src/service/idk/identity/worker-credentials.js';
import { stewardConfigFromEnv } from '../src/service/idk/steward/config.js';
// Dots bridge (docs/architecture/idk-dots-bridge.md).
import { createDotsBridge, dotsBridgeConfigFromEnv, eitherWorkerVerifier, type DotsBridge } from '../src/service/idk/oauth/index.js';

type Env = Readonly<Record<string, string | undefined>>;

const list = (value: string | undefined): string[] =>
  (value ?? '').split(',').map((item) => item.trim()).filter((item) => item !== '');

function safeSkillsUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === '' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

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
  log: (message: string) => void,
): ReturnType<typeof createIdkApplication> | undefined {
  const appUrl = env['IDK_DATABASE_APP_URL']?.trim();
  if (appUrl === undefined || appUrl === '') return undefined; // not provisioned (issue #61)
  if (modelMode === 'live') {
    // Live answers are decided per call from the operator's settings, with the pinned model, effort
    // and US$ budget. A deployment that says anything else is not mounted, and the message names
    // the setting, never a value.
    const departures = nativeAskDepartures(env);
    if (departures.length > 0) {
      log(`idk is not mounted: live answers need the decided settings (${departures.join('; ')}).`);
      return undefined;
    }
  }
  const grantEnvironment = environment === 'deployed-production' ? 'production' : 'preview';
  // Private content is sealed with this environment's own key (privacy audit option B). Missing or
  // invalid: idk is not mounted at all, so nothing private is ever written in clear. The message
  // names the problem, never key material.
  let cipher: AesGcmEnvelopeCipher | undefined;
  if ((env['IDK_DATA_KEYS']?.trim() ?? '') !== '') {
    try {
      cipher = new AesGcmEnvelopeCipher(keyringFromEnvironment(env, grantEnvironment));
    } catch (error) {
      log(`idk is not mounted: IDK_DATA_KEYS is invalid (${error instanceof Error ? error.message : 'unreadable'}).`);
      return undefined;
    }
  }
  const serviceOrigin = env['IDK_SERVICE_ORIGIN']?.trim() ?? '';
  const rockUrl = env['IDK_ROCK_API_URL']?.trim() ?? '';
  const rockKey = env['IDK_ROCK_API_KEY']?.trim() ?? '';
  // Auth0 is idk's sign-in. Until Favor's Auth0 client has idk's addresses, the preview may sign its
  // listed operators in with Vercel instead (founder, 2026-12-11). Auth0 wins when both are set.
  let signIn = createIdkSignInFromEnv(env, grantEnvironment, (url, init) => fetch(url, init));
  // Auth0 allows a persistent browser session. Vercel sign-in for preview operators stays tied
  // to Vercel's one-hour proof.
  const staySignedIn = signIn !== undefined;
  try {
    const vercel = createVercelSignInFromEnv(env, grantEnvironment, (url, init) => fetch(url, init),
      (subject) => log(`Sign in with Vercel refused an account that is not listed (subject ${subject}).`));
    if (vercel !== undefined && signIn !== undefined) log('Sign in with Vercel is ignored: Auth0 is configured.');
    signIn ??= vercel;
  } catch (error) {
    log(`Sign in with Vercel is off: ${error instanceof Error ? error.message : 'invalid configuration'}`);
  }
  const missing = [
    serviceOrigin === '' ? 'IDK_SERVICE_ORIGIN' : null,
    rockUrl === '' || rockKey === '' ? 'IDK_ROCK_API_URL/IDK_ROCK_API_KEY' : null,
    signIn === undefined ? 'AUTH0_* (or IDK_VERCEL_* on the preview)' : null,
    cipher === undefined ? 'IDK_DATA_KEYS' : null,
  ].filter((name) => name !== null);
  if (missing.length > 0 || signIn === undefined || cipher === undefined) {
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
  // The scheduled maintenance login (retention purge, key rotation). Absent: those batches fail and say so.
  const system = env['IDK_DATABASE_SYSTEM_URL']?.trim();
  const db = new PgDatabase({
    urls: { app: appUrl, ...(worker ? { worker } : {}), ...(system ? { system } : {}) }, ca: SUPABASE_ROOT_CA_2021, onConnectionLost: log,
  });
  const now = Date.now;
  // Sessions and pending sign-ins: sealed with this environment's key, reached only by exact key hash.
  const sessions = new PostgresSessionStore({
    db, cipher, environment: grantEnvironment, now,
    ...(staySignedIn ? { maxTtlSeconds: BROWSER_SESSION_IDLE_SECONDS } : {}),
  });
  // One least-privilege key for every Rock read idk makes: person standing, Ask Rock's internal-Rock
  // rule (ask, request) and the tier memberships. Never Ask Rock's ROCK_API_KEY, never an admin key.
  const modelSettings = new ModelSettings({ db, sealer: new Sealer(cipher), environment: grantEnvironment, available: modelMode === 'live', now });
  let gateway: ModelGateway;
  try {
    gateway = modelMode === 'live'
      ? createStoredCredentialGateway({
        env,
        source: modelSettings.runtime,
        spendReservations: (spend) => new PostgresSpendLedger(db, spend),
        fetch: (url, init) => fetch(url, init),
        onUsageRecordingError: () => log('A model call could not be recorded; the spend latch is engaged.'),
      })
      : createModelGateway({ env });
  } catch (error) {
    if (!(error instanceof ModelAccessError)) throw error;
    log(`idk is not mounted: ${error.message}`);
    return undefined;
  }
  const rockOptions = { apiUrl: rockUrl, apiKey: rockKey, transport: (url: string, init: RequestInit) => fetch(url, init) };
  const rock = createIdkRockReaders(rockOptions);
  const switches = new PostgresCapabilityGrants(db);
  const accessMap = {
    ...createRockAccessMapV2({
      ...rockOptions, definedTypeGuid: env['IDK_ROCK_ACCESS_MAP_GUID']?.trim() ?? '', environment: grantEnvironment, now, log,
    }),
    familyCampus: createRockFamilyCampus(rockOptions),
    activePrincipals: createRockPrincipalMemberships({ ...rockOptions, campusGuids: rockCampusGuids[grantEnvironment] }),
    roleLabels: createRockRoleLabels(rockOptions),
  };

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

  const clientId = env['BASECAMP_CLIENT_ID']?.trim() ?? '';
  const accountRef = env['BASECAMP_ACCOUNT_ID']?.trim() ?? '';
  const redirectUri = env['BASECAMP_REDIRECT_URI']?.trim() ?? '';
  const userAgent = env['BASECAMP_USER_AGENT']?.trim() ?? '';
  const basecampReady = clientId !== '' && (env['BASECAMP_CLIENT_SECRET']?.trim() ?? '') !== '' &&
    /^[1-9][0-9]*$/.test(accountRef) && redirectUri === `${serviceOrigin}/v1/connections/basecamp/callback` && userAgent !== '';
  const basecamp = basecampReady ? {
    secrets: new EncryptedDelegatedSecrets(db, new Sealer(cipher), now),
    connections: {
      accountRef, redirectUri,
      authorizer: new LaunchpadAuthorizer({
        clientId, accountId: accountRef, userAgent, clientSecret: () => Promise.resolve(env['BASECAMP_CLIENT_SECRET'] ?? ''),
        async transport(request) {
          const response = await fetch(request.url, {
            method: request.method, headers: request.headers,
            ...(typeof request.body === 'string' ? { body: request.body } : {}),
            signal: AbortSignal.timeout(5000), redirect: 'error',
          });
          return { status: response.status, headers: {}, body: await response.text() };
        },
      }),
    },
  } : {};

  const favorSkillsUrl = safeSkillsUrl(env['IDK_FAVOR_SKILLS_URL']);
  return createIdkApplication({
    db,
    cipher,
    ...(env['IDK_READER_MCP_ENABLED']?.trim() === 'true' ? {
      readerLinks: new PostgresSessionStore({ db, cipher, environment: grantEnvironment, now, maxTtlSeconds: MAX_LINK_STORE_TTL_SECONDS }),
    } : {}),
    ...basecamp,
    serviceOrigin,
    identity: {
      environment: grantEnvironment,
      serviceOrigin,
      embedOrigins: list(env['IDK_EMBED_ORIGINS']),
      // The refusal code (never the token or a claim value) goes to the log, so a failed sign-in
      // can be diagnosed: the browser only ever sees `sign_in_failed`.
      signIn: {
        authorizeUrl: (input) => signIn.authorizeUrl(input),
        exchange: async (input) => {
          const result = await signIn.exchange(input).catch((error: unknown) => {
            log(`Sign-in refused: exchange threw (${error instanceof Error ? error.name : 'unknown'}).`);
            throw error;
          });
          if (!result.ok) log(`Sign-in refused: ${result.reason}.`);
          return result;
        },
      },
      sessions,
      staySignedIn,
      grants: { forEnvironment: () => Promise.resolve([]), killSwitchEngaged: (name, reader) => switches.killSwitchEngaged(name, reader) },
      accessMap,
      ...(favorSkillsUrl === undefined ? {} : { favorSkillsUrl }),
      memberships: rock.memberships,
      personStanding: rock.personStanding,
      workerTokens: eitherWorkerVerifier(workerTokens(env, now, log), dots?.minter.verifier),
      now,
      log,
    },
    gateway,
    modelSettings,
    // Reading the organisation's spend is not answering: it works wherever idk is deployed, whether
    // answers are live or the mock. Locally and in tests the runtime check inside refuses it.
    ...(gateway.access.environment === 'deployed-preview' || gateway.access.environment === 'deployed-production' ? {
      readAdminCost: (key: string, start: Date, end: Date) => createAdminAnalytics(env, key).cost(start, end),
    } : {}),
    model: NATIVE_ASK_SETTINGS.model,
    linkHosts: list(env['IDK_LINK_HOSTS']),
    templates,
    steward: stewardConfigFromEnv(env),
    cronSecret: cronSecretFromEnv(env),
    now,
    ...(dots === undefined ? {} : { dotsBridge: dots }),
  });
}
