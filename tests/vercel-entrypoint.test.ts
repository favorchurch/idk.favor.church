import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The entrypoint starts the service when it is loaded, so each case loads a fresh copy. */
async function loadEntrypoint(): Promise<{ fetch: (request: Request) => Promise<Response> }> {
  vi.resetModules();
  const module = (await import('../api/index.js')) as { default: { fetch: (request: Request) => Promise<Response> } };
  return module.default;
}

const get = (path: string) => new Request(`https://service.example.test${path}`);

describe('the Vercel entrypoint', () => {
  // These cases pretend to be deployed. On a real CI runner the service would rightly refuse.
  beforeEach(() => {
    vi.stubEnv('CI', '');
    vi.stubEnv('GITHUB_ACTIONS', '');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('exports a web-standard fetch handler', async () => {
    vi.stubEnv('RI_ENVIRONMENT', 'deployed-preview');
    vi.stubEnv('RI_MODEL_CALLS', 'mock');
    const entrypoint = await loadEntrypoint();
    const response = await entrypoint.fetch(get('/health'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok', environment: 'deployed-preview', modelMode: 'mock' });
  });

  it('refuses to serve when it is not in a deployed environment, as in this test run', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const entrypoint = await loadEntrypoint();
    expect((await entrypoint.fetch(get('/health'))).status).toBe(503);
    expect(errors).toHaveBeenCalledOnce();
  });

  it('refuses to serve when the deployment says it is deployed on a CI runner', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubEnv('RI_ENVIRONMENT', 'deployed-preview');
    vi.stubEnv('RI_MODEL_CALLS', 'mock');
    vi.stubEnv('CI', 'true');
    const entrypoint = await loadEntrypoint();
    expect((await entrypoint.fetch(get('/health'))).status).toBe(503);
    expect(errors).toHaveBeenCalledOnce();
  });

  it('refuses to serve when only half of the state store is configured', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubEnv('RI_ENVIRONMENT', 'deployed-preview');
    vi.stubEnv('RI_MODEL_CALLS', 'mock');
    vi.stubEnv('UPSTASH_KV_REST_API_TOKEN', 'synthetic-token-should-not-be-logged');
    const entrypoint = await loadEntrypoint();
    expect((await entrypoint.fetch(get('/health'))).status).toBe(503);
    expect(JSON.stringify(errors.mock.calls)).not.toContain('synthetic-token-should-not-be-logged');
  });

  it('refuses to serve when REDIS_KEY_PREFIX is a placeholder, instead of writing outside its namespace', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubEnv('RI_ENVIRONMENT', 'deployed-preview');
    vi.stubEnv('RI_MODEL_CALLS', 'mock');
    vi.stubEnv('REDIS_URL', 'rediss://:synthetic-redis-pass@redis.example.test:6380');
    vi.stubEnv('REDIS_KEY_PREFIX', 'XXX');
    const entrypoint = await loadEntrypoint();
    expect((await entrypoint.fetch(get('/health'))).status).toBe(503);
    expect(JSON.stringify(errors.mock.calls)).toContain('REDIS_KEY_PREFIX');
    expect(JSON.stringify(errors.mock.calls)).not.toContain('synthetic-redis-pass');
  });
});
