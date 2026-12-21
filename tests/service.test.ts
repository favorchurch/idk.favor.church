import { describe, expect, it } from 'vitest';
import { createUpstashStateStoreFromEnv } from '../src/adapters/upstash/index.js';
import { EnvironmentError } from '../src/config/environment.js';
import { ModelAccessError } from '../src/model-gateway/gateway.js';
import { createService, startDeployedService, startOrRefuse } from '../src/service/index.js';
import { FakeUpstashTransport } from '../src/testing/fake-upstash-transport.js';
import { InMemoryStateStore } from '../src/testing/in-memory-state-store.js';

const call = (handler: (request: Request) => Promise<Response>, path: string, method = 'GET') =>
  handler(new Request(`https://service.example.test${path}`, { method }));

describe('the health path', () => {
  it('reports status, environment and model mode, and nothing else', async () => {
    const response = await call(createService({ environment: 'test', modelMode: 'mock' }), '/health');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ status: 'ok', environment: 'test', modelMode: 'mock' });
  });

  it('reports a live model when the deployment may use one', async () => {
    const response = await call(createService({ environment: 'deployed-preview', modelMode: 'live' }), '/health');
    expect(await response.json()).toEqual({ status: 'ok', environment: 'deployed-preview', modelMode: 'live' });
  });

  it('carries no secret, address or variable of a started deployment', async () => {
    const secrets = {
      UPSTASH_KV_REST_API_URL: 'https://synthetic-db-host.example.test',
      UPSTASH_KV_REST_API_TOKEN: 'synthetic-upstash-token',
      ANTHROPIC_API_KEY: 'synthetic-model-key',
      ROCK_API_KEY: 'synthetic-rock-key',
      BASECAMP_CLIENT_SECRET: 'synthetic-basecamp-secret',
    };
    const fake = new FakeUpstashTransport({ token: secrets.UPSTASH_KV_REST_API_TOKEN });
    const handler = startDeployedService(
      { RI_ENVIRONMENT: 'deployed-preview', RI_MODEL_CALLS: 'mock', ...secrets },
      {
        createStore: () =>
          createUpstashStateStoreFromEnv(secrets, { transport: fake.transport }),
      },
    );
    const text = await (await call(handler, '/health')).text();
    expect(JSON.parse(text)).toEqual({ status: 'ok', environment: 'deployed-preview', modelMode: 'mock' });
    for (const value of Object.values(secrets)) {
      expect(text).not.toContain(value);
    }
    expect(fake.requests).toHaveLength(0);
  });

  it('does not touch the state store, so a database outage cannot fail it', async () => {
    const store = new InMemoryStateStore();
    const handler = createService({ environment: 'test', modelMode: 'mock', store });
    await call(handler, '/health');
    expect(store.size).toBe(0);
  });
});

describe('every other path and method', () => {
  const handler = createService({ environment: 'test', modelMode: 'mock' });

  it.each(['/', '/nope', '/health/', '/health/extra', '/HEALTH', '/api/health', '/mcp', '/oauth/callback'])(
    'answers 404 JSON for %s',
    async (path) => {
      const response = await call(handler, path);
      expect(response.status).toBe(404);
      expect(response.headers.get('content-type')).toContain('application/json');
      expect(await response.json()).toEqual({ error: 'not_found' });
    },
  );

  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'])('answers 405 to %s on the health path, naming GET', async (method) => {
    const response = await call(handler, '/health', method);
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET');
    if (method !== 'HEAD') {
      expect(await response.json()).toEqual({ error: 'method_not_allowed' });
    }
  });

  it('answers 404, not 405, for an unknown path whatever the method', async () => {
    expect((await call(handler, '/nope', 'POST')).status).toBe(404);
  });

  it('ignores a query string when matching the path', async () => {
    expect((await call(handler, '/health?x=1')).status).toBe(200);
  });
});

describe('starting a deployed service', () => {
  const declared = { RI_ENVIRONMENT: 'deployed-preview', RI_MODEL_CALLS: 'mock' };

  it('serves when the deployment says what it is and what it may do', async () => {
    const handler = startDeployedService(declared);
    expect((await call(handler, '/health')).status).toBe(200);
  });

  it('refuses a deployment that never said what it is', () => {
    expect(() => startDeployedService({})).toThrow(EnvironmentError);
    expect(() => startDeployedService({ RI_MODEL_CALLS: 'mock' })).toThrow(EnvironmentError);
  });

  it.each(['local', 'test', 'ci'])('refuses a deployment that declares itself %s', (environment) => {
    expect(() => startDeployedService({ RI_ENVIRONMENT: environment, RI_MODEL_CALLS: 'mock' })).toThrow(
      EnvironmentError,
    );
  });

  it('refuses a deployed process that is also on a CI runner', () => {
    expect(() => startDeployedService({ ...declared, CI: 'true' })).toThrow(EnvironmentError);
    expect(() => startDeployedService({ ...declared, GITHUB_ACTIONS: 'true' })).toThrow(EnvironmentError);
  });

  it('refuses a deployment that did not say whether it may call a model', () => {
    expect(() => startDeployedService({ RI_ENVIRONMENT: 'deployed-preview' })).toThrow(ModelAccessError);
  });

  it('refuses live model calls in production without an allowlist, as it does everywhere', () => {
    expect(() =>
      startDeployedService({ RI_ENVIRONMENT: 'deployed-production', RI_MODEL_CALLS: 'enabled' }),
    ).toThrow(ModelAccessError);
  });

  it('reports a live model in production only when it says enabled and names an allowlist', async () => {
    const live = startDeployedService({
      RI_ENVIRONMENT: 'deployed-production',
      RI_MODEL_CALLS: 'enabled',
      RI_MODEL_ALLOWLIST: 'synthetic-model',
    });
    expect(await (await call(live, '/health')).json()).toMatchObject({ environment: 'deployed-production', modelMode: 'live' });
    const mock = startDeployedService({ RI_ENVIRONMENT: 'deployed-production', RI_MODEL_CALLS: 'mock' });
    expect(await (await call(mock, '/health')).json()).toMatchObject({ modelMode: 'mock' });
  });

  it('refuses live model calls without an allowlist', () => {
    expect(() => startDeployedService({ ...declared, RI_MODEL_CALLS: 'enabled' })).toThrow(ModelAccessError);
  });

  it('reports a live model only when the gateway rules allow one', async () => {
    const handler = startDeployedService({
      RI_ENVIRONMENT: 'deployed-preview',
      RI_MODEL_CALLS: 'enabled',
      RI_MODEL_ALLOWLIST: 'synthetic-model',
    });
    expect(await (await call(handler, '/health')).json()).toMatchObject({ modelMode: 'live' });
  });

  it('does not build the store for a deployment it refuses', () => {
    let built = false;
    expect(() =>
      startDeployedService({}, { createStore: () => ((built = true), undefined) }),
    ).toThrow(EnvironmentError);
    expect(built).toBe(false);
  });

  it('hands the store builder the resolved environment', () => {
    let seen: string | undefined;
    startDeployedService(declared, { createStore: (environment) => ((seen = environment), undefined) });
    expect(seen).toBe('deployed-preview');
  });
});

describe('refusing to serve', () => {
  it('answers every request 503 with no detail, and logs the reason', async () => {
    const logged: string[] = [];
    const handler = startOrRefuse({ CI: 'true', RI_ENVIRONMENT: 'deployed-preview' }, {}, (message) => logged.push(message));

    for (const [path, method] of [['/health', 'GET'], ['/anything', 'POST']] as const) {
      const response = await call(handler, path, method);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: 'service_unavailable' });
    }
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain('Refusing to serve');
    expect(logged[0]).toContain('CI runner');
  });

  it('refuses a deployment that forgot to say what it is, never serving it as local', async () => {
    const logged: string[] = [];
    const handler = startOrRefuse({}, {}, (message) => logged.push(message));
    expect((await call(handler, '/health')).status).toBe(503);
    expect(logged[0]).toContain('"local"');
  });

  it('refuses when the state store is half configured, without logging the token', async () => {
    const logged: string[] = [];
    const env = {
      RI_ENVIRONMENT: 'deployed-preview',
      RI_MODEL_CALLS: 'mock',
      UPSTASH_KV_REST_API_TOKEN: 'synthetic-token-should-not-be-logged',
    };
    const fake = new FakeUpstashTransport({ token: 'x' });
    const handler = startOrRefuse(
      env,
      { createStore: () => createUpstashStateStoreFromEnv(env, { transport: fake.transport }) },
      (message) => logged.push(message),
    );
    expect((await call(handler, '/health')).status).toBe(503);
    expect(logged[0]).toContain('UPSTASH_KV_REST_API_URL is not set');
    expect(logged[0]).not.toContain(env.UPSTASH_KV_REST_API_TOKEN);
  });

  it('serves normally when starting succeeds', async () => {
    const logged: string[] = [];
    const handler = startOrRefuse({ RI_ENVIRONMENT: 'deployed-preview', RI_MODEL_CALLS: 'mock' }, {}, (m) => logged.push(m));
    expect((await call(handler, '/health')).status).toBe(200);
    expect(logged).toEqual([]);
  });
});

describe('an address with a NUL in it', () => {
  // Postgres cannot hold a NUL in text, so a route that queried with one would fail as an outage.
  const echo = createService({
    environment: 'test',
    modelMode: 'mock',
    routes: [{ pattern: '/v1/things/:id', methods: { GET: (_request, params) => Promise.resolve(new Response(params.id ?? '')) } }],
  });

  it('names nothing when it is in the path', async () => {
    expect((await call(echo, '/v1/things/%00')).status).toBe(404);
    expect(await (await call(echo, '/v1/things/ok')).text()).toBe('ok');
  });

  it('is a bad request when it is in the query, before any route runs', async () => {
    const response = await call(echo, '/v1/things/ok?q=a%00b');
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'bad_request' });
  });
});
