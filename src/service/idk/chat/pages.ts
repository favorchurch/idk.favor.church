import { randomBytes } from 'node:crypto';
import type { ConnectedAssistant } from './links.js';

/** The pages a person sees while connecting an assistant to idk, and where they disconnect one. */
const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${String(char.charCodeAt(0))};`);

const STYLE = `
@font-face { font-family: 'Favorvetica'; src: url('/fonts/Favorvetica-Bold.otf') format('opentype'); font-weight: 700; font-display: swap; }
@font-face { font-family: 'Favor Sans'; src: url('/fonts/FavorSans.otf') format('opentype'); font-weight: 400; font-display: swap; }
@font-face { font-family: 'Favor Sans'; src: url('/fonts/FavorSans-Bold.otf') format('opentype'); font-weight: 700; font-display: swap; }
:root { color-scheme: light dark; --paper: #fef1e8; --ink: #121411; --ink-2: #625f59; --rule: #ded8d1; --focus: #005eb8; }
@media (prefers-color-scheme: dark) { :root { --paper: #22262c; --ink: #f3f0eb; --ink-2: #c5c3bf; --rule: #626a73; --focus: #9edaff; } }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100dvh; padding: 24px 16px 48px; background: var(--paper); color: var(--ink); font: 1rem/1.5 'Favor Sans', 'Helvetica Neue', Arial, sans-serif; }
main { max-width: 32rem; margin: 10vh auto 0; }
h1 { margin: 0 0 16px; font-synthesis: none; font: 700 clamp(2rem, 8vw, 3rem)/.96 'Favorvetica', 'Helvetica Neue', Arial, sans-serif; letter-spacing: -.03em; text-wrap: balance; overflow-wrap: anywhere; }
p { margin: 0 0 16px; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; }
.quiet { color: var(--ink-2); }
.row { display: flex; flex-wrap: wrap; gap: 12px; margin: 24px 0; }
button, .go { display: inline-flex; align-items: center; min-height: 44px; padding: 0 20px; border: 2px solid var(--ink); border-radius: 999px; background: transparent; color: var(--ink); font: inherit; font-weight: 700; text-decoration: none; cursor: pointer; }
button.main { background: var(--ink); color: var(--paper); }
a { color: inherit; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
ul { list-style: none; margin: 24px 0; padding: 0; border-top: 2px solid var(--ink); }
li { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 0; border-bottom: 1px solid var(--rule); }
li strong, li span { display: block; }
::selection { background: var(--ink); color: var(--paper); }
form { margin: 0; }
`;

function page(status: number, title: string, body: string, sendsTo?: string): Response {
  const nonce = randomBytes(16).toString('base64');
  return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${escape(title)}</title><style nonce="${nonce}">${STYLE}</style></head>
<body><main>${body}</main></body></html>
`, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      // Same-origin, not no-referrer: a browser would send `Origin: null` with the form otherwise.
      'referrer-policy': 'same-origin',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      // The answer redirects to the assistant, which a browser counts as part of sending the form.
      'content-security-policy': `default-src 'none'; style-src 'nonce-${nonce}'; font-src 'self'; form-action 'self'${sendsTo === undefined ? '' : ` ${sendsTo}`}; base-uri 'none'; frame-ancestors 'none'`,
    },
  });
}

export const noticePage = (status: number, title: string, detail: string, action?: { readonly label: string; readonly href: string }): Response =>
  page(status, title, `<h1>${escape(title)}</h1><p>${escape(detail)}</p>${action === undefined ? '' : `<p class="row"><a class="go" href="${escape(action.href)}">${escape(action.label)}</a></p>`}`);

export function connectAssistantPage(input: {
  readonly requestId: string; readonly clientName: string; readonly redirectUri: string; readonly personName: string; readonly action: string; readonly connections: string;
}): Response {
  const { host, origin } = new URL(input.redirectUri);
  const client = escape(input.clientName);
  return page(200, `Connect ${input.clientName} to idk`, `<h1>connect ${client} to idk.</h1>
<p>You are signed in as <strong>${escape(input.personName)}</strong>. ${client} will be able to search and read the articles you can read here. It cannot change anything.</p>
<p>Only connect if you started this yourself just now. You will go back to <strong>${escape(host)}</strong>.</p>
<form method="post" action="${escape(input.action)}"><input type="hidden" name="request_id" value="${escape(input.requestId)}">
<div class="row"><button class="main" name="decision" value="connect">connect</button><button name="decision" value="cancel">not now</button></div></form>
<p class="quiet">You can disconnect it any time from <a href="${escape(input.connections)}">connected assistants</a>.</p>`, origin);
}

export function connectionsPage(input: { readonly personName: string; readonly connected: readonly ConnectedAssistant[]; readonly action: string }): Response {
  const row = (one: ConnectedAssistant) => {
    const day = new Date(one.at).toISOString().slice(0, 10);
    return `<li><div><strong>${escape(one.clientName)}</strong><span class="quiet">Connected ${day}</span></div>
<form method="post" action="${escape(input.action)}"><button name="disconnect" value="${escape(one.id)}" aria-label="Disconnect ${escape(one.clientName)}, connected ${day}">disconnect</button></form></li>`;
  };
  return page(200, 'Connected assistants', `<h1>connected assistants.</h1>
${input.connected.length === 0
    ? '<p>No assistant is connected to idk as you.</p>'
    : `<p>These can search and read idk as <strong>${escape(input.personName)}</strong>. Disconnecting one stops it straight away.</p><ul>${input.connected.map(row).join('')}</ul>`}
<p class="row"><a class="go" href="/">back to idk</a></p>`);
}
