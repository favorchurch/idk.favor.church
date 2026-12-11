import type { EnvSource } from '../../../config/environment.js';
import type { GrantEnvironment } from '../../../ports/idk/identity.js';
import { WORKER_SCOPES, type WorkerScope } from '../../../domain/idk/authorization.js';

/**
 * Settings for the Dots bridge (docs/architecture/idk-dots-bridge.md), read from environment
 * variable names only. The bridge is off unless both the client allowlist and the redirect
 * allowlist are set; there is no default client and no default redirect.
 */
export interface DotsBridgeConfig {
  readonly environment: GrantEnvironment;
  /** idk's own origin. Also the authorization server's issuer, exactly (RFC 8414, RFC 9207). */
  readonly issuer: string;
  /** The MCP endpoint's canonical URI (RFC 8707 resource, RFC 9728 `resource`). */
  readonly resource: string;
  /**
   * Allowed OAuth clients, exactly. An `https:` URL with a path is a Client ID Metadata Document
   * (ChatGPT's preferred registration); anything else is a pre-registered public client.
   */
  readonly clientIds: readonly string[];
  /** Exact redirect URIs. A client's request must name one of these, whatever its metadata says. */
  readonly redirectUris: readonly string[];
  /** Browser origins allowed to call `/mcp`. Empty: only requests with no `Origin` header. */
  readonly allowedOrigins: readonly string[];
  /** The worker subject a grant links to (`IDK_STEWARD_SUBJECT`). Never a person. */
  readonly subject: string;
  /** Seconds an access token lives: 60 to 600. */
  readonly accessTokenSeconds: number;
  /** Seconds a refresh token lives, renewed on every rotation: one hour to 90 days. */
  readonly refreshTokenSeconds: number;
}

/** Scopes an operator may grant: Bananabot's worker scopes, less `jobs:run`, which nothing uses. */
export const BRIDGE_SCOPES: readonly WorkerScope[] = WORKER_SCOPES.filter((scope) => scope !== 'jobs:run');
export const OFFLINE_ACCESS = 'offline_access';

export class DotsBridgeConfigError extends Error {}

const list = (value: string | undefined): string[] =>
  (value ?? '').split(',').map((item) => item.trim()).filter((item) => item !== '');

function exactUrl(raw: string, what: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new DotsBridgeConfigError(`${what} must be an absolute URL.`);
  }
  if (url.protocol !== 'https:' || url.hash !== '' || url.username !== '' || url.password !== '' || url.href !== raw) {
    throw new DotsBridgeConfigError(`${what} must be an exact https URL with no fragment or credentials.`);
  }
  return raw;
}

function seconds(raw: string | undefined, fallback: number, min: number, max: number, what: string): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new DotsBridgeConfigError(`${what} must be a whole number of seconds from ${String(min)} to ${String(max)}.`);
  }
  return value;
}

/** True for a client id that names a Client ID Metadata Document (https, with a path). */
export function isMetadataDocumentClient(clientId: string): boolean {
  try {
    const url = new URL(clientId);
    return url.protocol === 'https:' && url.pathname !== '/' && url.href === clientId;
  } catch {
    return false;
  }
}

/**
 * The bridge's settings, or undefined when it is not configured. Throws on a configuration that
 * is present but wrong, so a typo never silently widens anything.
 */
export function dotsBridgeConfigFromEnv(env: EnvSource, environment: GrantEnvironment, serviceOrigin: string,
  subject: string): DotsBridgeConfig | undefined {
  const clientIds = list(env['IDK_MCP_CLIENT_IDS']);
  const redirectUris = list(env['IDK_MCP_REDIRECT_URIS']);
  if (clientIds.length === 0 && redirectUris.length === 0) return undefined;
  if (clientIds.length === 0 || redirectUris.length === 0) {
    throw new DotsBridgeConfigError('IDK_MCP_CLIENT_IDS and IDK_MCP_REDIRECT_URIS are set together or not at all.');
  }
  for (const id of clientIds) {
    if (id.length > 500 || /\s/.test(id)) throw new DotsBridgeConfigError('An MCP client id is too long or has spaces.');
    if (id.startsWith('http') && !isMetadataDocumentClient(id)) exactUrl(id, 'An MCP client metadata URL');
  }
  for (const uri of redirectUris) exactUrl(uri, 'An MCP redirect URI');
  const origin = new URL(serviceOrigin).origin;
  if (environment === 'production' && !origin.startsWith('https:')) {
    throw new DotsBridgeConfigError('The production bridge needs an https origin.');
  }
  return {
    environment,
    issuer: origin,
    resource: `${origin}/mcp`,
    clientIds,
    redirectUris,
    allowedOrigins: list(env['IDK_MCP_ALLOWED_ORIGINS']).map((o) => new URL(o).origin),
    subject,
    accessTokenSeconds: seconds(env['IDK_MCP_ACCESS_TOKEN_SECONDS'], 300, 60, 600, 'IDK_MCP_ACCESS_TOKEN_SECONDS'),
    refreshTokenSeconds: seconds(env['IDK_MCP_REFRESH_TOKEN_SECONDS'], 30 * 86_400, 3600, 90 * 86_400,
      'IDK_MCP_REFRESH_TOKEN_SECONDS'),
  };
}
