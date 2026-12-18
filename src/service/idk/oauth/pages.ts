import { TOOLS } from '../mcp/tools.js';
import { BRIDGE_SCOPES, OFFLINE_ACCESS, type BridgeIdentity, type DotsBridgeConfig } from './config.js';
import type { PendingRequest } from './store.js';

/**
 * The operator's consent page and plain message pages. Server-rendered, no script, every value
 * escaped. The page names exactly what is being linked: which client, to which worker subject,
 * in which environment, with which tools, and where the approval goes next.
 */
const escape = (value: string): string => value.replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[c] ?? c);

const SCOPE_WORDS: Record<string, string> = {
  'knowledge:read': 'Read every article, revision, and source',
  'knowledge:publish': 'Publish, roll back, and deprecate articles; change sources',
  'gaps:read': 'Read the questions people chose to send, and operator answers',
  'gaps:write': 'Update those questions, post follow-ups, and message the asker',
  'escalations:write': 'Post a message to a configured Google Chat space',
  'signals:read': 'Read helpfulness counts, anonymous notes, and flags (never who)',
  'activity:write': 'Show "B3 is working on this" on an article',
  'health:read': 'Check idk\'s health and kill switches',
  [OFFLINE_ACCESS]: 'Stay linked without asking again (refresh tokens)',
};

/** What a scope means for this bot. A limited bot's line names its own tools, not everything the scope covers. */
function scopeWords(identity: BridgeIdentity, scope: string): string {
  const { tools } = identity;
  if (tools === null || scope === OFFLINE_ACCESS) return SCOPE_WORDS[scope] ?? scope;
  return TOOLS.filter((tool) => tools.has(tool.name) && (tool.scopes as readonly string[]).includes(scope))
    .map((tool) => tool.title).join(', ');
}

function shell(status: number, title: string, body: string): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${escape(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem;color:#1a1a1a}
h1{font-size:1.4rem}dl{display:grid;grid-template-columns:max-content 1fr;gap:.25rem 1rem}dt{font-weight:600}
dd{margin:0;word-break:break-all}fieldset{border:1px solid #ccc;padding:.75rem 1rem}label{display:block;margin:.35rem 0}
.warn{background:#fff6e0;border-left:4px solid #e0a800;padding:.5rem 1rem}.error{color:#a00000}
button{font:inherit;padding:.5rem 1.25rem;margin-right:.75rem}</style></head><body>${body}</body></html>`;
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      // Same-origin, not no-referrer: under no-referrer a browser sends `Origin: null` on the
      // consent form's POST, and the origin check would refuse every approval.
      'referrer-policy': 'same-origin',
      'x-frame-options': 'DENY',
      // No one may frame the consent page, Rock included, whatever the deployment's embed origins.
      'content-security-policy': "frame-ancestors 'none'",
    },
  });
}

export function messagePage(status: number, title: string, detail: string): Response {
  return shell(status, title, `<h1>${escape(title)}</h1><p>${escape(detail)}</p>`);
}

export function consentPage(input: {
  readonly requestId: string;
  readonly pending: PendingRequest;
  readonly config: DotsBridgeConfig;
  readonly identity: BridgeIdentity;
  readonly operatorName: string;
  readonly error?: string;
}): Response {
  const { pending, config, identity } = input;
  const name = escape(identity.name);
  const requested = new Set(pending.scopes);
  const options = [...BRIDGE_SCOPES, OFFLINE_ACCESS].filter((scope) => requested.has(scope)).map((scope) =>
    `<label><input type="checkbox" name="scope" value="${escape(scope)}" checked> <strong>${escape(scope)}</strong>: ` +
    `${escape(scopeWords(identity, scope))}</label>`).join('');
  const destination = new URL(pending.redirectUri).host;
  const body = `<h1>Link ${escape(pending.clientName)} to ${name}?</h1>
<p>Hey, ${escape(input.operatorName)}! Approving lets this connection use idk's tools <strong>as ${name}</strong>
(${escape(identity.subject)}), never as you.</p>
<p class="warn">Only approve this if you started connecting ${name} just now. If you did not, choose <strong>Deny</strong>.</p>
<dl><dt>Client</dt><dd>${escape(pending.clientId)}</dd>
<dt>Sends you back to</dt><dd>${escape(destination)}</dd>
<dt>Environment</dt><dd>${escape(config.environment)}</dd>
<dt>Tools at</dt><dd>${escape(config.resource)}</dd></dl>
${input.error === undefined ? '' : `<p class="error">${escape(input.error)}</p>`}
<form method="post" action="/oauth/authorize">
<input type="hidden" name="request_id" value="${escape(input.requestId)}">
<fieldset><legend>What ${name} may do (untick anything it should not)</legend>${options}</fieldset>
<p><button type="submit" name="decision" value="approve">Approve</button>
<button type="submit" name="decision" value="deny">Deny</button></p>
</form>
<p>You can undo this any time: engage the <strong>steward</strong> kill switch (it stops every bot), or revoke
this link from idk.</p>`;
  return shell(input.error === undefined ? 200 : 400, `Link ${identity.name}`, body);
}
