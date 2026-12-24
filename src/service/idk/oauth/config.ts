import { z } from 'zod';
import type { EnvSource } from '../../../config/environment.js';
import type { GrantEnvironment } from '../../../ports/idk/identity.js';
import { WORKER_SCOPES, type WorkerScope } from '../../../domain/idk/authorization.js';
import { TOOL_BY_NAME } from '../mcp/tools.js';

/**
 * Settings for the Dots bridge (docs/architecture/idk-dots-bridge.md), read from environment
 * variable names only. The bridge is off unless at least one identity is configured: Bananabot's
 * client and redirect allowlists, or an entry in `IDK_MCP_IDENTITIES`. There is no default client
 * and no default redirect.
 */

/**
 * One bot that may be linked: its own worker subject, the clients and redirects that may act as it,
 * and the tools it may use. A client belongs to exactly one identity, so a link can never act as
 * another bot.
 */
export interface BridgeIdentity {
  /** The worker subject its grants link to and its audit rows name. Never a person. */
  readonly subject: string;
  /** What the operator sees on the consent page. */
  readonly name: string;
  /**
   * Allowed OAuth clients, exactly. An `https:` URL with a path is a Client ID Metadata Document
   * (ChatGPT's preferred registration); anything else is a pre-registered public client.
   */
  readonly clientIds: readonly string[];
  /** Exact redirect URIs for these clients. A request must name one, whatever its metadata says. */
  readonly redirectUris: readonly string[];
  /** The only tools it may list or call. Null: every tool its granted scopes allow (Bananabot). */
  readonly tools: ReadonlySet<string> | null;
  /** When true, `knowledge_publish` on an existing article may not change its audiences or campuses. */
  readonly forbidAudienceChange?: boolean;
}

export interface DotsBridgeConfig {
  readonly environment: GrantEnvironment;
  /** idk's own origin. Also the authorization server's issuer, exactly (RFC 8414, RFC 9207). */
  readonly issuer: string;
  /** The MCP endpoint's canonical URI (RFC 8707 resource, RFC 9728 `resource`). */
  readonly resource: string;
  /** Every bot that may be linked. Subjects and client ids are unique across them. */
  readonly identities: readonly BridgeIdentity[];
  /** Browser origins allowed to call `/mcp`. Empty: only requests with no `Origin` header. */
  readonly allowedOrigins: readonly string[];
  /** Seconds an access token lives: 60 to 600. */
  readonly accessTokenSeconds: number;
  /** Seconds a refresh token lives, renewed on every rotation: one hour to 90 days. */
  readonly refreshTokenSeconds: number;
}

/** Scopes an operator may grant: Bananabot's worker scopes, less `jobs:run`, which nothing uses. */
export const BRIDGE_SCOPES: readonly WorkerScope[] = WORKER_SCOPES.filter((scope) => scope !== 'jobs:run');
export const OFFLINE_ACCESS = 'offline_access';

export class DotsBridgeConfigError extends Error {}

/** The identity a client acts as, or undefined when the client is not allowed at all. */
export function identityOfClient(config: DotsBridgeConfig, clientId: string): BridgeIdentity | undefined {
  return config.identities.find((identity) => identity.clientIds.includes(clientId));
}

/**
 * The tools one link may list or call: those its operator approved with the link, while its bot is
 * still configured for them. A link approved before grants recorded their tools (`approved` null)
 * follows the configured list, as it always has. Tools added to the bot's list after approval need
 * a new approval.
 */
export function linkTools(identity: BridgeIdentity, approved: readonly string[] | null): ReadonlySet<string> | null {
  if (approved === null) return identity.tools;
  const configured = identity.tools;
  return new Set(approved.filter((name) => configured === null || configured.has(name)));
}

/** The tool names a new link is approved for: the bot's own tools that the approved scopes reach. */
export function approvedTools(identity: BridgeIdentity, scopes: readonly string[]): string[] {
  return [...TOOL_BY_NAME.values()]
    .filter((tool) => (identity.tools === null || identity.tools.has(tool.name)) && tool.scopes.some((scope) => scopes.includes(scope)))
    .map((tool) => tool.name);
}

/** The scopes an identity may ever be granted: all of them, or those its tools need. */
export function identityScopes(identity: BridgeIdentity): readonly WorkerScope[] {
  const { tools } = identity;
  if (tools === null) return BRIDGE_SCOPES;
  return BRIDGE_SCOPES.filter((scope) => [...tools].some((name) => TOOL_BY_NAME.get(name)?.scopes.includes(scope)));
}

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

/** The exact callback URL for the built-in browser publisher flow on this origin. */
export function browserCallbackUri(config: Pick<DotsBridgeConfig, 'issuer'>): string {
  return `${config.issuer}/oauth/browser/callback`;
}

/** Configured identities explicitly allowlisted to use the built-in browser publisher callback. */
export function browserIdentities(config: DotsBridgeConfig): readonly BridgeIdentity[] {
  const callback = browserCallbackUri(config);
  return config.identities.filter((identity) => identity.redirectUris.includes(callback));
}

const IdentityEntries = z.array(z.object({
  subject: z.string().regex(/^worker:[a-z0-9]+(-[a-z0-9]+)*$/).max(200),
  name: z.string().trim().min(1).max(80),
  clientId: z.string().min(1),
  redirectUris: z.array(z.string()).min(1).max(5),
  tools: z.array(z.string()).min(1),
  forbidAudienceChange: z.boolean().optional(),
}).strict()).max(10);

/**
 * Bots other than Bananabot, from `IDK_MCP_IDENTITIES` (JSON, no secret in it). Every one names its
 * tools: there is no "all tools" here, so a new tool never reaches a limited bot by itself.
 */
function additionalIdentities(raw: string | undefined): BridgeIdentity[] {
  if (raw === undefined || raw.trim() === '') return [];
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new DotsBridgeConfigError('IDK_MCP_IDENTITIES is not valid JSON.');
  }
  const parsed = IdentityEntries.safeParse(json);
  if (!parsed.success) {
    const where = parsed.error.issues.slice(0, 3).map((issue) => issue.path.join('.') || 'the list').join(', ');
    throw new DotsBridgeConfigError(`IDK_MCP_IDENTITIES is not in the expected shape (${where}).`);
  }
  return parsed.data.map((entry) => {
    const unknown = entry.tools.filter((name) => !TOOL_BY_NAME.has(name));
    if (unknown.length > 0) {
      throw new DotsBridgeConfigError(`IDK_MCP_IDENTITIES names an unknown tool for ${entry.subject}.`);
    }
    return {
      subject: entry.subject, name: entry.name, clientIds: [entry.clientId], redirectUris: entry.redirectUris,
      tools: new Set(entry.tools),
      ...(entry.forbidAudienceChange === true ? { forbidAudienceChange: true } : {}),
    };
  });
}

function primaryTools(raw: string | undefined, hasPrimary: boolean): ReadonlySet<string> | null {
  if (raw === undefined || raw.trim() === '') return null;
  if (!hasPrimary) {
    throw new DotsBridgeConfigError('IDK_MCP_TOOLS requires IDK_MCP_CLIENT_IDS and IDK_MCP_REDIRECT_URIS.');
  }
  const names = list(raw);
  if (names.length === 0) throw new DotsBridgeConfigError('IDK_MCP_TOOLS must name at least one tool.');
  const unknown = names.filter((name) => !TOOL_BY_NAME.has(name));
  if (unknown.length > 0) throw new DotsBridgeConfigError('IDK_MCP_TOOLS names an unknown tool.');
  return new Set(names);
}

function primaryForbidAudienceChange(raw: string | undefined, hasPrimary: boolean): boolean {
  if (raw === undefined || raw.trim() === '') return false;
  if (!hasPrimary) {
    throw new DotsBridgeConfigError('IDK_MCP_FORBID_AUDIENCE_CHANGE requires IDK_MCP_CLIENT_IDS and IDK_MCP_REDIRECT_URIS.');
  }
  if (raw.trim() !== 'enabled') {
    throw new DotsBridgeConfigError('IDK_MCP_FORBID_AUDIENCE_CHANGE must be "enabled" when set.');
  }
  return true;
}

/**
 * The bridge's settings, or undefined when it is not configured. Throws on a configuration that
 * is present but wrong, so a typo never silently widens anything.
 */
export function dotsBridgeConfigFromEnv(env: EnvSource, environment: GrantEnvironment, serviceOrigin: string,
  subject: string): DotsBridgeConfig | undefined {
  const clientIds = list(env['IDK_MCP_CLIENT_IDS']);
  const redirectUris = list(env['IDK_MCP_REDIRECT_URIS']);
  if ((clientIds.length === 0) !== (redirectUris.length === 0)) {
    throw new DotsBridgeConfigError('IDK_MCP_CLIENT_IDS and IDK_MCP_REDIRECT_URIS are set together or not at all.');
  }
  const hasPrimary = clientIds.length > 0;
  const tools = primaryTools(env['IDK_MCP_TOOLS'], hasPrimary);
  const forbidAudienceChange = primaryForbidAudienceChange(env['IDK_MCP_FORBID_AUDIENCE_CHANGE'], hasPrimary);
  const extra = additionalIdentities(env['IDK_MCP_IDENTITIES']);
  const identities: BridgeIdentity[] = [
    ...(!hasPrimary ? [] : [{
      subject, name: 'Bananabot', clientIds, redirectUris, tools,
      ...(forbidAudienceChange ? { forbidAudienceChange: true } : {}),
    }]),
    ...extra,
  ];
  if (identities.length === 0) return undefined;
  // Bananabot's subject stays its own even while only other bots are linked.
  const subjects = extra.map((identity) => identity.subject);
  if (subjects.includes(subject) || new Set(subjects).size !== subjects.length) {
    throw new DotsBridgeConfigError('Every MCP identity needs its own worker subject.');
  }
  const allClients = identities.flatMap((identity) => [...new Set(identity.clientIds)]);
  if (new Set(allClients).size !== allClients.length) {
    throw new DotsBridgeConfigError('An MCP client id belongs to one identity only.');
  }
  for (const id of allClients) {
    if (id.length > 500 || /\s/.test(id)) throw new DotsBridgeConfigError('An MCP client id is too long or has spaces.');
    if (id.startsWith('http') && !isMetadataDocumentClient(id)) exactUrl(id, 'An MCP client metadata URL');
  }
  for (const uri of identities.flatMap((identity) => identity.redirectUris)) exactUrl(uri, 'An MCP redirect URI');
  const origin = new URL(serviceOrigin).origin;
  if (environment === 'production' && !origin.startsWith('https:')) {
    throw new DotsBridgeConfigError('The production bridge needs an https origin.');
  }
  return {
    environment,
    issuer: origin,
    resource: `${origin}/mcp`,
    identities,
    allowedOrigins: list(env['IDK_MCP_ALLOWED_ORIGINS']).map((o) => new URL(o).origin),
    accessTokenSeconds: seconds(env['IDK_MCP_ACCESS_TOKEN_SECONDS'], 300, 60, 600, 'IDK_MCP_ACCESS_TOKEN_SECONDS'),
    refreshTokenSeconds: seconds(env['IDK_MCP_REFRESH_TOKEN_SECONDS'], 30 * 86_400, 3600, 90 * 86_400,
      'IDK_MCP_REFRESH_TOKEN_SECONDS'),
  };
}
