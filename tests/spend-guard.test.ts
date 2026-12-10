import { describe, expect, it, vi } from 'vitest';
import {
  createModelGateway,
  ModelAccessError,
  ModelSpendLimitError,
} from '../src/model-gateway/gateway.js';
import {
  billingPeriodContaining,
  costOfUsage,
  DEFAULT_MODEL_PRICES,
  parseSpendLimitConfig,
  periodSpendUsd,
  type PriceTable,
} from '../src/model-gateway/spend-guard.js';
import type { ModelProvider, ModelRequest, UsageRecord } from '../src/model-gateway/types.js';
import type { UsageLedger } from '../src/model-gateway/usage-ledger.js';
import { InMemoryUsageLedger, SYNTHETIC_ARMED_MARKER } from '../src/testing/in-memory-usage-ledger.js';

const at = (iso: string): Date => new Date(iso);
const period = (start: string, end: string) => ({ start: at(start), end: at(end) });

describe('the billing period, computed in UTC', () => {
  it('runs from the 23rd to the 23rd', () => {
    expect(billingPeriodContaining(at('2026-12-01T09:00:00.000Z'), 23)).toEqual(
      period('2026-11-23T00:00:00.000Z', '2026-12-23T00:00:00.000Z'),
    );
  });

  it('starts a new period at 00:00 UTC on the reset day itself', () => {
    expect(billingPeriodContaining(at('2026-12-23T00:00:00.000Z'), 23)).toEqual(
      period('2026-12-23T00:00:00.000Z', '2027-01-23T00:00:00.000Z'),
    );
    expect(billingPeriodContaining(at('2026-12-22T23:59:59.999Z'), 23)).toEqual(
      period('2026-11-23T00:00:00.000Z', '2026-12-23T00:00:00.000Z'),
    );
  });

  it('uses UTC, not local time: the 23rd in Manila before 08:00 is still the old period', () => {
    // 2026-12-23 07:59 at UTC+8 is 2026-12-22 23:59 UTC.
    expect(billingPeriodContaining(at('2026-12-23T07:59:00+08:00'), 23).start).toEqual(
      at('2026-11-23T00:00:00.000Z'),
    );
  });

  it('crosses the year boundary', () => {
    expect(billingPeriodContaining(at('2026-12-30T12:00:00.000Z'), 23)).toEqual(
      period('2026-12-23T00:00:00.000Z', '2027-01-23T00:00:00.000Z'),
    );
    expect(billingPeriodContaining(at('2027-01-05T12:00:00.000Z'), 23)).toEqual(
      period('2026-12-23T00:00:00.000Z', '2027-01-23T00:00:00.000Z'),
    );
  });

  it('moves a reset day a month lacks to that month\'s last day', () => {
    expect(billingPeriodContaining(at('2027-02-15T00:00:00.000Z'), 31)).toEqual(
      period('2027-01-31T00:00:00.000Z', '2027-02-28T00:00:00.000Z'),
    );
    expect(billingPeriodContaining(at('2027-03-01T00:00:00.000Z'), 31)).toEqual(
      period('2027-02-28T00:00:00.000Z', '2027-03-31T00:00:00.000Z'),
    );
    expect(billingPeriodContaining(at('2027-04-30T00:00:00.000Z'), 31)).toEqual(
      period('2027-04-30T00:00:00.000Z', '2027-05-31T00:00:00.000Z'),
    );
  });

  it('honours a leap day', () => {
    expect(billingPeriodContaining(at('2028-02-29T00:00:00.000Z'), 30)).toEqual(
      period('2028-02-29T00:00:00.000Z', '2028-03-30T00:00:00.000Z'),
    );
    expect(billingPeriodContaining(at('2028-02-28T23:59:59.999Z'), 29)).toEqual(
      period('2028-01-29T00:00:00.000Z', '2028-02-29T00:00:00.000Z'),
    );
  });
});

describe('spend limit configuration', () => {
  const valid = {
    RI_MODEL_MONTHLY_LIMIT_USD: '120',
    RI_MODEL_BILLING_RESET_DAY: '23',
    RI_USAGE_LEDGER_ARMED: 'synthetic-armed-2026-12',
  };

  it('reads the founder\'s limit and reset day', () => {
    expect(parseSpendLimitConfig(valid)).toMatchObject({ limitUsd: 120, resetDay: 23 });
  });

  it('refuses to guess a missing or malformed limit', () => {
    for (const value of [undefined, '', '0', '-5', 'abc', '120 USD', '1.234', 'Infinity']) {
      expect(() =>
        parseSpendLimitConfig({ ...valid, RI_MODEL_MONTHLY_LIMIT_USD: value }),
      ).toThrow(/RI_MODEL_MONTHLY_LIMIT_USD/);
    }
  });

  it('refuses to guess a missing or impossible reset day', () => {
    for (const value of [undefined, '', '0', '32', '23.5', 'twenty-third']) {
      expect(() => parseSpendLimitConfig({ ...valid, RI_MODEL_BILLING_RESET_DAY: value })).toThrow(
        /RI_MODEL_BILLING_RESET_DAY/,
      );
    }
  });

  it('ships a dated price for the decided model, and lets configuration override it', () => {
    expect(parseSpendLimitConfig(valid).prices['claude-sonnet-5-5']).toEqual(
      DEFAULT_MODEL_PRICES['claude-sonnet-5-5'],
    );
    const override = {
      inputPerMTok: 3,
      outputPerMTok: 15,
      cacheReadPerMTok: 0.3,
      cacheWritePerMTok: 3.75,
      unknownCallUsd: 1,
    };
    const config = parseSpendLimitConfig({
      ...valid,
      RI_MODEL_PRICES: JSON.stringify({ 'claude-sonnet-5-5': override, 'other-model': override }),
    });
    expect(config.prices['claude-sonnet-5-5']).toEqual(override);
    expect(config.prices['other-model']).toEqual(override);
  });

  it('rejects a price override that is not complete, valid JSON', () => {
    expect(() => parseSpendLimitConfig({ ...valid, RI_MODEL_PRICES: '{not json' })).toThrow(
      /not valid JSON/,
    );
    expect(() =>
      parseSpendLimitConfig({ ...valid, RI_MODEL_PRICES: JSON.stringify({ m: { inputPerMTok: 1 } }) }),
    ).toThrow(/RI_MODEL_PRICES must map/);
    expect(() =>
      parseSpendLimitConfig({
        ...valid,
        RI_MODEL_PRICES: JSON.stringify({
          m: { inputPerMTok: -1, outputPerMTok: 1, cacheReadPerMTok: 1, cacheWritePerMTok: 1, unknownCallUsd: 1 },
        }),
      }),
    ).toThrow(/RI_MODEL_PRICES must map/);
  });
});

const prices: PriceTable = {
  'model-a': { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.1, cacheWritePerMTok: 2.5, unknownCallUsd: 0.5 },
};
const december = period('2026-11-23T00:00:00.000Z', '2026-12-23T00:00:00.000Z');

function usage(overrides: Partial<UsageRecord> = {}): UsageRecord {
  return {
    purpose: 'compiler.clarify',
    model: 'model-a',
    environment: 'deployed-preview',
    providerKind: 'live',
    outcome: 'completed',
    failure: null,
    inputTokens: 1_000,
    outputTokens: 1_000,
    cacheReadInputTokens: 0,
    cacheWriteInputTokens: 0,
    latencyMs: 900,
    stopReason: 'end',
    at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('costing usage records', () => {
  it('prices every token class from the table', () => {
    const cost = costOfUsage(
      { inputTokens: 1_000_000, outputTokens: 100_000, cacheReadInputTokens: 2_000_000, cacheWriteInputTokens: 400_000 },
      prices['model-a'] ?? (null as never),
    );
    // 2.00 + 1.00 + 0.20 + 1.00
    expect(cost).toBeCloseTo(4.2, 10);
  });

  it('counts live calls inside the period only', () => {
    const records = [
      usage(), // 0.002 + 0.01
      usage({ providerKind: 'mock', inputTokens: 9_000_000 }),
      usage({ at: '2026-11-22T23:59:59.999Z', inputTokens: 9_000_000 }),
      usage({ at: '2026-12-23T00:00:00.000Z', inputTokens: 9_000_000 }),
    ];
    expect(periodSpendUsd(records, december, prices)).toBeCloseTo(0.012, 10);
  });

  it('charges a call of unknown usage the model\'s floor, never zero', () => {
    const failed = usage({
      outcome: 'failed',
      inputTokens: null,
      outputTokens: null,
      cacheReadInputTokens: null,
      cacheWriteInputTokens: null,
      stopReason: null,
    });
    expect(periodSpendUsd([failed], december, prices)).toBeCloseTo(0.5, 10);
  });

  it('charges a call of unknown usage as much as the dearest known call when that is higher', () => {
    const dear = usage({ inputTokens: 500_000, outputTokens: 50_000 }); // 1.00 + 0.50
    const failed = usage({ outcome: 'failed', inputTokens: null, outputTokens: null, stopReason: null });
    expect(periodSpendUsd([dear, failed], december, prices)).toBeCloseTo(3, 10);
  });

  it('refuses to cost a live call for a model with no price', () => {
    expect(() => periodSpendUsd([usage({ model: 'unpriced-model' })], december, prices)).toThrow(
      /no configured price/,
    );
  });
});

const request: ModelRequest = {
  purpose: 'compiler.clarify',
  model: 'model-a',
  system: 'Help a staff member complete a request template.',
  input: [{ role: 'staff', text: 'I need a signup form for a synthetic newcomers lunch.' }],
  maxOutputTokens: 512,
};

const liveEnv = {
  RI_ENVIRONMENT: 'deployed-preview',
  RI_MODEL_CALLS: 'enabled',
  RI_MODEL_ALLOWLIST: 'model-a',
  RI_MODEL_MONTHLY_LIMIT_USD: '1',
  RI_USAGE_LEDGER_ARMED: 'synthetic-armed-2026-12',
  RI_MODEL_BILLING_RESET_DAY: '23',
  RI_MODEL_PRICES: JSON.stringify(prices),
};

const NOW = Date.parse('2026-12-01T09:00:00.000Z');

function countingProvider(): ModelProvider & { calls: number } {
  return {
    kind: 'live',
    calls: 0,
    complete() {
      this.calls += 1;
      // 50,000 output tokens at $10 per million: US$0.50 a call.
      return Promise.resolve({
        text: 'answer',
        stopReason: 'end' as const,
        usage: { inputTokens: 0, outputTokens: 50_000, cacheReadInputTokens: 0, cacheWriteInputTokens: 0 },
      });
    },
  };
}

function liveGateway(ledger: InMemoryUsageLedger, provider: ModelProvider, env: Record<string, string> = liveEnv) {
  return createModelGateway({
    env,
    liveProviderFactory: () => provider,
    recordUsage: ledger.record,
    usageLedger: ledger,
    now: () => NOW,
  });
}

describe('the gateway refuses before calling once the period\'s limit is reached', () => {
  it('calls while under the limit and refuses, without calling, once it is reached', async () => {
    const ledger = new InMemoryUsageLedger();
    const provider = countingProvider();
    const gateway = liveGateway(ledger, provider);

    await gateway.complete(request); // spent 0.50
    await gateway.complete(request); // spent 1.00, which reaches the limit
    await expect(gateway.complete(request)).rejects.toBeInstanceOf(ModelSpendLimitError);
    expect(provider.calls).toBe(2);
    expect(ledger.records).toHaveLength(2);
  });

  it('says how much was spent of what limit, and for which period', async () => {
    const ledger = new InMemoryUsageLedger([usage({ outputTokens: 100_000, inputTokens: 0 })]);
    const error: unknown = await liveGateway(ledger, countingProvider()).complete(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ModelSpendLimitError);
    expect(error).toMatchObject({
      spentUsd: 1,
      limitUsd: 1,
      periodStart: at('2026-11-23T00:00:00.000Z'),
      periodEnd: at('2026-12-23T00:00:00.000Z'),
    });
  });

  it('does not count last period\'s spend', async () => {
    const ledger = new InMemoryUsageLedger([
      usage({ at: '2026-11-22T12:00:00.000Z', outputTokens: 10_000_000 }),
    ]);
    const provider = countingProvider();
    await liveGateway(ledger, provider).complete(request);
    expect(provider.calls).toBe(1);
  });

  it('counts failed calls conservatively toward the limit', async () => {
    const failed = usage({
      outcome: 'failed',
      inputTokens: null,
      outputTokens: null,
      cacheReadInputTokens: null,
      cacheWriteInputTokens: null,
      stopReason: null,
    });
    const ledger = new InMemoryUsageLedger([failed, failed]); // 2 x 0.50
    const provider = countingProvider();
    await expect(liveGateway(ledger, provider).complete(request)).rejects.toBeInstanceOf(ModelSpendLimitError);
    expect(provider.calls).toBe(0);
  });

  it('refuses when the ledger cannot be read', async () => {
    const broken: UsageLedger = {
      recordsBetween: () => Promise.reject(new Error('store unavailable')),
      armedMarker: () => Promise.resolve(SYNTHETIC_ARMED_MARKER),
      record: () => undefined,
    };
    const provider = countingProvider();
    const gateway = createModelGateway({
      env: liveEnv,
      liveProviderFactory: () => provider,
      recordUsage: () => undefined,
      usageLedger: broken,
      now: () => NOW,
    });
    await expect(gateway.complete(request)).rejects.toThrow(/could not be read/);
    expect(provider.calls).toBe(0);
  });

  it('refuses when the ledger was never armed, or was wiped by a restart that lost its data', async () => {
    for (const marker of [null, 'an-older-marker']) {
      const provider = countingProvider();
      const gateway = createModelGateway({
        env: liveEnv,
        liveProviderFactory: () => provider,
        recordUsage: () => undefined,
        usageLedger: new InMemoryUsageLedger([], marker),
        now: () => NOW,
      });
      await expect(gateway.complete(request)).rejects.toThrow(/not armed, or was reset/);
      expect(provider.calls).toBe(0);
    }
  });

  it('will not start live without an arming marker configured', () => {
    expect(() =>
      createModelGateway({
        env: { ...liveEnv, RI_USAGE_LEDGER_ARMED: undefined },
        liveProviderFactory: () => countingProvider(),
        usageLedger: new InMemoryUsageLedger(),
        now: () => NOW,
      }),
    ).toThrow(/RI_USAGE_LEDGER_ARMED/);
  });

  it('can overshoot by the calls already in flight, as documented', async () => {
    const ledger = new InMemoryUsageLedger([usage({ inputTokens: 0, outputTokens: 90_000 })]); // 0.90
    const provider = countingProvider();
    const gateway = liveGateway(ledger, provider);

    // Both pass the check before either has finished and been recorded.
    await Promise.all([gateway.complete(request), gateway.complete(request)]);
    expect(provider.calls).toBe(2);
    expect(periodSpendUsd(ledger.records, december, prices)).toBeCloseTo(1.9, 10);
    await expect(gateway.complete(request)).rejects.toBeInstanceOf(ModelSpendLimitError);
  });
});

describe('a live gateway does not start without what the spend limit needs', () => {
  it('needs the limit and reset day, and checks before building the provider', () => {
    const factory = vi.fn(() => countingProvider());
    const withoutLimit = { ...liveEnv, RI_MODEL_MONTHLY_LIMIT_USD: undefined };
    expect(() =>
      createModelGateway({ env: withoutLimit, liveProviderFactory: factory, usageLedger: new InMemoryUsageLedger() }),
    ).toThrow(/RI_MODEL_MONTHLY_LIMIT_USD/);
    const withoutDay = { ...liveEnv, RI_MODEL_BILLING_RESET_DAY: undefined };
    expect(() =>
      createModelGateway({ env: withoutDay, liveProviderFactory: factory, usageLedger: new InMemoryUsageLedger() }),
    ).toThrow(/RI_MODEL_BILLING_RESET_DAY/);
    expect(factory).not.toHaveBeenCalled();
  });

  it('needs a price for every allowlisted model', () => {
    const factory = vi.fn(() => countingProvider());
    expect(() =>
      createModelGateway({
        env: { ...liveEnv, RI_MODEL_ALLOWLIST: 'model-a,model-b' },
        liveProviderFactory: factory,
        usageLedger: new InMemoryUsageLedger(),
      }),
    ).toThrow(/Unpriced: model-b/);
    expect(factory).not.toHaveBeenCalled();
  });

  it('needs a usage ledger', () => {
    const factory = vi.fn(() => countingProvider());
    expect(() => createModelGateway({ env: liveEnv, liveProviderFactory: factory })).toThrow(
      ModelAccessError,
    );
    expect(factory).not.toHaveBeenCalled();
  });

  it('asks nothing of a mock gateway', async () => {
    const gateway = createModelGateway({ env: { RI_ENVIRONMENT: 'deployed-preview', RI_MODEL_CALLS: 'mock' } });
    await expect(gateway.complete(request)).resolves.toMatchObject({ stopReason: 'end' });
  });
});

describe('the default estimate for a call whose usage is unknown', () => {
  it('is never below 100,000 input tokens at the dearest input rate plus 32,000 output tokens', () => {
    for (const [model, price] of Object.entries(DEFAULT_MODEL_PRICES)) {
      const dearestInput = Math.max(price.inputPerMTok, price.cacheWritePerMTok);
      const floor = (100_000 * dearestInput + 32_000 * price.outputPerMTok) / 1_000_000;
      expect(price.unknownCallUsd, model).toBeGreaterThanOrEqual(floor - 1e-9);
    }
  });
});

describe('a live gateway counts exactly what its ledger holds', () => {
  it('writes every attempt to the ledger the limit reads, with or without another observer', async () => {
    const ledger = new InMemoryUsageLedger();
    const observed: UsageRecord[] = [];
    const gateway = createModelGateway({
      env: liveEnv,
      liveProviderFactory: () => countingProvider(),
      usageLedger: ledger,
      recordUsage: (record) => {
        observed.push(record);
      },
      now: () => NOW,
    });
    await gateway.complete(request);
    expect(ledger.records).toHaveLength(1);
    expect(observed).toHaveLength(1);
  });

  it('writes once when the observer is the ledger’s own writer', async () => {
    const ledger = new InMemoryUsageLedger();
    const gateway = createModelGateway({
      env: liveEnv,
      liveProviderFactory: () => countingProvider(),
      usageLedger: ledger,
      recordUsage: ledger.record,
      now: () => NOW,
    });
    await gateway.complete(request);
    expect(ledger.records).toHaveLength(1);
  });

  it('returns a paid answer whose usage could not be stored, then makes no further live calls', async () => {
    const inner = new InMemoryUsageLedger();
    const errors: unknown[] = [];
    const flaky: UsageLedger = {
      recordsBetween: (from, to) => inner.recordsBetween(from, to),
      armedMarker: () => inner.armedMarker(),
      record: () => Promise.reject(new Error('synthetic store outage')),
    };
    const provider = countingProvider();
    const gateway = createModelGateway({
      env: liveEnv,
      liveProviderFactory: () => provider,
      usageLedger: flaky,
      onUsageRecordingError: (error) => errors.push(error),
      now: () => NOW,
    });
    await expect(gateway.complete(request)).resolves.toBeDefined();
    expect(errors).toHaveLength(1);
    await expect(gateway.complete(request)).rejects.toThrow(/could not be written to the ledger/);
    expect(provider.calls).toBe(1);
  });
});
