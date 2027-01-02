import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { IdentityUnavailableError, type PersonContext, type RequestAuthenticator } from '../../../ports/idk/request-context.js';
import { jsonResponse, type RouteDefinition, type RouteHandler } from '../../router.js';
import { readAtMost } from '../ask/routes.js';
import { cookieValue } from '../identity/sessions.js';
import { createBridgeToolRunner } from '../mcp/server.js';
import { describeTools, TOOLS } from '../mcp/tools.js';
import {
  BRIDGE_SCOPES,
  browserCallbackUri,
  browserIdentities,
  identityOfClient,
  identityScopes,
  linkTools,
  OFFLINE_ACCESS,
  type BridgeIdentity,
  type DotsBridgeConfig,
} from './config.js';
import type { BridgeStore, PendingRequest, VerifiedAccess } from './store.js';
import type { WorkerMinter } from './worker-minter.js';

/**
 * Browser publisher path for bots whose workspace has a logged-in browser rather than a custom MCP
 * connector. Mounted only when at least one configured bridge identity explicitly allowlists
 * `${issuer}/oauth/browser/callback`.
 *
 * Security invariants:
 * - Uses the exact same OAuth 2.1 PKCE S256 authorization flow, operator consent page, `oauth_grants`
 *   table, revocation routes, kill switch, audit log, and server-side tool allowlist as `/mcp`.
 * - Tokens stay exclusively in `HttpOnly; Secure; SameSite=Lax` `__Host-` cookies — never exposed
 *   to page JavaScript, never in URLs or logs.
 * - Every POST verifies `Origin === config.issuer`.
 * - Upon callback success, signs out the approving operator's person session (when wired) so the
 *   bot's browser never retains the operator's personal session.
 */
export const BROWSER_ACCESS_COOKIE = '__Host-idk_bpub_at';
export const BROWSER_REFRESH_COOKIE = '__Host-idk_bpub_rt';
export const BROWSER_CLIENT_COOKIE = '__Host-idk_bpub_cid';
export const BROWSER_PKCE_COOKIE = '__Host-idk_bpub_pkce';

const PKCE_SECONDS = 600;
const MAX_BODY_BYTES = 300_000;

export interface BrowserBridgeDependencies {
  readonly config: DotsBridgeConfig;
  readonly store: BridgeStore;
  readonly minter: WorkerMinter;
  readonly auth: RequestAuthenticator;
  readonly stewardRoutes: readonly RouteDefinition[];
  readonly signOutPerson?: (request: Request) => Promise<Response>;
  readonly log?: (message: string) => void;
}

interface PkceCookie {
  readonly v: string;
  readonly s: string;
  readonly c: string;
  readonly mode?: 'pair';
}

const PAIR_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function newPairCode(): string {
  const bytes = randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) out += PAIR_ALPHABET[(bytes[i] ?? 0) % PAIR_ALPHABET.length];
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

function normalizePairCode(raw: string | null): string | null {
  if (raw === null) return null;
  const cleaned = raw.toUpperCase().replace(/[\s-]+/g, '');
  if (!/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/.test(cleaned)) return null;
  return `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`;
}

function pairStateTag(normalizedCode: string): string {
  return `pair:${createHash('sha256').update(`pair:${normalizedCode}`, 'utf8').digest('hex')}`;
}

function scopeSummary(identity: BridgeIdentity, scope: string): string {
  if (scope === OFFLINE_ACCESS) return 'Stay linked without asking again (refresh tokens)';
  const { tools } = identity;
  if (tools === null) return scope;
  return TOOLS.filter((t) => tools.has(t.name) && (t.scopes as readonly string[]).includes(scope))
    .map((t) => t.title).join(', ');
}

interface BrowserResult {
  readonly tool: string;
  readonly status: number;
  readonly failed: boolean;
  readonly payload: unknown;
}

const escape = (value: string): string => value.replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[c] ?? c);

const cookie = (name: string, value: string, seconds: number) =>
  `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${String(seconds)}`;
const clear = (name: string) => cookie(name, '', 0);
const clearSessionCookies = () => [clear(BROWSER_ACCESS_COOKIE), clear(BROWSER_REFRESH_COOKIE), clear(BROWSER_CLIENT_COOKIE)];

const wantsJson = (request: Request): boolean => {
  const accept = request.headers.get('accept') ?? '';
  return accept.includes('application/json') && !accept.includes('text/html');
};

function htmlResponse(status: number, title: string, body: string, cookies: readonly string[] = []): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${escape(title)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:52rem;margin:2rem auto;padding:0 1rem;color:#1a1a1a;background:#fff}
h1{font-size:1.45rem;margin-bottom:.5rem}h2{font-size:1.1rem;margin-top:1.5rem}
dl{display:grid;grid-template-columns:max-content 1fr;gap:.25rem 1rem;background:#f7f7f7;padding:.75rem 1rem;border-radius:6px}
dt{font-weight:600}dd{margin:0;word-break:break-all}
.card{border:1px solid #d4d4d4;border-radius:6px;padding:1rem;margin:1rem 0}
.warn{background:#fff6e0;border-left:4px solid #d99b00;padding:.6rem 1rem;margin:1rem 0}
.ok{background:#edf7ed;border-left:4px solid #2e7d32;padding:.6rem 1rem;margin:1rem 0}
.err{background:#fdecea;border-left:4px solid #c62828;padding:.6rem 1rem;margin:1rem 0}
label{display:block;font-weight:500;margin:.5rem 0 .2rem}
input,select,textarea{font:inherit;width:100%;box-sizing:border-box;padding:.45rem .6rem;border:1px solid #bbb;border-radius:4px}
textarea{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.9rem}
pre{background:#111;color:#f5f5f5;padding:.85rem 1rem;border-radius:6px;overflow:auto;font-size:.85rem;white-space:pre-wrap;word-break:break-word}
button{font:inherit;padding:.45rem 1rem;margin-top:.65rem;cursor:pointer;border:1px solid #222;background:#111;color:#fff;border-radius:4px}
button.secondary{background:#fff;color:#111;border-color:#888}
.row{display:flex;gap:.75rem;flex-wrap:wrap;align-items:flex-end}.row>div{flex:1;min-width:10rem}</style></head><body>${body}</body></html>`;
  const headers = new Headers({
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'same-origin',
    'x-frame-options': 'DENY',
    'x-content-type-options': 'nosniff',
    // Omit `form-action`: Chromium enforces `form-action 'self'` across redirect chains, which blocks
    // `/oauth/browser/connect` -> `/oauth/authorize` -> `/auth/sign-in` -> Auth0 cross-origin sign-in.
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
  });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(html, { status, headers });
}

function redirect(location: string, status: 302 | 303, cookies: readonly string[] = []): Response {
  const headers = new Headers({ location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(null, { status, headers });
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

function parsePkceCookie(raw: string | null): PkceCookie | null {
  if (raw === null || raw.length === 0 || raw.length > 2048) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null) return null;
    const obj = parsed as Record<string, unknown>;
    if (typeof obj['v'] !== 'string' || typeof obj['s'] !== 'string' || typeof obj['c'] !== 'string') return null;
    const mode = obj['mode'] === 'pair' ? 'pair' : undefined;
    const minState = mode === 'pair' ? 8 : 16;
    if (obj['v'].length < 43 || obj['s'].length < minState || obj['c'].length === 0) return null;
    return { v: obj['v'], s: obj['s'], c: obj['c'], ...(mode === undefined ? {} : { mode }) };
  } catch {
    return null;
  }
}

function toolForm(name: string, title: string, description: string): string {
  const head = `<div class="card" data-tool="${escape(name)}"><h2>${escape(title)} (<code>${escape(name)}</code>)</h2><p>${escape(description)}</p>`;
  switch (name) {
    case 'idk_health':
    case 'sources_list':
      return `${head}<form method="post" action="/oauth/browser/tool"><input type="hidden" name="tool" value="${escape(name)}">` +
        `<button type="submit">Run ${escape(name)}</button></form></div>`;
    case 'knowledge_search':
      return `${head}<form method="post" action="/oauth/browser/tool"><input type="hidden" name="tool" value="knowledge_search">` +
        `<div class="row"><div><label for="ks-q">Query (optional)</label><input id="ks-q" name="q" maxlength="200"></div>` +
        `<div><label for="ks-state">State</label><select id="ks-state" name="state"><option value="">(default)</option>` +
        `<option value="all">all</option><option value="active">active</option><option value="outdated">outdated</option>` +
        `<option value="inactive">inactive</option><option value="proposed">proposed</option></select></div>` +
        `<div><label for="ks-limit">Limit</label><input id="ks-limit" name="limit" type="number" min="1" max="100"></div>` +
        `<div><label for="ks-offset">Offset</label><input id="ks-offset" name="offset" type="number" min="0" max="10000"></div></div>` +
        `<button type="submit">Search catalog</button></form></div>`;
    case 'knowledge_read_article':
      return `${head}<form method="post" action="/oauth/browser/tool"><input type="hidden" name="tool" value="knowledge_read_article">` +
        `<label for="kra-id">Article UUID</label><input id="kra-id" name="articleId" required>` +
        `<button type="submit">Read article</button></form></div>`;
    case 'knowledge_read_revision':
      return `${head}<form method="post" action="/oauth/browser/tool"><input type="hidden" name="tool" value="knowledge_read_revision">` +
        `<div class="row"><div><label for="krr-aid">Article UUID</label><input id="krr-aid" name="articleId" required></div>` +
        `<div><label for="krr-rid">Revision UUID</label><input id="krr-rid" name="revisionId" required></div></div>` +
        `<button type="submit">Read revision</button></form></div>`;
    case 'knowledge_publish':
      return `${head}<p class="warn"><strong>Live shared store:</strong> publishing on preview writes to the shared knowledge store visible to permitted readers. Never publish a test article.</p>` +
        `<form method="post" action="/oauth/browser/tool"><input type="hidden" name="tool" value="knowledge_publish">` +
        `<label for="kp-payload">Publish payload (JSON)</label>` +
        `<textarea id="kp-payload" name="payload" rows="12" required placeholder='{"articleId":"...","baseRevisionId":null,"create":{"slug":"..."},"settings":{"audiences":["staff"],"campuses":["MNL"],"kind":"guide","state":"active"},"title":"...","summary":"...","blocks":[],"change":"published","note":"...","sources":[{"sourceId":"...","sourceVersion":"...","evidenceId":"..."}]}'></textarea>` +
        `<button type="submit">Publish article</button></form></div>`;
    default:
      return `${head}<form method="post" action="/oauth/browser/tool"><input type="hidden" name="tool" value="${escape(name)}">` +
        `<label for="tool-${escape(name)}">Arguments (JSON)</label><textarea id="tool-${escape(name)}" name="payload" rows="6">{}</textarea>` +
        `<button type="submit">Run ${escape(name)}</button></form></div>`;
  }
}

function renderConnectPage(config: DotsBridgeConfig, allowed: readonly BridgeIdentity[], notice?: string, cookies: readonly string[] = []): Response {
  const items = allowed.map((identity) => {
    const clientId = identity.clientIds[0] ?? '';
    const tools = identity.tools === null ? 'All granted tools' : [...identity.tools].join(', ');
    return `<div class="card"><h2>${escape(identity.name)}</h2>` +
      `<dl><dt>Environment</dt><dd>${escape(config.environment)}</dd>` +
      `<dt>Worker subject</dt><dd><code>${escape(identity.subject)}</code></dd>` +
      `<dt>Client ID</dt><dd><code>${escape(clientId)}</code></dd>` +
      `<dt>Allowed tools</dt><dd><code>${escape(tools)}</code></dd></dl>` +
      `<form method="post" action="/oauth/browser/pair"><input type="hidden" name="client_id" value="${escape(clientId)}">` +
      `<button type="submit">Start pairing (operator approves in their own browser)</button></form>` +
      `<form method="post" action="/oauth/browser/connect"><input type="hidden" name="client_id" value="${escape(clientId)}">` +
      `<button type="submit" class="secondary">Connect ${escape(identity.name)} in this browser</button></form></div>`;
  }).join('');
  const banner = notice === undefined ? '' : `<p class="err" role="alert">${escape(notice)}</p>`;
  return htmlResponse(200, 'idk Browser Publisher', `<h1>idk Browser Publisher</h1>` +
    `<p>This browser is not connected to a publishing grant. Start pairing below to get a one-time code for an idk operator to approve in their own browser.</p>` +
    `${banner}${items}`, cookies);
}

function renderPairingPage(input: {
  readonly config: DotsBridgeConfig;
  readonly identity: BridgeIdentity;
  readonly clientId: string;
  readonly pairCode: string;
  readonly notice?: string;
  readonly cookies?: readonly string[];
}): Response {
  const { config, identity, clientId, pairCode, notice } = input;
  const approveUrl = `${config.issuer}/oauth/browser/approve`;
  const banner = notice === undefined ? '' : `<p class="warn" role="status">${escape(notice)}</p>`;
  const body = `<h1>Waiting for operator approval — ${escape(identity.name)}</h1>` +
    `${banner}` +
    `<div class="card"><p>Give this one-time pairing code to an idk operator. They approve it in <strong>their own browser</strong> (they never sign into this browser).</p>` +
    `<dl><dt>Pairing code</dt><dd><strong id="pairing-code" style="font-size:1.4rem;letter-spacing:.08em">${escape(pairCode)}</strong></dd>` +
    `<dt>Operator approval page</dt><dd><code>${escape(approveUrl)}</code></dd>` +
    `<dt>Environment</dt><dd>${escape(config.environment)}</dd>` +
    `<dt>Worker subject</dt><dd><code>${escape(identity.subject)}</code></dd>` +
    `<dt>Client ID</dt><dd><code>${escape(clientId)}</code></dd></dl>` +
    `<p>After the operator clicks <strong>Approve</strong>, click below within 2 minutes to finish connecting this browser:</p>` +
    `<form method="post" action="/oauth/browser/complete"><button type="submit">Complete connection</button></form>` +
    `<form method="post" action="/oauth/browser/pair"><input type="hidden" name="client_id" value="${escape(clientId)}">` +
    `<button type="submit" class="secondary">Generate a new pairing code</button></form></div>`;
  return htmlResponse(200, `Pair ${identity.name}`, body, input.cookies ?? []);
}

function renderApproveLookupPage(config: DotsBridgeConfig, operatorName: string, error?: string): Response {
  const banner = error === undefined ? '' : `<p class="err" role="alert">${escape(error)}</p>`;
  const body = `<h1>Approve browser publisher pairing</h1>` +
    `<p>Signed in as <strong>${escape(operatorName)}</strong> (operator, <code>${escape(config.environment)}</code>).</p>` +
    `${banner}` +
    `<div class="card"><form method="post" action="/oauth/browser/approve">` +
    `<input type="hidden" name="action" value="lookup">` +
    `<label for="pair-code">Pairing code shown in the bot’s browser</label>` +
    `<input id="pair-code" name="pair_code" required maxlength="16" placeholder="ABCD-EFGH" autocomplete="off">` +
    `<button type="submit">Review pairing request</button></form></div>`;
  return htmlResponse(error === undefined ? 200 : 400, 'Approve browser publisher pairing', body);
}

function renderApproveConsentPage(input: {
  readonly config: DotsBridgeConfig;
  readonly identity: BridgeIdentity;
  readonly pending: PendingRequest;
  readonly pairCode: string;
  readonly operatorName: string;
  readonly error?: string;
}): Response {
  const { config, identity, pending, pairCode, operatorName, error } = input;
  const requested = new Set(pending.scopes);
  const options = [...BRIDGE_SCOPES, OFFLINE_ACCESS].filter((scope) => requested.has(scope)).map((scope) =>
    `<label><input type="checkbox" name="scope" value="${escape(scope)}" checked> <strong>${escape(scope)}</strong>: ` +
    `${escape(scopeSummary(identity, scope))}</label>`).join('');
  const banner = error === undefined ? '' : `<p class="err" role="alert">${escape(error)}</p>`;
  const body = `<h1>Approve ${escape(identity.name)} browser pairing?</h1>` +
    `<p>Hey, ${escape(operatorName)}! Approving lets the browser that displayed <strong>${escape(pairCode)}</strong> use idk’s tools <strong>as ${escape(identity.name)}</strong> (<code>${escape(identity.subject)}</code>), never as you.</p>` +
    `<p class="warn">Only approve this if you see this exact pairing code in ${escape(identity.name)}’s browser right now. Your browser will not receive any bot tokens.</p>` +
    `<dl><dt>Pairing code</dt><dd><code>${escape(pairCode)}</code></dd>` +
    `<dt>Client ID</dt><dd><code>${escape(pending.clientId)}</code></dd>` +
    `<dt>Environment</dt><dd>${escape(config.environment)}</dd>` +
    `<dt>Tools at</dt><dd><code>${escape(config.resource)}</code></dd></dl>` +
    `${banner}` +
    `<form method="post" action="/oauth/browser/approve">` +
    `<input type="hidden" name="action" value="decide">` +
    `<input type="hidden" name="pair_code" value="${escape(pairCode)}">` +
    `<fieldset><legend>What ${escape(identity.name)} may do (untick anything it should not)</legend>${options}</fieldset>` +
    `<p><button type="submit" name="decision" value="approve">Approve</button> ` +
    `<button type="submit" name="decision" value="deny" class="secondary">Deny</button></p></form>`;
  return htmlResponse(error === undefined ? 200 : 400, `Approve ${identity.name}`, body);
}

function renderWorkspacePage(input: {
  readonly config: DotsBridgeConfig;
  readonly access: VerifiedAccess;
  readonly identity: BridgeIdentity;
  readonly result?: BrowserResult;
  readonly cookies?: readonly string[];
  readonly status?: number;
}): Response {
  const { config, access, identity, result } = input;
  const tools = describeTools(new Set(access.scopes), linkTools(identity, access.tools));
  const toolNames = tools.map((t) => String(t['name']));
  const resultHtml = result === undefined ? '' :
    `<section id="tool-result" class="${result.failed ? 'err' : 'ok'}" role="status">` +
    `<h2>Result: <code>${escape(result.tool)}</code> (HTTP ${String(result.status)})</h2>` +
    `<pre>${escape(JSON.stringify(result.payload, null, 2))}</pre></section>`;
  const forms = tools.map((t) => toolForm(String(t['name']), String(t['title']), String(t['description']))).join('');
  const body = `<h1>idk Browser Publisher — ${escape(identity.name)}</h1>` +
    `<dl><dt>Environment</dt><dd>${escape(config.environment)}</dd>` +
    `<dt>Worker subject</dt><dd><code>${escape(access.subject)}</code></dd>` +
    `<dt>Client ID</dt><dd><code>${escape(access.clientId)}</code></dd>` +
    `<dt>Grant ID</dt><dd><code>${escape(access.grantId)}</code></dd>` +
    `<dt>Authorized tools</dt><dd><code>${escape(toolNames.join(', '))}</code></dd></dl>` +
    `<form method="post" action="/oauth/browser/disconnect">` +
    `<button type="submit" class="secondary">Disconnect &amp; revoke grant</button></form>` +
    `${resultHtml}${forms}`;
  return htmlResponse(input.status ?? 200, `idk Browser Publisher — ${identity.name}`, body, input.cookies ?? []);
}

function parseFormArgs(tool: string, form: URLSearchParams): { readonly ok: true; readonly args: Record<string, unknown> } | { readonly ok: false; readonly error: string } {
  const rawPayload = form.get('payload');
  if (rawPayload !== null && rawPayload.trim() !== '') {
    try {
      const parsed: unknown = JSON.parse(rawPayload);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return { ok: false, error: 'Payload must be a JSON object.' };
      }
      return { ok: true, args: parsed as Record<string, unknown> };
    } catch {
      return { ok: false, error: 'Payload is not valid JSON.' };
    }
  }
  switch (tool) {
    case 'idk_health':
    case 'sources_list':
      return { ok: true, args: {} };
    case 'knowledge_search': {
      const args: Record<string, unknown> = {};
      const q = form.get('q')?.trim();
      const state = form.get('state')?.trim();
      const limit = form.get('limit')?.trim();
      const offset = form.get('offset')?.trim();
      if (q) args['q'] = q;
      if (state) args['state'] = state;
      if (limit) args['limit'] = Number(limit);
      if (offset) args['offset'] = Number(offset);
      return { ok: true, args };
    }
    case 'knowledge_read_article':
      return { ok: true, args: { articleId: form.get('articleId')?.trim() ?? '' } };
    case 'knowledge_read_revision':
      return { ok: true, args: { articleId: form.get('articleId')?.trim() ?? '', revisionId: form.get('revisionId')?.trim() ?? '' } };
    default:
      return { ok: true, args: {} };
  }
}

export function createBrowserBridgeRoutes(deps: BrowserBridgeDependencies): RouteDefinition[] {
  const { config, store } = deps;
  const allowed = browserIdentities(config);
  if (allowed.length === 0) return [];
  const callbackUri = browserCallbackUri(config);
  const runTool = createBridgeToolRunner({
    config, store, minter: deps.minter, stewardRoutes: deps.stewardRoutes,
    ...(deps.log === undefined ? {} : { log: deps.log }),
  });

  const allowedClient = (clientId: string): BridgeIdentity | undefined => {
    const identity = identityOfClient(config, clientId);
    return identity !== undefined && identity.redirectUris.includes(callbackUri) ? identity : undefined;
  };

  async function authenticateBrowser(request: Request): Promise<
    | { readonly ok: true; readonly access: VerifiedAccess; readonly identity: BridgeIdentity; readonly cookies: readonly string[] }
    | { readonly ok: false; readonly hadCookie: boolean }
  > {
    const at = cookieValue(request, BROWSER_ACCESS_COOKIE);
    const rt = cookieValue(request, BROWSER_REFRESH_COOKIE);
    const cid = cookieValue(request, BROWSER_CLIENT_COOKIE);
    const hadCookie = at !== null || rt !== null || cid !== null;
    if (at !== null) {
      const access = await store.verifyAccess(at);
      const identity = access === null ? undefined : allowedClient(access.clientId);
      if (access !== null && identity !== undefined && access.resource === config.resource && access.subject === identity.subject) {
        return { ok: true, access, identity, cookies: [] };
      }
    }
    if (rt !== null && cid !== null) {
      const identity = allowedClient(cid);
      if (identity !== undefined && !(await store.switchedOff())) {
        const refreshed = await store.refresh({ clientId: cid, refreshToken: rt, scope: null, resource: config.resource });
        if (typeof refreshed !== 'string') {
          const access = await store.verifyAccess(refreshed.accessToken);
          if (access !== null && access.subject === identity.subject && access.resource === config.resource) {
            const cookies = [
              cookie(BROWSER_ACCESS_COOKIE, refreshed.accessToken, refreshed.expiresIn),
              ...(refreshed.refreshToken === null ? [] : [cookie(BROWSER_REFRESH_COOKIE, refreshed.refreshToken, config.refreshTokenSeconds)]),
              cookie(BROWSER_CLIENT_COOKIE, cid, config.refreshTokenSeconds),
            ];
            return { ok: true, access, identity, cookies };
          }
        }
      }
    }
    return { ok: false, hadCookie };
  }

  const sameOrigin = (request: Request): boolean => request.headers.get('origin') === config.issuer;

  const operatorOf = async (request: Request): Promise<PersonContext | null> => {
    try {
      return await deps.auth.person(request);
    } catch (error) {
      if (error instanceof IdentityUnavailableError) return null;
      throw error;
    }
  };

  const home: RouteHandler = async (request) => {
    const auth = await authenticateBrowser(request);
    if (!auth.ok) {
      const clearCookies = auth.hadCookie ? clearSessionCookies() : [];
      const pkce = parsePkceCookie(cookieValue(request, BROWSER_PKCE_COOKIE));
      if (pkce?.mode === 'pair') {
        const identity = allowedClient(pkce.c);
        const norm = normalizePairCode(pkce.s);
        if (identity !== undefined && norm !== null) {
          return renderPairingPage({ config, identity, clientId: pkce.c, pairCode: norm, cookies: clearCookies });
        }
      }
      return renderConnectPage(config, allowed, undefined, clearCookies);
    }
    return renderWorkspacePage({ config, access: auth.access, identity: auth.identity, cookies: auth.cookies });
  };

  const startPairing: RouteHandler = async (request) => {
    if (!sameOrigin(request)) {
      return htmlResponse(403, 'Refused', '<h1>Refused</h1><p>This request must come from idk itself.</p>');
    }
    const bytes = await readAtMost(request, 8_192);
    if (bytes === null) return htmlResponse(413, 'Request too large', '<h1>Request too large</h1>');
    const form = new URLSearchParams(new TextDecoder('utf-8', { fatal: false }).decode(bytes));
    const clientId = form.get('client_id') ?? '';
    const identity = allowedClient(clientId);
    if (identity === undefined) {
      return htmlResponse(400, 'Unknown browser client', '<h1>Unknown browser client</h1><p>That client is not enabled for the browser publisher.</p>');
    }
    if (await store.switchedOff()) {
      return renderConnectPage(config, allowed, 'Stewardship is currently switched off. Pairing cannot start.');
    }
    const verifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(verifier, 'ascii').digest('base64url');
    const pairCode = newPairCode();
    const scopes = [...identityScopes(identity), OFFLINE_ACCESS];
    try {
      await store.createRequest({
        clientId, clientName: identity.name, redirectUri: callbackUri,
        state: pairStateTag(pairCode), scopes, codeChallenge: challenge,
      });
    } catch {
      return htmlResponse(503, 'Unavailable', '<h1>Unavailable</h1><p>Could not start pairing right now. Try again.</p>');
    }
    const pkceCookie = Buffer.from(JSON.stringify({ v: verifier, s: pairCode, c: clientId, mode: 'pair' }), 'utf8').toString('base64url');
    return renderPairingPage({
      config, identity, clientId, pairCode,
      cookies: [cookie(BROWSER_PKCE_COOKIE, pkceCookie, PKCE_SECONDS)],
    });
  };

  const completePairing: RouteHandler = async (request) => {
    if (!sameOrigin(request)) {
      return htmlResponse(403, 'Refused', '<h1>Refused</h1><p>This request must come from idk itself.</p>');
    }
    const pkce = parsePkceCookie(cookieValue(request, BROWSER_PKCE_COOKIE));
    const identity = pkce?.mode === 'pair' ? allowedClient(pkce.c) : undefined;
    const pairCode = pkce === null ? null : normalizePairCode(pkce.s);
    if (pkce === null || identity === undefined || pairCode === null) {
      return renderConnectPage(config, allowed, 'No active pairing in this browser. Start pairing again.', [clear(BROWSER_PKCE_COOKIE)]);
    }
    if (await store.switchedOff()) {
      return renderPairingPage({
        config, identity, clientId: pkce.c, pairCode,
        notice: 'Stewardship is currently switched off. Try again once it is enabled.',
      });
    }
    const claimed = await store.claimPairedCode({
      clientId: pkce.c, redirectUri: callbackUri, verifier: pkce.v, resource: config.resource,
    });
    if (claimed === 'pending') {
      return renderPairingPage({
        config, identity, clientId: pkce.c, pairCode,
        notice: `Waiting for operator approval. Have an idk operator approve ${pairCode} at ${config.issuer}/oauth/browser/approve, then click Complete connection again.`,
      });
    }
    if (typeof claimed === 'string') {
      return renderConnectPage(config, allowed, `Pairing expired, was denied, or was already used (${claimed}). Start pairing again.`, [clear(BROWSER_PKCE_COOKIE)]);
    }
    const cookies: string[] = [
      clear(BROWSER_PKCE_COOKIE),
      cookie(BROWSER_ACCESS_COOKIE, claimed.accessToken, claimed.expiresIn),
      ...(claimed.refreshToken === null ? [] : [cookie(BROWSER_REFRESH_COOKIE, claimed.refreshToken, config.refreshTokenSeconds)]),
      cookie(BROWSER_CLIENT_COOKIE, pkce.c, config.refreshTokenSeconds),
    ];
    return redirect(`${config.issuer}/oauth/browser`, 303, cookies);
  };

  const approveGet: RouteHandler = async (request) => {
    const person = await operatorOf(request);
    if (person === null) {
      return redirect(`${config.issuer}/auth/sign-in?return=${encodeURIComponent('/oauth/browser/approve')}`, 302);
    }
    if (!person.capabilities.has('operate')) {
      return htmlResponse(403, 'This account cannot approve links', '<h1>This account cannot approve links</h1><p>Only an idk operator can approve browser publisher pairing.</p>');
    }
    return renderApproveLookupPage(config, person.displayName);
  };

  const approvePost: RouteHandler = async (request) => {
    if (!sameOrigin(request)) {
      return htmlResponse(403, 'Refused', '<h1>Refused</h1><p>This form must come from idk itself.</p>');
    }
    const person = await operatorOf(request);
    if (person === null || !person.capabilities.has('operate')) {
      return htmlResponse(403, 'This account cannot approve links', '<h1>This account cannot approve links</h1><p>Only an idk operator can approve browser publisher pairing.</p>');
    }
    const bytes = await readAtMost(request, 8_192);
    if (bytes === null) return htmlResponse(413, 'Request too large', '<h1>Request too large</h1>');
    const form = new URLSearchParams(new TextDecoder('utf-8', { fatal: false }).decode(bytes));
    const action = form.get('action');
    const pairCode = normalizePairCode(form.get('pair_code'));
    if (pairCode === null) {
      return renderApproveLookupPage(config, person.displayName, 'Enter the 8-character pairing code shown in the bot’s browser (for example ABCD-EFGH).');
    }
    const tag = pairStateTag(pairCode);
    const pending = await store.readPairingRequest(tag, callbackUri);
    const identity = pending === null ? undefined : allowedClient(pending.clientId);
    if (pending === null || identity === undefined) {
      return renderApproveLookupPage(config, person.displayName, 'That pairing code was not found, expired, or was already decided. Ask the bot to start pairing again.');
    }
    if (action === 'lookup') {
      return renderApproveConsentPage({ config, identity, pending, pairCode, operatorName: person.displayName });
    }
    if (action !== 'decide') {
      return renderApproveLookupPage(config, person.displayName, 'Invalid action.');
    }
    const decision = form.get('decision');
    if (decision !== 'approve' && decision !== 'deny') {
      return renderApproveConsentPage({ config, identity, pending, pairCode, operatorName: person.displayName, error: 'Choose Approve or Deny.' });
    }
    let approved: string[] | null = null;
    if (decision === 'approve') {
      const allowedScopes = new Set<string>([...identityScopes(identity), OFFLINE_ACCESS]);
      approved = [...new Set(form.getAll('scope'))].filter((s) => pending.scopes.includes(s) && allowedScopes.has(s));
      if (!approved.some((s) => s !== OFFLINE_ACCESS)) {
        return renderApproveConsentPage({
          config, identity, pending, pairCode, operatorName: person.displayName,
          error: 'Choose at least one tool scope, or deny.',
        });
      }
      if (await store.switchedOff()) {
        return htmlResponse(503, 'Stewardship is switched off', '<h1>Stewardship is switched off</h1><p>Nothing was linked.</p>');
      }
    }
    const decided = await store.decidePairing(person.principal.id, tag, callbackUri, approved).catch(() => null);
    if (decided === null) {
      return renderApproveLookupPage(config, person.displayName, 'That pairing request expired or was already decided.');
    }
    if (decided.grantId === null) {
      return htmlResponse(200, 'Pairing denied', `<h1>Pairing denied</h1><p>No grant was created for <code>${escape(identity.subject)}</code>.</p>`);
    }
    return htmlResponse(200, 'Pairing approved',
      `<h1>Pairing approved</h1>` +
      `<div class="ok"><p>Approved <strong>${escape(identity.name)}</strong> (<code>${escape(identity.subject)}</code>) on <code>${escape(config.environment)}</code>.</p>` +
      `<p>Have ${escape(identity.name)} click <strong>Complete connection</strong> in its own browser within <strong>2 minutes</strong>.</p></div>` +
      `<dl><dt>Grant ID</dt><dd><code>${escape(decided.grantId)}</code></dd>` +
      `<dt>Client ID</dt><dd><code>${escape(decided.clientId)}</code></dd>` +
      `<dt>Approved scopes</dt><dd><code>${escape(decided.scopes.join(', '))}</code></dd></dl>` +
      `<p>Your browser holds no bot tokens. You can revoke this grant at any time via <code>/v1/admin/mcp/grants/${escape(decided.grantId)}/revoke</code> or the <strong>steward</strong> kill switch.</p>`);
  };

  const connect: RouteHandler = async (request) => {
    if (!sameOrigin(request)) {
      return htmlResponse(403, 'Refused', '<h1>Refused</h1><p>This request must come from idk itself.</p>');
    }
    const bytes = await readAtMost(request, 8_192);
    if (bytes === null) return htmlResponse(413, 'Request too large', '<h1>Request too large</h1>');
    const form = new URLSearchParams(new TextDecoder('utf-8', { fatal: false }).decode(bytes));
    const clientId = form.get('client_id') ?? '';
    const identity = allowedClient(clientId);
    if (identity === undefined) {
      return htmlResponse(400, 'Unknown browser client', '<h1>Unknown browser client</h1><p>That client is not enabled for the browser publisher.</p>');
    }
    const verifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(verifier, 'ascii').digest('base64url');
    const state = randomBytes(32).toString('base64url');
    const pkceCookie = Buffer.from(JSON.stringify({ v: verifier, s: state, c: clientId }), 'utf8').toString('base64url');
    const authorize = new URL(`${config.issuer}/oauth/authorize`);
    authorize.searchParams.set('response_type', 'code');
    authorize.searchParams.set('client_id', clientId);
    authorize.searchParams.set('redirect_uri', callbackUri);
    authorize.searchParams.set('code_challenge', challenge);
    authorize.searchParams.set('code_challenge_method', 'S256');
    authorize.searchParams.set('state', state);
    authorize.searchParams.set('resource', config.resource);
    authorize.searchParams.set('scope', [...identityScopes(identity), OFFLINE_ACCESS].join(' '));
    return redirect(authorize.href, 303, [cookie(BROWSER_PKCE_COOKIE, pkceCookie, PKCE_SECONDS)]);
  };

  const callback: RouteHandler = async (request) => {
    const params = new URL(request.url).searchParams;
    const iss = params.get('iss');
    if (iss !== config.issuer) {
      return htmlResponse(400, 'Invalid callback', '<h1>Invalid callback</h1><p>Unexpected issuer.</p>', [clear(BROWSER_PKCE_COOKIE)]);
    }
    const err = params.get('error');
    if (err !== null) {
      return htmlResponse(400, 'Link not approved', `<h1>Link not approved</h1><p>Authorization ended with <code>${escape(err)}</code>.</p>`,
        [clear(BROWSER_PKCE_COOKIE)]);
    }
    const pkce = parsePkceCookie(cookieValue(request, BROWSER_PKCE_COOKIE));
    const state = params.get('state');
    const code = params.get('code');
    if (pkce === null || state === null || code === null || !safeEqual(state, pkce.s) || allowedClient(pkce.c) === undefined) {
      return htmlResponse(400, 'Start connecting again', '<h1>Start connecting again</h1><p>The link request expired or did not start in this browser.</p>',
        [clear(BROWSER_PKCE_COOKIE)]);
    }
    const exchanged = await store.exchangeCode({
      clientId: pkce.c, code, redirectUri: callbackUri, verifier: pkce.v, resource: config.resource,
    });
    if (typeof exchanged === 'string') {
      return htmlResponse(400, 'Link failed', `<h1>Link failed</h1><p>Could not finish connecting (<code>${escape(exchanged)}</code>).</p>`,
        [clear(BROWSER_PKCE_COOKIE)]);
    }
    const cookies: string[] = [
      clear(BROWSER_PKCE_COOKIE),
      cookie(BROWSER_ACCESS_COOKIE, exchanged.accessToken, exchanged.expiresIn),
      ...(exchanged.refreshToken === null ? [] : [cookie(BROWSER_REFRESH_COOKIE, exchanged.refreshToken, config.refreshTokenSeconds)]),
      cookie(BROWSER_CLIENT_COOKIE, pkce.c, config.refreshTokenSeconds),
    ];
    // End the approving operator's person session automatically so this browser holds only the scoped bot grant.
    if (deps.signOutPerson !== undefined) {
      const signedOut = await deps.signOutPerson(request).catch(() => null);
      if (signedOut !== null) cookies.push(...signedOut.headers.getSetCookie());
    }
    return redirect(`${config.issuer}/oauth/browser`, 303, cookies);
  };

  const tool: RouteHandler = async (request) => {
    if (!sameOrigin(request)) {
      return wantsJson(request)
        ? jsonResponse(403, { error: 'origin_not_allowed' })
        : htmlResponse(403, 'Refused', '<h1>Refused</h1><p>This request must come from idk itself.</p>');
    }
    const auth = await authenticateBrowser(request);
    if (!auth.ok) {
      return wantsJson(request)
        ? jsonResponse(401, { error: 'unauthorized' })
        : renderConnectPage(config, allowed, 'Your publishing link is disconnected or revoked. Connect again with operator approval.');
    }
    const bytes = await readAtMost(request, MAX_BODY_BYTES);
    if (bytes === null) {
      return wantsJson(request)
        ? jsonResponse(413, { error: 'too_large' })
        : renderWorkspacePage({
          config, access: auth.access, identity: auth.identity, cookies: auth.cookies, status: 413,
          result: { tool: '', status: 413, failed: true, payload: { error: 'too_large' } },
        });
    }
    const contentType = request.headers.get('content-type') ?? '';
    let toolName: string;
    let args: Record<string, unknown>;
    if (/^application\/json\b/i.test(contentType)) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      } catch {
        return jsonResponse(400, { error: 'invalid_json' });
      }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return jsonResponse(400, { error: 'invalid_request' });
      }
      const obj = parsed as Record<string, unknown>;
      toolName = typeof obj['tool'] === 'string' ? obj['tool'] : '';
      const rawArgs = obj['arguments'];
      args = typeof rawArgs === 'object' && rawArgs !== null && !Array.isArray(rawArgs) ? rawArgs as Record<string, unknown> : {};
    } else if (/^application\/x-www-form-urlencoded\b/i.test(contentType)) {
      const form = new URLSearchParams(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      toolName = form.get('tool')?.trim() ?? '';
      const parsed = parseFormArgs(toolName, form);
      if (!parsed.ok) {
        const result: BrowserResult = { tool: toolName, status: 400, failed: true, payload: { error: 'invalid_arguments', detail: [parsed.error] } };
        return wantsJson(request)
          ? jsonResponse(400, result.payload)
          : renderWorkspacePage({ config, access: auth.access, identity: auth.identity, result, cookies: auth.cookies, status: 400 });
      }
      args = parsed.args;
    } else {
      return wantsJson(request)
        ? jsonResponse(415, { error: 'unsupported_media_type' })
        : htmlResponse(415, 'Unsupported media type', '<h1>Unsupported media type</h1>');
    }

    const outcome = await runTool(auth.access, auth.identity, toolName, args);
    let result: BrowserResult;
    switch (outcome.kind) {
      case 'unknown_tool':
        result = { tool: toolName, status: 403, failed: true, payload: { error: 'unknown_tool', message: 'Unknown tool' } };
        break;
      case 'insufficient_scope':
        result = { tool: toolName, status: 403, failed: true, payload: { error: 'insufficient_scope', required: outcome.required } };
        break;
      case 'internal':
        result = { tool: toolName, status: 500, failed: true, payload: { error: 'unavailable' } };
        break;
      case 'result':
        result = { tool: toolName, status: outcome.status, failed: outcome.failed, payload: outcome.payload };
        break;
    }
    if (wantsJson(request)) {
      const response = jsonResponse(result.status, result.payload, { 'cache-control': 'no-store' });
      if (auth.cookies.length === 0) return response;
      const headers = new Headers(response.headers);
      for (const c of auth.cookies) headers.append('set-cookie', c);
      return new Response(response.body, { status: response.status, headers });
    }
    return renderWorkspacePage({
      config, access: auth.access, identity: auth.identity, result, cookies: auth.cookies,
      status: result.status >= 400 ? result.status : 200,
    });
  };

  const disconnect: RouteHandler = async (request) => {
    if (!sameOrigin(request)) {
      return htmlResponse(403, 'Refused', '<h1>Refused</h1><p>This request must come from idk itself.</p>');
    }
    const cid = cookieValue(request, BROWSER_CLIENT_COOKIE);
    const rt = cookieValue(request, BROWSER_REFRESH_COOKIE);
    const at = cookieValue(request, BROWSER_ACCESS_COOKIE);
    if (cid !== null && allowedClient(cid) !== undefined) {
      if (rt !== null) await store.revoke(cid, rt);
      else if (at !== null) await store.revoke(cid, at);
    }
    return redirect(`${config.issuer}/oauth/browser`, 303, clearSessionCookies());
  };

  return [
    { pattern: '/oauth/browser', methods: { GET: home } },
    { pattern: '/oauth/browser/pair', methods: { POST: startPairing } },
    { pattern: '/oauth/browser/complete', methods: { POST: completePairing } },
    { pattern: '/oauth/browser/approve', methods: { GET: approveGet, POST: approvePost } },
    { pattern: '/oauth/browser/connect', methods: { POST: connect } },
    { pattern: '/oauth/browser/callback', methods: { GET: callback } },
    { pattern: '/oauth/browser/tool', methods: { POST: tool } },
    { pattern: '/oauth/browser/disconnect', methods: { POST: disconnect } },
  ];
}
