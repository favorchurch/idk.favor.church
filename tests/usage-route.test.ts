import { describe, expect, it } from 'vitest';
import type { UsageRecord } from '../src/model-gateway/types.js';
import { summarizeUsage } from '../src/model-gateway/usage-summary.js';
import type { AskRockCaller } from '../src/service/ask-rock/dependencies.js';
import { createService, createUsageRoute, parseUsageViewers } from '../src/service/index.js';
import { InMemoryUsageLedger } from '../src/testing/in-memory-usage-ledger.js';

// Synthetic people and calls.
const NOW = Date.parse('2026-12-02T08:00:00Z');
const PAGE = 'https://rock-page.example.test';
const VIEWER = '9101';
const OTHER = '9102';

const call = (at: string, overrides: Partial<UsageRecord> = {}): UsageRecord => ({
  purpose: 'ask-rock.scope',
  model: 'model-a',
  environment: 'deployed-preview',
  providerKind: 'live',
  outcome: 'completed',
  failure: null,
  inputTokens: 10,
  outputTokens: 5,
  cacheReadInputTokens: 0,
  cacheWriteInputTokens: 0,
  latencyMs: 100,
  stopReason: 'end',
  at,
  ...overrides,
});
const rateLimited = (at: string) =>
  call(at, { outcome: 'failed', failure: 'rate_limited', inputTokens: null, outputTokens: null, cacheReadInputTokens: null, cacheWriteInputTokens: null, stopReason: null });

describe('summarising usage', () => {
  it('counts calls, failures and rate-limit hits per day', () => {
    const summary = summarizeUsage(
      [call('2026-12-01T01:00:00.000Z'), rateLimited('2026-12-01T02:00:00.000Z'), rateLimited('2026-12-02T03:00:00.000Z'),
        call('2026-12-02T04:00:00.000Z', { outcome: 'failed', failure: 'overloaded' })],
      new Date('2026-11-30T00:00:00Z'),
      new Date(NOW),
    );
    expect(summary.days).toEqual([
      { day: '2026-12-01', calls: 2, failed: 1, rateLimited: 1, overloaded: 0 },
      { day: '2026-12-02', calls: 2, failed: 2, rateLimited: 1, overloaded: 1 },
    ]);
    expect(summary.totals).toEqual({ calls: 4, failed: 3, rateLimited: 2, overloaded: 1 });
  });
});

describe('the usage route', () => {
  async function setup(caller: AskRockCaller, failing = false) {
    const ledger = new InMemoryUsageLedger();
    await ledger.record(rateLimited('2026-12-02T03:00:00.000Z'));
    const handler = createService({
      environment: 'test',
      modelMode: 'mock',
      routes: [
        createUsageRoute({
          identify: () => Promise.resolve(caller),
          ledger: failing ? { recordsBetween: () => Promise.reject(new Error('down')) } : ledger,
          viewers: new Set([VIEWER]),
          allowedOrigin: PAGE,
          now: () => NOW,
        }),
      ],
    });
    return (path = '/v1/admin/model-usage') => handler(new Request(`https://ask.example.test${path}`));
  }
  const internal = (id: string): AskRockCaller => ({ kind: 'internal', viewer: { rockPersonId: id, displayName: 'Synthetic' } });

  it('shows rate-limit hits to a named viewer, counts only', async () => {
    const response = await (await setup(internal(VIEWER)))();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { totals: { rateLimited: number } };
    expect(body.totals.rateLimited).toBe(1);
    expect(JSON.stringify(body)).not.toContain('ask-rock.scope');
  });

  it('is not there for anyone else, and asks a stranger to sign in', async () => {
    expect((await (await setup(internal(OTHER)))()).status).toBe(404);
    expect((await (await setup({ kind: 'no_internal_access' }))()).status).toBe(404);
    expect((await (await setup({ kind: 'anonymous' }))()).status).toBe(401);
  });

  it('refuses a silly range, and says so when the ledger cannot be read', async () => {
    expect((await (await setup(internal(VIEWER)))('/v1/admin/model-usage?days=400')).status).toBe(400);
    expect((await (await setup(internal(VIEWER), true))()).status).toBe(503);
  });

  it('reads its viewers strictly from the environment', () => {
    expect([...parseUsageViewers(' 9101, 9102 ')]).toEqual(['9101', '9102']);
    expect(parseUsageViewers(undefined).size).toBe(0);
    expect(() => parseUsageViewers('9101,alex')).toThrow();
  });
});
