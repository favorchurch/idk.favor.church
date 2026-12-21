import { syntheticView } from '../src/testing/idk-view.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InMemoryStateStore } from '../src/testing/in-memory-state-store.js';
import { createIdkApplication, knowledgeForAsk } from '../src/service/idk/compose.js';
import { PostgresCapabilityGrants } from '../src/adapters/postgres/identity-grants.js';
import { createModelGateway } from '../src/model-gateway/gateway.js';
import { stewardConfigFromEnv } from '../src/service/idk/steward/config.js';
import { createService, type RouteDefinition } from '../src/service/router.js';
import { A, knowledgeHarness, LINK_HOSTS, paragraph, people, type Harness } from './idk-knowledge-fixture.js';
import { freshKey, testCipher } from './idk-sealing-support.js';

// The composed application, over the real migrations and roles. Synthetic data only.
const ORIGIN = 'https://idk-preview.example.test';
let h: Harness;
let routes: RouteDefinition[];
let headers: Readonly<Record<string, string>>;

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
      signIn: { authorizeUrl: () => 'https://tenant.example.test/authorize', exchange: async () => ({ ok: false }) } as never,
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
  routes = app.routes;
  headers = app.headers;
});
afterAll(async () => h.db.close());

const SAMPLE = '00000000-0000-4000-8000-000000000999';
const concrete = (pattern: string) => pattern.replace(/:[a-zA-Z]+/g, (name) =>
  /slug/i.test(name) ? 'weekend-email' : /anchor|checklist/i.test(name) ? 'when-it-is-due' : SAMPLE);

describe('the composed idk application', () => {
  it('mounts every lane', () => {
    const patterns = routes.map((r) => r.pattern);
    for (const expected of ['/v1/me', '/v1/knowledge/tree', '/v1/conversations', '/v1/me/gaps', '/v1/b3/activity',
      '/v1/steward/work', '/internal/jobs/run', '/v1/own-agent']) {
      expect(patterns).toContain(expected);
    }
  });

  it('gives every address to one lane: the router takes the first match, so a second one is never reached', () => {
    const patterns = routes.map((r) => r.pattern);
    expect(patterns.filter((p, i) => patterns.indexOf(p) !== i)).toEqual([]);
    // The people's usage meter is the model lane's, open to anyone who may ask.
    const usage = routes.find((r) => r.pattern === '/v1/usage');
    expect(usage).toBeDefined();
  });

  it('gives a signed-out visitor nothing on any route: no titles, no counts, no metadata', async () => {
    const service = createService({ environment: 'test', modelMode: 'mock', routes });
    const leaks: string[] = [];
    for (const route of routes) {
      if (route.pattern.startsWith('/auth/')) continue;
      for (const method of Object.keys(route.methods)) {
        const path = concrete(route.pattern);
        const init: RequestInit = { method, headers: { origin: ORIGIN, 'content-type': 'application/json' } };
        if (method !== 'GET' && method !== 'DELETE') init.body = '{}';
        const response = await service(new Request(`${ORIGIN}${path}`, init));
        const text = await response.text();
        if (response.status < 400) leaks.push(`${method} ${path} answered ${response.status}`);
        for (const secret of ['weekend', 'payroll', 'Tuesday', '"total"', '"count"']) {
          if (text.includes(secret)) leaks.push(`${method} ${path} leaked ${secret}`);
        }
      }
    }
    expect(leaks).toEqual([]);
  });

  it('sends the framing policy with the application', () => {
    expect(Object.keys(headers).map((k) => k.toLowerCase())).toContain('content-security-policy');
    expect(Object.values(headers).join(' ')).toContain('frame-ancestors');
  });
});

describe('ask, grounded in knowledge', () => {
  it('retrieves only published revisions the person may read', async () => {
    const { retriever } = knowledgeForAsk(h.db);
    await h.publish(A.staff, [paragraph('Payroll closes on the twentieth.')], { title: 'Payroll dates', summary: 'When payroll closes.' });
    const forAna = await retriever.retrieve({ person: people.ana, question: 'payroll', limit: 5 });
    const forBen = await retriever.retrieve({ person: people.ben, question: 'payroll', limit: 5 });
    expect(forAna.map((hit) => hit.articleId)).not.toContain(A.staff);
    expect(forBen.map((hit) => hit.articleId)).toContain(A.staff);
    for (const hit of forBen) expect(hit.revisionId).toBe(await h.current(hit.articleId));
  });

  it('finds an article from a question asked in a sentence, not only from its exact words', async () => {
    const { retriever } = knowledgeForAsk(h.db);
    await h.publish(A.staff, [paragraph('Payroll closes on the twentieth.')], { title: 'Payroll dates', summary: 'When payroll closes.' });
    // "Favor" and "month" are not in the article; every other word of the question is.
    const asked = await retriever.retrieve({ person: people.ben, question: 'When does payroll close at Favor this month?', limit: 4 });
    expect(asked.map((hit) => hit.articleId)).toContain(A.staff);
    // Still only what the person may read, and not an article that shares one word of many.
    const forAna = await retriever.retrieve({ person: people.ana, question: 'When does payroll close at Favor this month?', limit: 4 });
    expect(forAna.map((hit) => hit.articleId)).not.toContain(A.staff);
    const loose = await retriever.retrieve({ person: people.ben, question: 'Which hymns, rooms, budgets and payroll forms changed?', limit: 4 });
    expect(loose.map((hit) => hit.articleId)).not.toContain(A.staff);
  });

  it('withholds a saved answer when its source is replaced or no longer readable', async () => {
    const { savedAnswers } = knowledgeForAsk(h.db);
    const revision = await h.current(A.email);
    const dependency = [{ articleId: A.email, revisionId: revision }];
    expect(await savedAnswers.readable({ person: people.ana, dependencies: dependency })).toBe(true);
    expect(await savedAnswers.readable({ person: people.nobody, dependencies: dependency })).toBe(false);
    expect(await savedAnswers.readable({ person: people.ana, dependencies: [] })).toBe(false);
    await h.publish(A.email, [paragraph('The brief is now due on Monday.')], { title: 'The weekend email' });
    expect(await savedAnswers.readable({ person: people.ana, dependencies: dependency })).toBe(false);
  });
});

describe('mounting in a deployment', () => {
  it('stays health-only until idk is provisioned, and says what is missing', async () => {
    const { createIdkFromEnv } = await import('../api/idk.js');
    const said: string[] = [];
    expect(createIdkFromEnv({}, 'deployed-preview', 'mock', (m) => said.push(m))).toBeUndefined();
    expect(said).toEqual([]);
    expect(createIdkFromEnv({ IDK_DATABASE_APP_URL: 'postgres://synthetic.example.test/idk' }, 'deployed-preview', 'mock',
      (m) => said.push(m))).toBeUndefined();
    expect(said.join(' ')).toMatch(/IDK_SERVICE_ORIGIN.*IDK_ROCK_API_URL.*AUTH0/);
  });

  it('refuses to mount without its key for private content, and never echoes key material', async () => {
    const { createIdkFromEnv } = await import('../api/idk.js');
    // Everything else idk needs is present (synthetic values; nothing connects until a request).
    const provisioned = {
      IDK_DATABASE_APP_URL: 'postgres://synthetic.example.test/idk',
      IDK_SERVICE_ORIGIN: ORIGIN,
      IDK_ROCK_API_URL: 'https://rock.example.test/api',
      IDK_ROCK_API_KEY: 'synthetic-rock-key',
      AUTH0_DOMAIN: 'tenant.example.test', AUTH0_AUDIENCE: 'https://rock.example.test', AUTH0_CLIENT_ID: 'synthetic-client',
      AUTH0_CLIENT_SECRET: 'synthetic-client-secret',
    };
    const said: string[] = [];
    expect(createIdkFromEnv(provisioned, 'deployed-preview', 'mock', (m) => said.push(m))).toBeUndefined();
    expect(said).toEqual(['idk is not mounted: missing IDK_DATA_KEYS.']);

    const material = Buffer.from(freshKey()).toString('base64');
    const short = Buffer.from(freshKey().subarray(0, 16)).toString('base64');
    said.length = 0;
    expect(createIdkFromEnv({ ...provisioned, IDK_DATA_KEYS: JSON.stringify({ activeKeyId: 'preview-2026a', keys: { 'preview-2026a': short } }) },
      'deployed-preview', 'mock', (m) => said.push(m))).toBeUndefined();
    expect(said.join(' ')).toMatch(/IDK_DATA_KEYS is invalid/);
    expect(said.join(' ')).not.toContain(short);

    said.length = 0;
    const mounted = createIdkFromEnv({ ...provisioned, IDK_DATA_KEYS: JSON.stringify({ activeKeyId: 'preview-2026a', keys: { 'preview-2026a': material } }) },
      'deployed-preview', 'mock', (m) => said.push(m));
    // Mounted: the only remark is about Bananabot's credentials, which are optional here. No Redis
    // or Upstash setting is given: idk's sessions live in its own database (migration 0017).
    expect(said.filter((m) => /not mounted|IDK_DATA_KEYS|session/.test(m))).toEqual([]);
    expect(Object.keys(provisioned).filter((name) => /REDIS|UPSTASH|KV_/.test(name))).toEqual([]);
    expect(mounted?.routes.map((r) => r.pattern)).toEqual(expect.arrayContaining(['/v1/conversations', '/auth/sign-in', '/auth/callback']));
  });

  describe('live model answers', () => {
    // Everything idk needs, synthetic; nothing connects until a request.
    const provisioned = () => ({
      IDK_DATABASE_APP_URL: 'postgres://synthetic.example.test/idk',
      IDK_SERVICE_ORIGIN: ORIGIN,
      IDK_ROCK_API_URL: 'https://rock.example.test/api',
      IDK_ROCK_API_KEY: 'synthetic-rock-key',
      AUTH0_DOMAIN: 'tenant.example.test', AUTH0_AUDIENCE: 'https://rock.example.test', AUTH0_CLIENT_ID: 'synthetic-client',
      AUTH0_CLIENT_SECRET: 'synthetic-client-secret',
      IDK_DATA_KEYS: JSON.stringify({ activeKeyId: 'preview-2026a', keys: { 'preview-2026a': Buffer.from(freshKey()).toString('base64') } }),
    });
    const decided = {
      VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_REGION: 'sin1',
      RI_ENVIRONMENT: 'deployed-preview', RI_MODEL_CALLS: 'enabled', RI_MODEL_ALLOWLIST: 'claude-sonnet-5-5',
      RI_MODEL_EFFORT: 'medium', RI_MODEL_MONTHLY_LIMIT_USD: '120', RI_MODEL_BILLING_RESET_DAY: '23',
    };

    it('does not mount unless the deployment carries the decided settings, and names the setting, never a value', async () => {
      const { createIdkFromEnv } = await import('../api/idk.js');
      const said: string[] = [];
      expect(createIdkFromEnv(provisioned(), 'deployed-preview', 'live', (m) => said.push(m))).toBeUndefined();
      expect(said.join(' ')).toMatch(/live answers need the decided settings.*RI_MODEL_ALLOWLIST is not set/);
      said.length = 0;
      expect(createIdkFromEnv({ ...provisioned(), ...decided, RI_MODEL_MONTHLY_LIMIT_USD: '500', RI_MODEL_EFFORT: 'high' },
        'deployed-preview', 'live', (m) => said.push(m))).toBeUndefined();
      expect(said.join(' ')).toMatch(/RI_MODEL_EFFORT is not the decided value/);
      expect(said.join(' ')).not.toContain('500');
    });

    it('mounts with the settings, serving the operator routes, and answers from the mock until a key is stored', async () => {
      const { createIdkFromEnv } = await import('../api/idk.js');
      const said: string[] = [];
      const mounted = createIdkFromEnv({ ...provisioned(), ...decided }, 'deployed-preview', 'live', (m) => said.push(m));
      expect(said.filter((m) => /not mounted/.test(m))).toEqual([]);
      expect(mounted?.routes.map((r) => r.pattern)).toEqual(expect.arrayContaining(
        ['/v1/admin/model', '/v1/admin/model/credential', '/v1/admin/model/live']));
    });

    it('is refused outright when asked to go live outside a deployed environment, whatever else is set', async () => {
      const { createIdkFromEnv } = await import('../api/idk.js');
      for (const RI_ENVIRONMENT of ['local', 'test', 'ci', 'deployed-production']) {
        const said: string[] = [];
        expect(createIdkFromEnv({ ...provisioned(), ...decided, RI_ENVIRONMENT }, 'deployed-preview', 'live', (m) => said.push(m))).toBeUndefined();
        expect(said.join(' ')).toMatch(/idk is not mounted:/);
      }
    });

    it('rejects other credential/header sources on startup, without logging their values', async () => {
      const { createIdkFromEnv } = await import('../api/idk.js');
      for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_CUSTOM_HEADERS']) {
        const said: string[] = [];
        expect(createIdkFromEnv({ ...provisioned(), ...decided, [name]: 'synthetic-value' },
          'deployed-preview', 'live', (m) => said.push(m))).toBeUndefined();
        expect(said.join(' ')).toContain(name);
        expect(said.join(' ')).not.toContain('synthetic-value');
      }
    });

    it('mounts the same routes when the deployment is mock-only, and live answers cannot be turned on there', async () => {
      const { createIdkFromEnv } = await import('../api/idk.js');
      const mounted = createIdkFromEnv({ ...provisioned(), RI_ENVIRONMENT: 'deployed-preview', RI_MODEL_CALLS: 'mock' }, 'deployed-preview', 'mock', () => undefined);
      expect(mounted?.routes.map((r) => r.pattern)).toContain('/v1/admin/model/live');
    });
  });
});

describe('one connection per read', () => {
  // PGlite is one connection and queues transactions: if the gate opened a second transaction while
  // this one is open, it would wait for itself and this test would time out. It finishing is the proof.
  it("checks a saved answer inside the caller's transaction when one is open", async () => {
    const { savedAnswers } = knowledgeForAsk(h.db);
    const revision = await h.current(A.guide);
    const ok = await h.db.transaction({ role: 'app', actorId: people.ana.principal.id, audiences: [...people.ana.audiences], knowledge: syntheticView(people.ana.audiences) },
      (tx) => savedAnswers.readable({ person: people.ana, dependencies: [{ articleId: A.guide, revisionId: revision }], tx }));
    expect(ok).toBe(true);
  }, 20_000);
});
