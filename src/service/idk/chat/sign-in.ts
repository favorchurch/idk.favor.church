import { createHash } from 'node:crypto';
import { rockPersonIdOf } from '../../../domain/idk/authorization.js';
import type { GrantEnvironment } from '../../../ports/idk/identity.js';
import { IdentityUnavailableError, type PersonContext, type RequestAuthenticator } from '../../../ports/idk/request-context.js';
import { jsonResponse, type RouteDefinition, type RouteHandler } from '../../router.js';
import { readAtMost } from '../ask/routes.js';
import { readForm, single } from '../oauth/server.js';
import { CODE_CHALLENGE } from '../oauth/tokens.js';
import { ACCESS_SECONDS, REQUEST_SECONDS, type LinkedPerson, type LinkTokens, type ReaderLinks } from './links.js';
import { connectAssistantPage, connectionsPage, noticePage } from './pages.js';

/**
 * How a person connects their own assistant to idk: OAuth 2.1 with PKCE, on idk's own sign-in.
 *
 * Its own authorization server, apart from the bots' (`oauth/server.ts`): another issuer, other
 * records and other tokens, so nothing given out here is worth anything there or the other way round.
 * What it gives is one thing, reading as the person, and who that is and what they may read is
 * decided again on every call.
 */
export const READER_PATH = '/v1/reader/mcp';
const BASE = '/oauth/reader';
const SCOPE = 'read';
/** What an app on the person's own computer registers as. It can only ever send a code back to that computer. */
const LOCAL_CLIENT = 'idk-local-app';
const REQUEST_COOKIE = '__Host-idk_reader';
const MAX_REGISTRATION_BYTES = 8_192;
const NO_STORE = { 'cache-control': 'no-store', pragma: 'no-cache' };

function onThisComputer(redirectUri: string): boolean {
  let url: URL;
  try {
    url = new URL(redirectUri);
  } catch {
    return false;
  }
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
    url.username === '' && url.password === '' && url.search === '' && url.hash === '' && !redirectUri.includes('#');
}

interface Client { readonly name: string; allows(redirectUri: string): boolean }
const exactly = (address: string) => (redirectUri: string) => redirectUri === address;

/**
 * The assistants idk knows, by the client document each one publishes, with the return addresses in
 * it. Written down rather than fetched: a new address needs a review here in any case, and idk then
 * asks nothing of an address a request names.
 */
const PUBLISHED: Readonly<Record<string, Client>> = {
  'https://claude.ai/oauth/mcp-oauth-client-metadata': { name: 'Claude', allows: exactly('https://claude.ai/api/mcp/auth_callback') },
  'https://claude.ai/oauth/claude-code-client-metadata': { name: 'Claude Code', allows: (uri) => onThisComputer(uri) && new URL(uri).pathname === '/callback' },
  'https://chatgpt.com/oauth/client.json': { name: 'ChatGPT', allows: exactly('https://chatgpt.com/connector_platform_oauth_redirect') },
  [LOCAL_CLIENT]: { name: 'an app on this computer', allows: onThisComputer },
};
const CHATGPT_CONNECTOR = /^https:\/\/chatgpt\.com\/oauth\/([A-Za-z0-9_-]{1,100})\/client\.json$/;

export function readerClient(id: string): Client | undefined {
  const connector = CHATGPT_CONNECTOR.exec(id)?.[1];
  if (connector !== undefined) return { name: 'ChatGPT', allows: exactly(`https://chatgpt.com/connector/oauth/${connector}`) };
  return Object.hasOwn(PUBLISHED, id) ? PUBLISHED[id] : undefined;
}

export interface ReaderSignInDependencies {
  readonly links: ReaderLinks;
  readonly auth: RequestAuthenticator;
  readonly environment: GrantEnvironment;
  readonly serviceOrigin: string;
}

/** Where a refused assistant is told to look (RFC 9728). */
export const resourceMetadataUrl = (serviceOrigin: string): string => `${serviceOrigin}/.well-known/oauth-protected-resource${READER_PATH}`;

export function createReaderSignInRoutes({ links, auth, environment, serviceOrigin }: ReaderSignInDependencies): RouteDefinition[] {
  const issuer = `${serviceOrigin}${BASE}`;
  const resource = `${serviceOrigin}${READER_PATH}`;
  const connections = `${BASE}/connections`;

  const redirect = (location: string) =>
    new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
  const back = (redirectUri: string, values: Record<string, string | null>) => {
    const url = new URL(redirectUri);
    for (const [name, value] of Object.entries(values)) if (value !== null) url.searchParams.set(name, value);
    url.searchParams.set('iss', issuer);
    return redirect(url.href);
  };
  const signIn = (returnTo: string) => redirect(`${serviceOrigin}/auth/sign-in?return=${encodeURIComponent(returnTo)}`);
  const linked = (person: PersonContext): LinkedPerson | null => {
    const rockPersonId = rockPersonIdOf(person.principal.id, environment);
    return rockPersonId === null ? null : { rockPersonId, displayName: person.displayName };
  };
  const tag = (requestId: string) => createHash('sha256').update(requestId).digest('base64url');
  // The request id travels in the sign-in return address. Tied to the browser that began it, a
  // request someone else started cannot be put in front of a person to approve.
  const startedHere = (request: Request, requestId: string) => {
    const found = (request.headers.get('cookie') ?? '').split(';').map((part) => part.trim()).filter((part) => part.startsWith(`${REQUEST_COOKIE}=`));
    return found.length === 1 && found[0] === `${REQUEST_COOKIE}=${tag(requestId)}`;
  };
  const startAgain = () => noticePage(400, 'Start again from your assistant', 'This request has expired or was started in another browser.');

  async function present(request: Request, requestId: string, signedIn: boolean): Promise<Response> {
    const pending = await links.request(requestId);
    if (pending === null) return startAgain();
    const person = await auth.person(request);
    if (person === null || person.audiences.length === 0) {
      if (person !== null || signedIn) return noticePage(403, 'This account cannot read idk', 'Sign in to idk with the account you use at Favor, then start again from your assistant.', { label: 'open idk', href: '/' });
      return signIn(`${BASE}/authorize?request_id=${encodeURIComponent(requestId)}&signed_in=1`);
    }
    return connectAssistantPage({
      requestId, clientName: pending.clientName, redirectUri: pending.redirectUri, personName: person.displayName, action: `${BASE}/authorize`, connections,
    });
  }

  const authorize: RouteHandler = async (request) => {
    const params = single(new URL(request.url).searchParams);
    const invalid = () => noticePage(400, 'This request is not valid', 'Start again from your assistant.');
    if (params === null) return invalid();
    const resumed = params.get('request_id');
    if (resumed !== undefined) return startedHere(request, resumed) ? present(request, resumed, params.get('signed_in') === '1') : startAgain();

    const clientId = params.get('client_id') ?? '';
    const redirectUri = params.get('redirect_uri') ?? '';
    const client = readerClient(clientId);
    // Never send anyone to an address that was not checked.
    if (client?.allows(redirectUri) !== true) return invalid();
    const state = params.get('state') ?? null;
    if (state !== null && state.length > 2_000) return back(redirectUri, { error: 'invalid_request' });
    const fail = (error: string) => back(redirectUri, { error, state });
    const challenge = params.get('code_challenge') ?? '';
    if (params.get('response_type') !== 'code') return fail('unsupported_response_type');
    if (params.get('code_challenge_method') !== 'S256' || !CODE_CHALLENGE.test(challenge)) return fail('invalid_request');
    if ((params.get('resource') ?? resource) !== resource) return fail('invalid_target');
    // Reading is all there is to ask for, so any scope is answered with it, and the token says so.
    const requestId = await links.begin({ clientId, clientName: client.name, redirectUri, state, challenge });
    const response = await present(request, requestId, false);
    response.headers.append('set-cookie', `${REQUEST_COOKIE}=${tag(requestId)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${String(REQUEST_SECONDS)}`);
    return response;
  };

  const sameOrigin = (request: Request) => request.headers.get('origin') === serviceOrigin;
  const refused = () => noticePage(403, 'Refused', 'This form must come from idk itself.');

  const decide: RouteHandler = async (request) => {
    if (!sameOrigin(request)) return refused();
    const form = await readForm(request);
    const requestId = form?.get('request_id') ?? '';
    const decision = form?.get('decision');
    if ((decision !== 'connect' && decision !== 'cancel') || !startedHere(request, requestId)) return startAgain();
    const person = await auth.person(request);
    const who = person === null || person.audiences.length === 0 ? null : linked(person);
    if (decision === 'connect' && who === null) return present(request, requestId, false);
    const answer = await links.decide(requestId, decision === 'connect' ? who : null);
    if (answer === null) return startAgain();
    return back(answer.redirectUri, answer.code === null ? { error: 'access_denied', state: answer.state } : { code: answer.code, state: answer.state });
  };

  const refuse = (error: string, status = 400) => jsonResponse(status, { error }, NO_STORE);
  /** Public clients only: one that tries to prove itself some other way is refused, not ignored. */
  async function clientForm(request: Request): Promise<{ readonly form: Map<string, string>; readonly clientId: string } | Response> {
    const raw = await readForm(request);
    const form = raw === null ? null : single(raw);
    if (form === null) return refuse('invalid_request');
    const clientId = form.get('client_id') ?? '';
    if (request.headers.get('authorization') !== null || form.has('client_secret') || form.has('client_assertion') || readerClient(clientId) === undefined) {
      return refuse('invalid_client', 401);
    }
    return { form, clientId };
  }

  const token: RouteHandler = async (request) => {
    const read = await clientForm(request);
    if (read instanceof Response) return read;
    const { form, clientId } = read;
    if ((form.get('resource') ?? resource) !== resource) return refuse('invalid_target');
    let tokens: LinkTokens | null;
    if (form.get('grant_type') === 'authorization_code') {
      tokens = await links.exchange({ clientId, code: form.get('code') ?? '', redirectUri: form.get('redirect_uri') ?? '', verifier: form.get('code_verifier') ?? '' });
    } else if (form.get('grant_type') === 'refresh_token') {
      tokens = await links.refresh(clientId, form.get('refresh_token') ?? '');
    } else {
      return refuse('unsupported_grant_type');
    }
    if (tokens === null) return refuse('invalid_grant');
    return jsonResponse(200, { access_token: tokens.accessToken, token_type: 'Bearer', expires_in: ACCESS_SECONDS, scope: SCOPE, refresh_token: tokens.refreshToken }, NO_STORE);
  };

  const revoke: RouteHandler = async (request) => {
    const read = await clientForm(request);
    if (read instanceof Response) return read;
    await links.revoke(read.clientId, read.form.get('token') ?? '');
    return jsonResponse(200, {}, NO_STORE);
  };

  /** For an app on the person's computer that registers itself. Nothing is stored: every one is the same client. */
  const register: RouteHandler = async (request) => {
    const bytes = await readAtMost(request, MAX_REGISTRATION_BYTES);
    let asked: unknown = null;
    try {
      asked = bytes === null ? null : JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      // Answered below, as any other body that is not a registration.
    }
    const uris: unknown = typeof asked === 'object' && asked !== null ? (asked as Record<string, unknown>)['redirect_uris'] : null;
    if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10 || !uris.every((uri) => typeof uri === 'string' && onThisComputer(uri))) {
      return refuse('invalid_redirect_uri');
    }
    return jsonResponse(201, {
      client_id: LOCAL_CLIENT, redirect_uris: uris, token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope: SCOPE,
    }, NO_STORE);
  };

  const myConnections: RouteHandler = async (request) => {
    const person = await auth.person(request);
    const who = person === null ? null : linked(person);
    if (who === null) return signIn(connections);
    if (request.method === 'POST') {
      if (!sameOrigin(request)) return refused();
      const id = (await readForm(request))?.get('disconnect') ?? '';
      if ((await links.connected(who.rockPersonId)).some((one) => one.id === id)) await links.disconnect(who.rockPersonId, id);
      return new Response(null, { status: 303, headers: { location: connections, 'cache-control': 'no-store' } });
    }
    return connectionsPage({ personName: who.displayName, connected: await links.connected(who.rockPersonId), action: connections });
  };

  const forPeople = (handler: RouteHandler): RouteHandler => (request, params) => handler(request, params).catch((error: unknown) => {
    if (error instanceof IdentityUnavailableError) return noticePage(503, 'idk cannot check your access right now', 'Try again in a moment.');
    return noticePage(503, 'idk is not available right now', 'Try again in a moment.');
  });
  const forClients = (handler: RouteHandler): RouteHandler => (request, params) => handler(request, params).catch(() => refuse('temporarily_unavailable', 503));
  const metadata = (body: unknown): RouteHandler => () => Promise.resolve(jsonResponse(200, body, { 'cache-control': 'max-age=300' }));

  return [
    {
      pattern: `/.well-known/oauth-protected-resource${READER_PATH}`,
      methods: { GET: metadata({ resource, authorization_servers: [issuer], scopes_supported: [SCOPE], bearer_methods_supported: ['header'], resource_name: 'idk' }) },
    },
    {
      pattern: `/.well-known/oauth-authorization-server${BASE}`,
      methods: { GET: metadata({
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        revocation_endpoint: `${issuer}/revoke`,
        registration_endpoint: `${issuer}/register`,
        response_types_supported: ['code'],
        response_modes_supported: ['query'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        revocation_endpoint_auth_methods_supported: ['none'],
        scopes_supported: [SCOPE],
        client_id_metadata_document_supported: true,
        authorization_response_iss_parameter_supported: true,
      }) },
    },
    { pattern: `${BASE}/authorize`, methods: { GET: forPeople(authorize), POST: forPeople(decide) } },
    { pattern: connections, methods: { GET: forPeople(myConnections), POST: forPeople(myConnections) } },
    { pattern: `${BASE}/token`, methods: { POST: forClients(token) } },
    { pattern: `${BASE}/revoke`, methods: { POST: forClients(revoke) } },
    { pattern: `${BASE}/register`, methods: { POST: forClients(register) } },
  ];
}
