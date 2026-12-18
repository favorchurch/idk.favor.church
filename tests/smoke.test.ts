import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error a plain script without type declarations
import * as smoke from '../scripts/smoke.mjs';
import { PostgresCapabilityGrants } from '../src/adapters/postgres/identity-grants.js';
import { createModelGateway } from '../src/model-gateway/gateway.js';
import { createIdkApplication } from '../src/service/idk/compose.js';
import { stewardConfigFromEnv } from '../src/service/idk/steward/config.js';
import { startDeployedService } from '../src/service/index.js';
import { InMemoryStateStore } from '../src/testing/in-memory-state-store.js';
import { knowledgeHarness, LINK_HOSTS, type Harness } from './idk-knowledge-fixture.js';
import { testCipher } from './idk-sealing-support.js';

// The smoke checks, run against the composed application over the real migrations and roles, with
// the page shell served the way vercel.json says a deployment serves it. Synthetic data only, and
// nothing leaves the process.
const ORIGIN = 'https://idk-preview.example.test';
const ISSUER = 'https://tenant.example.test/';
let h: Harness;
let service: (request: Request) => Promise<Response>;

interface Result { name: string; ok: boolean; detail: string }
const { runSmoke, looksLikePreview } = smoke as {
  runSmoke: (base: string, options?: { slug?: string; fetch?: typeof fetch }) => Promise<Result[]>;
  looksLikePreview: (base: string) => boolean;
};

interface VercelConfig {
  headers?: { source: string; headers: { key: string; value: string }[] }[];
  rewrites?: { source: string; destination: string }[];
}
const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')) as VercelConfig;
const toFunction = (path: string) => (vercel.rewrites ?? []).some((r) => r.destination === '/api' &&
  new RegExp(`^${r.source.replace(/:path\*/, '.*')}$`).test(path));

/** What a deployment does with a request: the function for its paths, the page shell for the rest. */
function deployment(overrides: (path: string, response: Response) => Response = (_, r) => r): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    let response: Response;
    if (toFunction(path)) {
      response = await service(request);
    } else {
      const headers = new Headers({ 'content-type': 'text/html; charset=utf-8' });
      const rule = vercel.headers?.[0];
      if (rule && new RegExp(`^${rule.source}$`).test(path)) for (const h of rule.headers) headers.set(h.key, h.value);
      response = new Response('<!doctype html><html><body><div id="root"></div></body></html>', { headers });
    }
    return overrides(path, response);
  }) as typeof fetch;
}

beforeAll(async () => {
  h = await knowledgeHarness();
  const app = createIdkApplication({
    db: h.db,
    cipher: testCipher(),
    serviceOrigin: ORIGIN,
    identity: {
      environment: 'preview',
      serviceOrigin: ORIGIN,
      embedOrigins: ['https://rock-preview.example.test'],
      signIn: {
        authorizeUrl: ({ state, codeChallenge, redirectUri }: { state: string; codeChallenge: string; redirectUri: string }) => {
          const url = new URL('authorize', ISSUER);
          url.search = new URLSearchParams({ response_type: 'code', client_id: 'synthetic-client', redirect_uri: redirectUri,
            state, code_challenge: codeChallenge, code_challenge_method: 'S256' }).toString();
          return url.toString();
        },
        exchange: async () => ({ ok: false }),
      } as never,
      sessions: new InMemoryStateStore(),
      grants: {
        forEnvironment: async () => [],
        killSwitchEngaged: (name, reader) => new PostgresCapabilityGrants(h.db).killSwitchEngaged(name, reader),
      },
      memberships: { activeSecurityRoles: async () => new Set<number>() },
      workerTokens: { verify: () => Promise.resolve(null) },
    },
    gateway: createModelGateway({ env: { RI_ENVIRONMENT: 'test' } }),
    model: 'mock',
    linkHosts: LINK_HOSTS,
    templates: { list: () => Promise.resolve([]) },
    steward: stewardConfigFromEnv({ IDK_SERVICE_ORIGIN: ORIGIN }),
    cronSecret: undefined,
  });
  // The same wrapper a deployment runs, so its headers and health answer are the real ones.
  service = startDeployedService(
    { RI_ENVIRONMENT: 'deployed-preview', RI_MODEL_CALLS: 'mock' },
    { createApplication: () => ({ routes: app.routes, headers: app.headers }) },
  );
});
afterAll(async () => h.db.close());

const failures = (results: Result[]) =>
  results.filter((r) => !r.ok).map((r) => `${r.name}: ${r.detail}`);

describe('the preview smoke checks', () => {
  it('pass against a deployment of this code', async () => {
    const results = await runSmoke(ORIGIN, { fetch: deployment(), slug: 'weekend-email' });
    expect(failures(results)).toEqual([]);
    expect(results.length).toBeGreaterThanOrEqual(10);
  });

  it('stop after the first check when the deployment is not the preview', async () => {
    const production = (path: string, response: Response) => path === '/health'
      ? Response.json({ status: 'ok', environment: 'deployed-production', modelMode: 'mock' })
      : response;
    let sent = 0;
    const counting = deployment(production);
    const results = await runSmoke(ORIGIN, { fetch: ((input: string, init?: RequestInit) => { sent++; return counting(input, init); }) as typeof fetch });
    expect(sent).toBe(1);
    expect(failures(results)).toEqual(['health answers: environment is deployed-production, not the preview']);
  });

  it('fail when a private read answers without a sign-in', async () => {
    const leaky = (path: string, response: Response) => path === '/v1/me' ? Response.json({ id: 'someone' }) : response;
    expect(failures(await runSmoke(ORIGIN, { fetch: deployment(leaky) })))
      .toEqual(['/v1/me is refused without a sign-in: status 200']);
  });

  it('fail when sign-in loses its protections', async () => {
    const weak = (path: string, response: Response) => {
      if (path !== '/auth/sign-in') return response;
      const to = new URL(response.headers.get('location') ?? '');
      to.searchParams.delete('code_challenge');
      return new Response(null, { status: 302, headers: { location: to.toString(), 'set-cookie': 'x=1; Path=/' } });
    };
    expect(failures(await runSmoke(ORIGIN, { fetch: deployment(weak) })))
      .toEqual(['sign-in starts at the identity provider: no code_challenge']);
  });

  it('fail when the page shell loses its framing policy', async () => {
    const bare = (path: string, response: Response) => path.startsWith('/v1') || path.startsWith('/auth') || path === '/health'
      ? response
      : new Response('<div id="root"></div>', { headers: { 'content-type': 'text/html', 'x-content-type-options': 'nosniff' } });
    expect(failures(await runSmoke(ORIGIN, { fetch: deployment(bare) }))).toEqual([
      'the page shell loads: no frame-ancestors policy',
      'an article address loads the page shell: no frame-ancestors policy',
    ]);
  });

  it('send nothing to an address that does not look like a preview', () => {
    expect(looksLikePreview('https://idk-preview.example.test')).toBe(true);
    expect(looksLikePreview('https://app-git-main-team.vercel.app')).toBe(true);
    expect(looksLikePreview('https://idk.example.org')).toBe(false);
    expect(looksLikePreview('https://previewer.example.org')).toBe(false);
  });
});
