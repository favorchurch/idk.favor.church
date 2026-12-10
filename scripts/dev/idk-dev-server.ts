// LOCAL DEVELOPMENT ONLY. Never under api/, never imported by anything that is deployed.
//
// The real idk application (src/service/idk/compose.ts), composed over in-process Postgres (PGlite)
// with the real migrations, roles and row policies, and synthetic data (./seed.ts). Around it, only
// stand-ins for what lives outside this repository:
//   - sign-in: a page that lets you pick a synthetic person, instead of Rock Auth0;
//   - Rock: fake readers that answer from the synthetic people in ./seed.ts;
//   - the model: a deterministic mock (./model.ts); no model is ever called;
//   - Basecamp's consent screen: a page that grants a synthetic connection. Filing stays OFF, so
//     submitting answers exactly as a deployment without the filing gate does;
//   - file storage: in this process's memory, with a scanner that only checks a file is what its
//     type says. `--no-storage` binds nothing instead, as a deployment without storage does.
// It serves the built web client (web/dist) for every other address, as vercel.json does.
//
//   cd web && pnpm run build && cd ..
//   node --experimental-transform-types --no-warnings --import ./scripts/dev/register.mjs scripts/dev/idk-dev-server.ts
import type { AccessMapGrantKind } from '../../src/domain/idk/access-v2.js';
import { randomBytes } from 'node:crypto';
import { AesGcmEnvelopeCipher } from '../../src/adapters/crypto/aes-gcm-envelope.js';
import { Sealer } from '../../src/service/idk/sealing.js';
//
// Then open http://localhost:5199. Nothing leaves this machine.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PostgresCapabilityGrants } from '../../src/adapters/postgres/identity-grants.js';
import { MemoryObjectStore } from '../../src/adapters/storage/memory-object-store.js';
import { createModelGateway } from '../../src/model-gateway/gateway.js';
import type { Worker } from '../../src/ports/idk/access.js';
import type { DelegatedAuthorizer, SecretStore } from '../../src/ports/idk/filing.js';
import type { UploadScanner } from '../../src/ports/idk/object-store.js';
import type { WorkerContext } from '../../src/ports/idk/request-context.js';
import type { SignInProvider } from '../../src/ports/sign-in.js';
import { createService } from '../../src/service/router.js';
import { createTemplateCatalog } from '../../src/service/idk/ask/template-catalog.js';
import { NATIVE_ASK_SETTINGS } from '../../src/service/idk/ask/native-settings.js';
import { createIdkApplication } from '../../src/service/idk/compose.js';
import { ModelSettings } from '../../src/service/idk/model/settings.js';
import { JobQueue } from '../../src/service/idk/jobs/queue.js';
import { PostgresKnowledgePublisher } from '../../src/service/idk/knowledge/publisher.js';
import { stewardConfigFromEnv } from '../../src/service/idk/steward/config.js';
import { StewardControlPlane } from '../../src/service/idk/steward/control-plane.js';
import { InMemoryStateStore } from '../../src/testing/in-memory-state-store.js';
import { DevDatabase } from './database.js';
import { DevModel } from './model.js';
import { ARTICLE, PEOPLE, rockPerson, seed } from './seed.js';

const args = new Set(process.argv.slice(2));
const PORT = Number(process.env['IDK_DEV_PORT'] ?? 5199);
const ORIGIN = `http://localhost:${String(PORT)}`;
const DIST = resolve(fileURLToPath(new URL('../../web/dist/', import.meta.url)));
const STORAGE = !args.has('--no-storage');
const steward: Worker = { kind: 'worker', id: 'worker:bananabot' };
const bananabot: WorkerContext = { kind: 'worker', principal: steward, scopes: new Set() };

const html = (title: string, body: string) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${title}</title><style>body{font:16px/1.5 system-ui;max-width:36rem;margin:3rem auto;padding:0 1rem}a{display:block;margin:.5rem 0}
p.note{color:#555}</style><h1>${title}</h1>${body}<p class="note">Local development stand-in. Synthetic people only.</p>`;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`);

/** Rock Auth0, replaced by a page that lists the synthetic people. */
const signIn: SignInProvider = {
  authorizeUrl: ({ state, redirectUri }) => `${ORIGIN}/dev/sign-in?state=${encodeURIComponent(state)}&redirect_uri=${encodeURIComponent(redirectUri)}`,
  exchange: ({ code }) => {
    const person = rockPerson(code);
    if (person === null) return Promise.resolve({ ok: false, reason: 'exchange-failed' });
    return Promise.resolve({
      ok: true,
      identity: { rockPersonId: person.rockId, subject: `dev|${person.rockId}`, expiresAt: new Date(Date.now() + 8 * 3_600_000) },
      displayName: person.name,
    });
  },
};

/** Basecamp's consent screen, replaced by a page that grants a synthetic connection. */
const authorizer: DelegatedAuthorizer = {
  authorizationUrl: ({ state, redirectUri }) => `${ORIGIN}/dev/basecamp?state=${encodeURIComponent(state)}&redirect_uri=${encodeURIComponent(redirectUri)}`,
  member: (token) => Promise.resolve(token === 'synthetic-dev-token'),
  exchange: () => Promise.resolve({
    tokens: { accessToken: 'synthetic-dev-token', refreshToken: null, expiresAt: null },
    account: { ref: '7000001', displayName: 'Sam Sample (synthetic Basecamp)' },
    scopes: [],
  }),
};

const fixtureGrants: readonly [AccessMapGrantKind, number, string][] = [
  ['tier-staff', 501, 'Synthetic staff'], ['tier-leaders', 502, 'Synthetic leaders'],
  ['edit', 503, 'Synthetic contributors'], ['ask-testers', 504, 'Synthetic Ask Testers'],
  ['operate', 505, 'Synthetic operators'], ['tier-admins', 505, 'Synthetic operators'], ['edit', 505, 'Synthetic operators'], ['ask-testers', 505, 'Synthetic operators'],
];

class MemorySecrets implements SecretStore {
  readonly #values = new Map<string, string>();
  put(value: string) {
    const ref = `dev-secret-${String(this.#values.size + 1)}`;
    this.#values.set(ref, value);
    return Promise.resolve(ref);
  }
  get(ref: string) {
    return Promise.resolve(this.#values.get(ref) ?? null);
  }
  remove(ref: string) {
    this.#values.delete(ref);
    return Promise.resolve();
  }
}

/** Not a malware scanner. The service already checks the bytes match the declared type. */
const devScanner: UploadScanner = { scan: () => Promise.resolve('clean') };

// Local only: a fresh data key per run, never written anywhere. Private content is sealed as in a
// deployment (0013), so the dev server exercises the same paths.
const cipher = new AesGcmEnvelopeCipher({
  environment: 'local', activeKeyId: 'dev-run', keys: new Map([['dev-run', new Uint8Array(randomBytes(32))]]),
});
const sealer = new Sealer(cipher);

const db = await DevDatabase.create();
const objects = new MemoryObjectStore();
const now = Date.now;
const publisher = new PostgresKnowledgePublisher({ db, now, linkHosts: ['example.test'] });
await seed(db, publisher, objects, steward, now());

// Bananabot is not run here. The dev routes below act as it would, through the same control plane.
const plane = new StewardControlPlane({
  db, queue: new JobQueue({ clock: now }), publisher, clock: now, sealer,
  config: { chatMessagesPerDay: 50, followUpsPerQuestion: 10, chatSpaces: [] },
});

// The operator's model settings screen, working end to end: a key is sealed and stored, the switch
// moves, the audit rows are written. The stand-in difference: this process can never build the live
// provider (its gateway is the dev mock, in a `local` environment), so "live answers on" changes the
// switch and nothing else: answers stay the mock, and no key is ever used.
const modelSettings = new ModelSettings({ db, sealer, environment: 'preview', available: true, now });

const app = createIdkApplication({
  db,
  cipher,
  modelSettings,
  serviceOrigin: ORIGIN,
  identity: {
    environment: 'preview',
    serviceOrigin: ORIGIN,
    signIn,
    sessions: new InMemoryStateStore(),
    grants: {
      forEnvironment: () => Promise.resolve([]),
      killSwitchEngaged: (name, reader) => new PostgresCapabilityGrants(db).killSwitchEngaged(name, reader),
    },
    memberships: {
      activeSecurityRoles: (rockId, candidates) =>
        Promise.resolve(new Set((rockPerson(rockId)?.groups ?? []).filter((group) => candidates.has(group)))),
    },
    personStanding: { isActivePerson: (rockId) => Promise.resolve(rockPerson(rockId)?.active === true) },
    accessMap: {
      forEnvironment: () => Promise.resolve(fixtureGrants.map(([grant, group]) => ({
        grant, principalKind: 'SecurityRole', principalGuid: String(group), campus: 'GLB',
      }))),
      familyCampus: () => Promise.resolve('MNL'),
      roleLabels: () => Promise.resolve(new Map(fixtureGrants.map(([, group, label]) => [`SecurityRole:${group}`, label]))),
      activePrincipals: (rockId) => Promise.resolve(new Set((rockPerson(rockId)?.groups ?? []).map((group) => `SecurityRole:${group}`))),
    },
    workerTokens: { verify: () => Promise.resolve(null) },
    now,
    decisionTtlMs: 0,
  },
  gateway: createModelGateway({ env: { RI_ENVIRONMENT: 'local' }, mockProvider: new DevModel() }),
  model: NATIVE_ASK_SETTINGS.model,
  linkHosts: ['example.test'],
  // The real catalog. Synthetic filing targets, so a request can be confirmed; filing itself stays off.
  templates: createTemplateCatalog({
    filingTargets: {
      'general-issue': { account: '7000001', container: '7000002', list: '7000003' },
      'email-request': { account: '7000001', container: '7000002', list: '7000004' },
    },
  }),
  steward: stewardConfigFromEnv({ IDK_SERVICE_ORIGIN: ORIGIN }),
  cronSecret: undefined,
  ...(STORAGE ? { objects, scanner: devScanner } : {}),
  secrets: new MemorySecrets(),
  connections: { authorizer, accountRef: '7000001', redirectUri: `${ORIGIN}/v1/connections/basecamp/callback` },
  now,
});
const service = createService({ environment: 'local', modelMode: 'mock', routes: app.routes });

// ----- B3, acting as Bananabot would, for the journeys -----

async function devB3(url: URL): Promise<Response> {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  try {
    if (url.pathname === '/dev/b3/cases') return json(await plane.listGaps(bananabot, { limit: 50 }));
    const caseId = url.searchParams.get('case') ?? '';
    if (url.pathname === '/dev/b3/progress') {
      return json(await plane.updateGap(bananabot, caseId, { status: 'researching', expectedBy: url.searchParams.get('expected') ?? null }));
    }
    if (url.pathname === '/dev/b3/resolve') {
      const resolution = url.searchParams.get('resolution') === 'resolved' ? 'resolved' : 'insufficient-evidence';
      return json(await plane.resolve(bananabot, caseId, resolution === 'resolved' ? { resolution, articleId: ARTICLE.template } : { resolution }));
    }
    if (url.pathname === '/dev/b3/activity') {
      const at = Date.now();
      const article = url.searchParams.get('article') ?? ARTICLE.basecamp;
      await db.admin(`INSERT INTO idk.activity_events (event_id, kind, article_id, issued_at, expires_at) VALUES ($1, $2, $3, $4, $5)`,
        [`dev-${String(at)}`, url.searchParams.get('kind') ?? 'verifying', article, new Date(at).toISOString(), new Date(at + 60_000).toISOString()]);
      return json({ ok: true });
    }
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'failed' }, 400);
  }
  return json({ error: 'not_found' }, 404);
}

function devPage(url: URL): Response | null {
  const page = (body: string) => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8', ...app.headers } });
  if (url.pathname === '/dev/sign-in') {
    const state = url.searchParams.get('state') ?? '';
    const back = url.searchParams.get('redirect_uri') ?? `${ORIGIN}/auth/callback`;
    const links = Object.values(PEOPLE).map((person) =>
      `<a href="${esc(back)}?code=${person.rockId}&amp;state=${encodeURIComponent(state)}">Sign in as ${esc(person.name)}</a>`).join('');
    return page(html('Sign in (development)', links));
  }
  if (url.pathname === '/dev/basecamp') {
    const back = url.searchParams.get('redirect_uri') ?? '';
    const state = url.searchParams.get('state') ?? '';
    if (!back.startsWith(`${ORIGIN}/`)) return new Response('bad redirect', { status: 400 });
    return page(html('Connect Basecamp (development)', `<a href="${esc(back)}?code=dev-code&amp;state=${encodeURIComponent(state)}">Allow idk to file as Sam Sample (synthetic)</a>`));
  }
  return null;
}

// ----- Serving -----

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.otf': 'font/otf', '.ttf': 'font/ttf', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
};
const API = /^\/(v1|auth|internal)(\/|$)|^\/health$/;

function staticFile(pathname: string, res: ServerResponse): void {
  const wanted = normalize(join(DIST, decodeURIComponent(pathname)));
  const inside = wanted.startsWith(DIST) && existsSync(wanted) && statSync(wanted).isFile();
  // Any other address is the app: the client's router decides, and the service decides what it shows.
  const file = inside ? wanted : join(DIST, 'index.html');
  if (!existsSync(file)) {
    res.writeHead(503, { 'content-type': 'text/plain' }).end('Build the web client first: cd web && pnpm run build');
    return;
  }
  res.writeHead(200, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    'cache-control': inside && file.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    ...app.headers,
  });
  createReadStream(file).pipe(res);
}

async function toRequest(req: IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) for (const v of value) headers.append(name, v);
    else if (value !== undefined) headers.set(name, value);
  }
  const method = req.method ?? 'GET';
  return new Request(`${ORIGIN}${req.url ?? '/'}`, {
    method, headers, ...(method === 'GET' || method === 'HEAD' ? {} : { body: Buffer.concat(chunks) }),
  });
}

async function send(response: Response, res: ServerResponse, extra: Record<string, string> = {}) {
  const headers: Record<string, string | string[]> = { ...extra };
  response.headers.forEach((value, name) => {
    if (name === 'set-cookie') return;
    headers[name] = value;
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) headers['set-cookie'] = cookies;
  res.writeHead(response.status, headers);
  if (response.body === null) {
    res.end();
    return;
  }
  // Streamed as it arrives, so a turn's events reach the page one by one.
  const reader = response.body.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    res.write(value);
  }
  res.end();
}

createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? '/', ORIGIN);
    try {
      if (url.pathname.startsWith('/dev/b3/')) return await send(await devB3(url), res);
      const dev = devPage(url);
      if (dev !== null) return await send(dev, res);
      if (API.test(url.pathname)) {
        const response = await service(await toRequest(req));
        return await send(response, res, { ...app.headers });
      }
      staticFile(url.pathname, res);
    } catch (error) {
      console.error(error);
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'dev_server_failed' }));
    }
  })();
}).listen(PORT, 'localhost', () => {
  console.log(`idk dev server (synthetic data, mock model, filing off, storage ${STORAGE ? 'in memory' : 'unbound'}): ${ORIGIN}`);
});
