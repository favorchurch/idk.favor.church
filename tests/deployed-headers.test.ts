import { describe, expect, it } from 'vitest';
import { messagePage } from '../src/service/idk/oauth/pages.js';
import { startDeployedService } from '../src/service/index.js';
import type { RouteDefinition } from '../src/service/router.js';

const GENERAL = {
  'content-security-policy': 'frame-ancestors https://synthetic-rock.example.test',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
};

const routes: RouteDefinition[] = [
  { pattern: '/v1/plain', methods: { GET: () => Promise.resolve(new Response('{}', { headers: { 'content-type': 'application/json' } })) } },
  {
    pattern: '/v1/download',
    methods: {
      GET: () => Promise.resolve(new Response('synthetic', {
        headers: { 'content-type': 'text/html', 'content-security-policy': "default-src 'none'; sandbox" },
      })),
    },
  },
  { pattern: '/v1/consent', methods: { GET: () => Promise.resolve(messagePage(200, 'Synthetic', 'A synthetic page.')) } },
];

const handler = startDeployedService(
  { RI_ENVIRONMENT: 'deployed-preview', RI_MODEL_CALLS: 'mock' },
  { createApplication: () => ({ routes, headers: GENERAL }) },
);
const get = (path: string) => handler(new Request(`https://idk.example.test${path}`));

describe('the deployed wrapper’s security headers', () => {
  it('adds the general headers to a response that set none', async () => {
    const response = await get('/v1/plain');
    for (const [name, value] of Object.entries(GENERAL)) expect(response.headers.get(name)).toBe(value);
  });

  it('keeps a route’s own policy whole and adds who may frame it', async () => {
    const response = await get('/v1/download');
    expect(response.headers.get('content-security-policy'))
      .toBe("default-src 'none'; sandbox; frame-ancestors https://synthetic-rock.example.test");
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('lets no one frame the consent pages, and keeps a referrer policy that sends a real Origin on its form', async () => {
    const response = await get('/v1/consent');
    expect(response.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
    expect(response.headers.get('x-frame-options')).toBe('DENY');
    expect(response.headers.get('referrer-policy')).toBe('same-origin');
  });
});
