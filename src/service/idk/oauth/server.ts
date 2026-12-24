import { createHash } from 'node:crypto';
import { IdentityUnavailableError, type PersonContext, type RequestAuthenticator } from '../../../ports/idk/request-context.js';
import { jsonResponse, type RouteDefinition, type RouteHandler } from '../../router.js';
import { readAtMost } from '../ask/routes.js';
import type { ClientDirectory } from './clients.js';
import { BRIDGE_SCOPES, identityOfClient, identityScopes, OFFLINE_ACCESS, type DotsBridgeConfig } from './config.js';
import { consentPage, messagePage } from './pages.js';
import { REQUEST_SECONDS, type BridgeStore, type IssuedTokens, type TokenError } from './store.js';
import { CODE_CHALLENGE } from './tokens.js';

/**
 * A minimal OAuth 2.1 authorization server for one purpose: an operator (a person holding
 * `operate`) links an allowlisted client to its own bot's worker subject with an explicit scope list.
 * The operator's own identity is never delegated; tokens act only as that worker subject.
 *
 * Standards it follows, and the parts it leaves out on purpose, are in
 * docs/architecture/idk-dots-bridge.md: authorization code with PKCE S256 only, exact redirect
 * URIs, RFC 9207 `iss` on every redirect, RFC 8707 `resource`, rotating refresh tokens with reuse
 * detection, RFC 7009 revocation, RFC 8414 and RFC 9728 metadata. No implicit grant, no password
 * grant, no client credentials, no dynamic registration.
 */
export interface AuthorizationServerDependencies {
  readonly config: DotsBridgeConfig;
  readonly store: BridgeStore;
  readonly clients: ClientDirectory;
  readonly auth: RequestAuthenticator;
}

const GRANTABLE = new Set<string>([...BRIDGE_SCOPES, OFFLINE_ACCESS]);
const MAX_FORM_BYTES = 8_192;
const NO_STORE = { 'cache-control': 'no-store', pragma: 'no-cache' };

/** Parameters, refusing any given twice (OAuth 2.1 section 3.1). */
export function single(params: URLSearchParams): Map<string, string> | null {
  const out = new Map<string, string>();
  for (const [key, value] of params) {
    if (out.has(key)) return null;
    out.set(key, value);
  }
  return out;
}

export async function readForm(request: Request): Promise<URLSearchParams | null> {
  if (!/^application\/x-www-form-urlencoded\b/i.test(request.headers.get('content-type') ?? '')) return null;
  if (Number(request.headers.get('content-length') ?? '0') > MAX_FORM_BYTES) return null;
  // Stop reading at the limit: a body sent with no length (or a false one) is never read whole first.
  const bytes = await readAtMost(request, MAX_FORM_BYTES);
  if (bytes === null) return null;
  return new URLSearchParams(new TextDecoder().decode(bytes));
}

function parseScope(raw: string | undefined): string[] | null {
  if (raw === undefined || raw.trim() === '') return null;
  const scopes = [...new Set(raw.trim().split(/\s+/))];
  return scopes;
}

const redirect = (location: string) =>
  new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });

/**
 * Ties a link request to the browser that started it. A request id leaks (it rides in the sign-in
 * return address), and without this anyone could start a request and send its consent page to an
 * operator, whose approval would hand the code to the starter's client session, and supersede the
 * operator's own live link.
 */
export const OAUTH_REQUEST_COOKIE = '__Host-idk_oauthreq';
const requestTag = (requestId: string) => createHash('sha256').update(requestId).digest('base64url');

function startedHere(request: Request, requestId: string): boolean {
  const found = (request.headers.get('cookie') ?? '').split(';').map((part) => part.trim())
    .filter((part) => part.startsWith(`${OAUTH_REQUEST_COOKIE}=`));
  return found.length === 1 && found[0] === `${OAUTH_REQUEST_COOKIE}=${requestTag(requestId)}`;
}

function bindTo(response: Response, requestId: string): Response {
  const headers = new Headers(response.headers);
  headers.append('set-cookie',
    `${OAUTH_REQUEST_COOKIE}=${requestTag(requestId)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${String(REQUEST_SECONDS)}`);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

const notStartedHere = () =>
  messagePage(400, 'Start connecting again', 'This link request was started in another browser. Start connecting again from the dot.');

export function createAuthorizationServerRoutes(deps: AuthorizationServerDependencies): RouteDefinition[] {
  const { config, store, clients, auth } = deps;
  const issuer = config.issuer;

  /** Back to the client with an error, `state` and `iss` (RFC 9207). Only to a checked redirect URI. */
  const back = (redirectUri: string, values: Record<string, string | null>) => {
    const url = new URL(redirectUri);
    for (const [k, v] of Object.entries(values)) if (v !== null) url.searchParams.set(k, v);
    url.searchParams.set('iss', issuer);
    return redirect(url.href);
  };

  // An outage here reads as no operator, as before: the page asks them to sign in and try again.
  const operator = async (request: Request): Promise<PersonContext | null> => {
    try {
      return await auth.person(request);
    } catch (error) {
      if (error instanceof IdentityUnavailableError) return null;
      throw error;
    }
  };

  const authorizationServerMetadata = {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    revocation_endpoint: `${issuer}/oauth/revoke`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [...BRIDGE_SCOPES, OFFLINE_ACCESS],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
  const protectedResourceMetadata = {
    resource: config.resource,
    authorization_servers: [issuer],
    // Not offline_access: refresh tokens are not a resource requirement (MCP authorization, "Refresh Tokens").
    scopes_supported: [...BRIDGE_SCOPES],
    bearer_methods_supported: ['header'],
    resource_name: 'idk',
  };

  /** Shows the consent page to an operator, sends anyone signed out to sign in, refuses everyone else. */
  async function present(request: Request, requestId: string, afterSignIn: boolean): Promise<Response> {
    const pending = await store.readRequest(requestId);
    if (pending === null) return messagePage(400, 'This link request has expired', 'Start connecting again from the dot.');
    const person = await operator(request);
    if (person === null) {
      if (afterSignIn) return messagePage(403, 'This account cannot approve links', 'Only an idk operator can approve this.');
      const back = `/oauth/authorize?request_id=${encodeURIComponent(requestId)}&after_sign_in=1`;
      return redirect(`${issuer}/auth/sign-in?return=${encodeURIComponent(back)}`);
    }
    if (!person.capabilities.has('operate')) {
      return messagePage(403, 'This account cannot approve links', 'Only an idk operator can approve this.');
    }
    const identity = identityOfClient(config, pending.clientId);
    if (identity === undefined) return messagePage(400, 'This link request is not valid', 'The client is not allowed here.');
    return consentPage({ requestId, pending, config, identity, operatorName: person.displayName });
  }

  const authorizeGet: RouteHandler = async (request) => {
    const params = single(new URL(request.url).searchParams);
    if (params === null) return messagePage(400, 'This link request is not valid', 'A parameter was given twice.');
    const resumed = params.get('request_id');
    if (resumed !== undefined) {
      if (!startedHere(request, resumed)) return notStartedHere();
      return present(request, resumed, params.get('after_sign_in') === '1');
    }

    const clientId = params.get('client_id') ?? '';
    const redirectUri = params.get('redirect_uri') ?? '';
    // Never redirect to an unchecked address (OAuth 2.1 section 4.1.2.1): show the error here.
    const client = await clients.check(clientId, redirectUri);
    const identity = identityOfClient(config, clientId);
    if (client === null || identity === undefined) {
      return messagePage(400, 'This link request is not valid', 'The client or its return address is not allowed here.');
    }
    const state = params.get('state') ?? null;
    if (state !== null && state.length > 500) return back(redirectUri, { error: 'invalid_request', state: null });
    const fail = (error: string, description: string) => back(redirectUri, { error, error_description: description, state });
    if (params.get('response_type') !== 'code') return fail('unsupported_response_type', 'Only the code flow');
    const challenge = params.get('code_challenge');
    if (params.get('code_challenge_method') !== 'S256' || challenge === undefined || !CODE_CHALLENGE.test(challenge)) {
      return fail('invalid_request', 'PKCE with S256 is required');
    }
    const resource = params.get('resource');
    if (resource !== undefined && resource !== config.resource) return fail('invalid_target', 'Unknown resource');
    const requested = parseScope(params.get('scope'));
    if (requested !== null && requested.some((s) => !GRANTABLE.has(s))) return fail('invalid_scope', 'Unknown scope');
    // A client may ask for everything the metadata lists. It is offered only what its bot may hold, and
    // the token response says what was granted (OAuth 2.1 section 3.2.3).
    const allowed = new Set<string>([...identityScopes(identity), OFFLINE_ACCESS]);
    const scopes = (requested ?? [...BRIDGE_SCOPES]).filter((s) => allowed.has(s));
    if (!scopes.some((s) => s !== OFFLINE_ACCESS)) return fail('invalid_scope', 'No tool scope requested');
    if (await store.switchedOff(identity.subject)) return fail('temporarily_unavailable', `${identity.name} is switched off`);
    let requestId: string;
    try {
      requestId = await store.createRequest({ clientId, clientName: client.clientName, redirectUri, state, scopes,
        codeChallenge: challenge });
    } catch {
      return fail('server_error', 'Unavailable');
    }
    return bindTo(await present(request, requestId, false), requestId);
  };

  const authorizePost: RouteHandler = async (request) => {
    // Same origin only: the decision is a form on idk's own page.
    if (request.headers.get('origin') !== issuer) return messagePage(403, 'Refused', 'This form must come from idk itself.');
    const person = await operator(request);
    if (person === null || !person.capabilities.has('operate')) {
      return messagePage(403, 'This account cannot approve links', 'Only an idk operator can approve this.');
    }
    const form = await readForm(request);
    const requestId = form?.get('request_id') ?? '';
    const decision = form?.get('decision');
    if (form === null || (decision !== 'approve' && decision !== 'deny')) {
      return messagePage(400, 'This decision is not valid', 'Start connecting again from the dot.');
    }
    if (!startedHere(request, requestId)) return notStartedHere();
    const pending = await store.readRequest(requestId);
    if (pending === null) return messagePage(400, 'This link request has expired', 'Start connecting again from the dot.');
    const identity = identityOfClient(config, pending.clientId);
    if (identity === undefined) return messagePage(400, 'This link request is not valid', 'The client is not allowed here.');
    let approved: string[] | null = null;
    if (decision === 'approve') {
      // The operator can only narrow what was asked for, which is already within the bot's own limit.
      const allowed = new Set<string>([...identityScopes(identity), OFFLINE_ACCESS]);
      approved = [...new Set(form.getAll('scope'))].filter((s) => pending.scopes.includes(s) && allowed.has(s));
      if (!approved.some((s) => s !== OFFLINE_ACCESS)) {
        return consentPage({ requestId, pending, config, identity, operatorName: person.displayName,
          error: 'Choose at least one tool scope, or deny.' });
      }
      if (await store.switchedOff(identity.subject)) return messagePage(503, `${identity.name} is switched off`, 'Nothing was linked.');
    }
    const decided = await store.decide(person.principal.id, requestId, approved).catch(() => null);
    if (decided === null) return messagePage(400, 'This link request has expired', 'Start connecting again from the dot.');
    if (decided.code === null) return back(decided.redirectUri, { error: 'access_denied', state: decided.state });
    return back(decided.redirectUri, { code: decided.code, state: decided.state });
  };

  const tokenError = (error: TokenError | 'invalid_request' | 'invalid_client' | 'unsupported_grant_type', status = 400) =>
    jsonResponse(status, { error }, error === 'invalid_client' ? { ...NO_STORE, 'www-authenticate': 'Basic' } : NO_STORE);
  const tokens = (issued: IssuedTokens) => jsonResponse(200, {
    access_token: issued.accessToken,
    token_type: 'Bearer',
    expires_in: issued.expiresIn,
    scope: issued.scopes.join(' '),
    ...(issued.refreshToken === null ? {} : { refresh_token: issued.refreshToken }),
  }, NO_STORE);

  /** Public clients only: a client that tries to authenticate some other way is refused, not ignored. */
  function client(request: Request, form: Map<string, string>): string | Response {
    if (request.headers.get('authorization') !== null || form.has('client_secret') || form.has('client_assertion')) {
      return tokenError('invalid_client', 401);
    }
    const id = form.get('client_id');
    if (id === undefined || !clients.known(id)) return tokenError('invalid_client', 401);
    return id;
  }

  const token: RouteHandler = async (request) => {
    const raw = await readForm(request);
    const form = raw === null ? null : single(raw);
    if (form === null) return tokenError('invalid_request');
    const clientId = client(request, form);
    if (clientId instanceof Response) return clientId;
    const resource = form.get('resource') ?? null;
    if (resource !== null && resource !== config.resource) return tokenError('invalid_target');
    const identity = identityOfClient(config, clientId);
    if (identity === undefined) return tokenError('invalid_client', 401);
    if (await store.switchedOff(identity.subject)) return tokenError('temporarily_unavailable', 503);
    let outcome: IssuedTokens | TokenError;
    switch (form.get('grant_type')) {
      case 'authorization_code':
        outcome = await store.exchangeCode({ clientId, code: form.get('code'), redirectUri: form.get('redirect_uri'),
          verifier: form.get('code_verifier'), resource });
        break;
      case 'refresh_token': {
        const scope = parseScope(form.get('scope'));
        outcome = await store.refresh({ clientId, refreshToken: form.get('refresh_token'), scope, resource });
        break;
      }
      default:
        return tokenError('unsupported_grant_type');
    }
    if (typeof outcome === 'string') return tokenError(outcome, outcome === 'temporarily_unavailable' ? 503 : 400);
    return tokens(outcome);
  };

  const revoke: RouteHandler = async (request) => {
    const raw = await readForm(request);
    const form = raw === null ? null : single(raw);
    if (form === null || form.get('token') === undefined) return tokenError('invalid_request');
    const clientId = client(request, form);
    if (clientId instanceof Response) return clientId;
    // RFC 7009 section 2.2: 200 whether or not the token was known.
    await store.revoke(clientId, form.get('token')).catch(() => undefined);
    return jsonResponse(200, {}, NO_STORE);
  };

  const wrap = (handler: RouteHandler): RouteHandler => async (request, params) => {
    try {
      return await handler(request, params);
    } catch {
      return jsonResponse(503, { error: 'temporarily_unavailable' }, NO_STORE);
    }
  };
  const metadata = (body: unknown): RouteHandler => () => Promise.resolve(jsonResponse(200, body, { 'cache-control': 'max-age=300' }));

  return [
    { pattern: '/.well-known/oauth-authorization-server', methods: { GET: metadata(authorizationServerMetadata) } },
    { pattern: '/.well-known/oauth-protected-resource', methods: { GET: metadata(protectedResourceMetadata) } },
    { pattern: '/.well-known/oauth-protected-resource/mcp', methods: { GET: metadata(protectedResourceMetadata) } },
    { pattern: '/oauth/authorize', methods: { GET: wrap(authorizeGet), POST: wrap(authorizePost) } },
    { pattern: '/oauth/token', methods: { POST: wrap(token) } },
    { pattern: '/oauth/revoke', methods: { POST: wrap(revoke) } },
  ];
}
