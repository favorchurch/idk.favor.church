import { describe, expect, it } from 'vitest';
import type { StateStore } from '../src/ports/state-store.js';
import { startDeployedService } from '../src/service/index.js';
import { STORE_CHECK_KEY } from '../src/service/store-check-route.js';
import { InMemoryStateStore } from '../src/testing/in-memory-state-store.js';

// TEMPORARY with the route it tests (founder, 2026-12-03). Remove both before merge.

const PATH = '/v1/diagnostics/state-store';
const get = (path: string) => new Request(`https://service.example.test${path}`);
const BASE = { RI_ENVIRONMENT: 'deployed-preview', RI_MODEL_CALLS: 'mock', VERCEL_ENV: 'preview' };

class FailingStore extends InMemoryStateStore {
  override get(): Promise<string | null> {
    return Promise.reject(new Error('connect refused by rediss://:synthetic-pass@redis.example.test:6380'));
  }
}

class SpyStore extends InMemoryStateStore {
  readonly reads: string[] = [];
  writes = 0;
  override get(key: string): Promise<string | null> {
    this.reads.push(key);
    return super.get(key);
  }
  override set(...args: Parameters<StateStore['set']>): Promise<void> {
    this.writes += 1;
    return super.set(...args);
  }
}

describe('the temporary state-store check', () => {
  it('answers ok after reading one key and writing nothing', async () => {
    const store = new SpyStore();
    const service = startDeployedService(BASE, { createStore: () => store });
    const response = await service(get(PATH));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ store: 'ok' });
    expect(store.reads).toEqual([STORE_CHECK_KEY]);
    expect(store.writes).toBe(0);
  });

  it('answers only "failed" and logs the reason with any URL removed', async () => {
    const logged: string[] = [];
    const service = startDeployedService(BASE, { createStore: () => new FailingStore(), log: (m) => logged.push(m) });
    const response = await service(get(PATH));
    expect(response.status).toBe(503);
    expect(await response.text()).toBe(JSON.stringify({ store: 'failed' }));
    expect(logged.join('\n')).toContain('connect refused');
    expect(logged.join('\n')).not.toContain('synthetic-pass');
  });

  it('is not served outside Vercel branch previews or without a store', async () => {
    const store = () => new InMemoryStateStore();
    const cases = [
      startDeployedService({ ...BASE, VERCEL_ENV: 'production' }, { createStore: store }),
      startDeployedService({ RI_ENVIRONMENT: 'deployed-preview', RI_MODEL_CALLS: 'mock' }, { createStore: store }),
      startDeployedService(BASE, {}),
    ];
    for (const service of cases) {
      expect((await service(get(PATH))).status).toBe(404);
    }
  });
});
