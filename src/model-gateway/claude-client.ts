import Anthropic, { type ClientOptions } from '@anthropic-ai/sdk';
import { identityTokenFromFile } from '@anthropic-ai/sdk/lib/credentials/identity-token';
import { oidcFederationProvider } from '@anthropic-ai/sdk/lib/credentials/oidc-federation';
import type { AccessTokenProvider, IdentityTokenProvider } from '@anthropic-ai/sdk/lib/credentials/types';
import type { EnvSource } from '../config/environment.js';
import { ClaudeModelProvider, MODEL_EFFORTS, type ModelEffort } from './claude-provider.js';
import { ModelAccessError } from './errors.js';
import { isIssuedLiveAccess, type LiveModelAccess, type LiveProviderFactory } from './gateway.js';

/**
 * Builds the real SDK client, and from it the live provider.
 *
 * This is the only file that constructs an `Anthropic` client. It does so only
 * for a live decision issued by `decideModelAccess`, which never issues one in
 * a local, test or CI environment. It is deliberately not exported from
 * `src/index.ts`: a deployed entrypoint imports it directly and hands
 * `createClaudeProviderFactory()` to `createModelGateway`.
 *
 * Credentials are passed to the SDK explicitly, never left to its own
 * environment lookup, so a stray variable cannot change which credential is
 * used. Which one is used is itself configuration (`RI_CLAUDE_CREDENTIAL`):
 * a fallback from federation to a key is a decision, not something the code
 * does on its own. Neither path has been exercised against the real API; see
 * docs/architecture/model-gateway.md for what must be checked at provisioning.
 */

export const CLAUDE_ENV = {
  credential: 'RI_CLAUDE_CREDENTIAL',
  effort: 'RI_MODEL_EFFORT',
  apiKey: 'ANTHROPIC_API_KEY',
  authToken: 'ANTHROPIC_AUTH_TOKEN',
  profile: 'ANTHROPIC_PROFILE',
  federationRuleId: 'ANTHROPIC_FEDERATION_RULE_ID',
  organizationId: 'ANTHROPIC_ORGANIZATION_ID',
  serviceAccountId: 'ANTHROPIC_SERVICE_ACCOUNT_ID',
  workspaceId: 'ANTHROPIC_WORKSPACE_ID',
  identityTokenFile: 'ANTHROPIC_IDENTITY_TOKEN_FILE',
  identityToken: 'ANTHROPIC_IDENTITY_TOKEN',
} as const;

/**
 * Pinned rather than read from `ANTHROPIC_BASE_URL`, so that neither the
 * federation assertion nor the access token can be sent to another host by an
 * environment variable.
 */
export const CLAUDE_API_BASE_URL = 'https://api.anthropic.com';

export type ClaudeCredentialMode = 'federation' | 'api-key';

export interface ClaudeClientDependencies {
  /** Transport for both the API and the federation token exchange. Tests pass a fake. */
  readonly fetch?: NonNullable<ClientOptions['fetch']>;
  /**
   * Returns the host's current OIDC identity token, for federation. A deployed
   * entrypoint on a host that hands each function a token in the request
   * context (Vercel does, in the `x-vercel-oidc-token` header) supplies this.
   * Otherwise `ANTHROPIC_IDENTITY_TOKEN_FILE` names a file that is reread on
   * every exchange.
   */
  readonly identityTokenProvider?: IdentityTokenProvider;
}

function present(env: EnvSource, name: string): boolean {
  return (env[name]?.trim() ?? '') !== '';
}

function required(env: EnvSource, name: string, mode: ClaudeCredentialMode): string {
  const value = env[name]?.trim() ?? '';
  if (value === '') {
    throw new ModelAccessError(`${name} must be set when ${CLAUDE_ENV.credential}=${mode}.`);
  }
  return value;
}

function optional(env: EnvSource, name: string): string | undefined {
  const value = env[name]?.trim() ?? '';
  return value === '' ? undefined : value;
}

function refuseIfPresent(env: EnvSource, names: readonly string[], reason: string): void {
  const found = names.filter((name) => present(env, name));
  if (found.length > 0) {
    throw new ModelAccessError(`${found.join(', ')} must not be set: ${reason}. Refusing to choose.`);
  }
}

/** Read the effort level. Required: the API default differs by model. */
export function parseEffort(env: EnvSource): ModelEffort {
  const raw = env[CLAUDE_ENV.effort]?.trim();
  const effort = MODEL_EFFORTS.find((candidate) => candidate === raw);
  if (effort === undefined) {
    throw new ModelAccessError(
      `${CLAUDE_ENV.effort} must be one of ${MODEL_EFFORTS.join(', ')} before live model calls are enabled.`,
    );
  }
  return effort;
}

function parseCredentialMode(env: EnvSource): ClaudeCredentialMode {
  const raw = env[CLAUDE_ENV.credential]?.trim();
  if (raw === 'federation' || raw === 'api-key') {
    return raw;
  }
  throw new ModelAccessError(
    `${CLAUDE_ENV.credential} must be "federation" or "api-key" before live model calls are enabled. ` +
      'Refusing to guess which credential to use.',
  );
}

const FEDERATION_NAMES = [
  CLAUDE_ENV.federationRuleId,
  CLAUDE_ENV.organizationId,
  CLAUDE_ENV.serviceAccountId,
  CLAUDE_ENV.workspaceId,
  CLAUDE_ENV.identityTokenFile,
  CLAUDE_ENV.identityToken,
] as const;

function federationCredentials(
  env: EnvSource,
  deps: ClaudeClientDependencies,
): AccessTokenProvider {
  refuseIfPresent(env, [CLAUDE_ENV.apiKey], `${CLAUDE_ENV.credential}=federation uses no key`);
  refuseIfPresent(
    env,
    [CLAUDE_ENV.identityToken],
    'a fixed identity token expires; use a token file or a provider from the host',
  );
  const federationRuleId = required(env, CLAUDE_ENV.federationRuleId, 'federation');
  const organizationId = required(env, CLAUDE_ENV.organizationId, 'federation');
  const tokenFile = optional(env, CLAUDE_ENV.identityTokenFile);
  if (deps.identityTokenProvider !== undefined && tokenFile !== undefined) {
    throw new ModelAccessError(
      `An identity token provider was supplied and ${CLAUDE_ENV.identityTokenFile} is set. Refusing to choose.`,
    );
  }
  const identityTokenProvider =
    deps.identityTokenProvider ?? (tokenFile === undefined ? undefined : identityTokenFromFile(tokenFile));
  if (identityTokenProvider === undefined) {
    throw new ModelAccessError(
      `Federation needs the host's identity token: supply an identity token provider or set ${CLAUDE_ENV.identityTokenFile}.`,
    );
  }
  return oidcFederationProvider({
    identityTokenProvider,
    federationRuleId,
    organizationId,
    serviceAccountId: optional(env, CLAUDE_ENV.serviceAccountId),
    workspaceId: optional(env, CLAUDE_ENV.workspaceId),
    baseURL: CLAUDE_API_BASE_URL,
    fetch: deps.fetch ?? globalThis.fetch,
  });
}

/**
 * Build the SDK client for a live decision. Throws `ModelAccessError` for
 * anything else, and for any missing or conflicting credential setting.
 * Constructing the client makes no network request; the first request (and,
 * for federation, the first token exchange) happens on the first call.
 */
/**
 * How long one model call may take before the SDK gives up. The SDK's own default is ten minutes,
 * longer than a serverless function lives: a call the platform kills never settles its spend
 * reservation, which then holds part of the month's budget until the period ends. Under the
 * function limit, so the call fails here and the gateway settles it.
 */
export const MODEL_CALL_TIMEOUT_MS = 180_000;

export function createClaudeClient(
  env: EnvSource,
  access: LiveModelAccess,
  deps: ClaudeClientDependencies = {},
): Anthropic {
  if (!isIssuedLiveAccess(access)) {
    throw new ModelAccessError(
      'A live model client can only be built for a live decision issued by the model gateway.',
    );
  }
  refuseIfPresent(
    env,
    [CLAUDE_ENV.authToken, CLAUDE_ENV.profile],
    'this application passes its credential explicitly',
  );

  const mode = parseCredentialMode(env);
  const common = { baseURL: CLAUDE_API_BASE_URL, fetch: deps.fetch, timeout: MODEL_CALL_TIMEOUT_MS } as const;
  if (mode === 'federation') {
    return new Anthropic({ ...common, credentials: federationCredentials(env, deps) });
  }
  refuseIfPresent(env, FEDERATION_NAMES, `${CLAUDE_ENV.credential}=api-key does not federate`);
  if (deps.identityTokenProvider !== undefined) {
    throw new ModelAccessError(
      `An identity token provider was supplied but ${CLAUDE_ENV.credential}=api-key. Refusing to choose.`,
    );
  }
  return new Anthropic({ ...common, apiKey: required(env, CLAUDE_ENV.apiKey, 'api-key') });
}

/**
 * The live provider factory a deployed entrypoint passes to
 * `createModelGateway`. The gateway calls it only after deciding the mode is
 * live; it checks that decision again before reading any setting.
 */
export function createClaudeProviderFactory(deps: ClaudeClientDependencies = {}): LiveProviderFactory {
  return (env, access) => {
    if (!isIssuedLiveAccess(access)) {
      throw new ModelAccessError(
        'A live model provider can only be built for a live decision issued by the model gateway.',
      );
    }
    const effort = parseEffort(env);
    return new ClaudeModelProvider(createClaudeClient(env, access, deps), { effort });
  };
}

/**
 * Reading the organisation's spend with an admin key. It makes no model call and spends nothing, so
 * it is allowed on the hosted Vercel runtime of both deployed environments, and in no other place,
 * whatever the model mode is. Answering with a stored key has its own, stricter check
 * (`assertStoredKeyConfiguration`).
 */
export function assertAdminReadConfiguration(env: EnvSource): void {
  if (env['VERCEL'] !== '1' || (env['VERCEL_ENV'] !== 'preview' && env['VERCEL_ENV'] !== 'production') ||
      !env['VERCEL_REGION'] || env['NODE_ENV'] === 'test') {
    throw new ModelAccessError('Reading organisation spend requires a hosted Vercel runtime.');
  }
  refuseIfPresent(
    env,
    [CLAUDE_ENV.credential, CLAUDE_ENV.apiKey, CLAUDE_ENV.authToken, CLAUDE_ENV.profile, ...FEDERATION_NAMES, 'ANTHROPIC_CUSTOM_HEADERS'],
    "idk uses only its stored model credential and does not accept SDK header overrides",
  );
}

/** Also checked at startup, before asking the database for a credential. */
export function assertStoredKeyConfiguration(env: EnvSource): void {
  // A copied set of RI_* variables is not sufficient, and Vercel CLI dev uses "development". The
  // Vercel environment must be the one RI_ENVIRONMENT names: a preview deployment carrying
  // production's settings (or the reverse) is refused, not trusted.
  const expected = env['RI_ENVIRONMENT'] === 'deployed-production' ? 'production'
    : env['RI_ENVIRONMENT'] === 'deployed-preview' ? 'preview' : null;
  if (env['VERCEL'] !== '1' || expected === null || env['VERCEL_ENV'] !== expected ||
      !env['VERCEL_REGION'] || env['NODE_ENV'] === 'test') {
    throw new ModelAccessError('Stored model credentials require the hosted Vercel runtime that matches RI_ENVIRONMENT.');
  }
  refuseIfPresent(
    env,
    [CLAUDE_ENV.credential, CLAUDE_ENV.apiKey, CLAUDE_ENV.authToken, CLAUDE_ENV.profile, ...FEDERATION_NAMES, 'ANTHROPIC_CUSTOM_HEADERS'],
    "idk uses only its stored model credential and does not accept SDK header overrides",
  );
}

/**
 * The live provider factory for a key the operator typed into idk's settings screen
 * (`src/service/idk/model/`). The key is handed in per call, held only in this closure and the SDK
 * client built from it, and never read from, or reconciled with, the environment: a deployment
 * that also carries an environment credential is refused, so exactly one source of credentials
 * exists. Like every live path it needs a live decision the gateway issued, so a local, test or CI
 * process cannot build it.
 */
export function createStoredKeyProviderFactory(
  apiKey: string,
  deps: Pick<ClaudeClientDependencies, 'fetch'> = {},
): LiveProviderFactory {
  return (env, access) => {
    if (!isIssuedLiveAccess(access)) {
      throw new ModelAccessError(
        'A live model provider can only be built for a live decision issued by the model gateway.',
      );
    }
    assertStoredKeyConfiguration(env);
    if (apiKey === '') {
      throw new ModelAccessError('No stored model credential was supplied.');
    }
    const effort = parseEffort(env);
    return new ClaudeModelProvider(
      new Anthropic({
        baseURL: CLAUDE_API_BASE_URL,
        fetch: deps.fetch,
        apiKey,
        // Do not let ambient SDK settings log or trace request headers, content or vendor errors.
        logLevel: 'off',
        openTelemetry: false,
        // The ledger has one reservation per HTTP attempt, not per SDK retry sequence.
        maxRetries: 0,
        timeout: MODEL_CALL_TIMEOUT_MS,
        fetchOptions: { redirect: 'error' },
      }),
      { effort },
    );
  };
}
