import { describe, expect, it, vi } from 'vitest';
import { EnvironmentError } from '../src/config/environment.js';
import {
  createModelGateway,
  decideModelAccess,
  ModelAccessError,
  ModelProviderError,
} from '../src/model-gateway/gateway.js';
import { MockModelProvider } from '../src/model-gateway/mock-provider.js';
import type { ModelProvider, ModelRequest, UsageRecord } from '../src/model-gateway/types.js';
import { InMemoryUsageLedger } from '../src/testing/in-memory-usage-ledger.js';

const request: ModelRequest = {
  purpose: 'compiler.clarify',
  model: 'approved-model',
  system: 'Help a staff member complete a request template.',
  input: [{ role: 'staff', text: 'I need a signup form for a newcomers lunch.' }],
  maxOutputTokens: 512,
};

function fakeLiveProvider(): ModelProvider & { calls: number } {
  return {
    kind: 'live',
    calls: 0,
    complete() {
      this.calls += 1;
      return Promise.resolve({
        text: 'live answer',
        stopReason: 'end' as const,
        usage: { inputTokens: 10, outputTokens: 5 },
      });
    },
  };
}

// Everything a deployed preview would set, including a credential-shaped variable.
const fullyEnabled = {
  RI_MODEL_CALLS: 'enabled',
  RI_MODEL_ALLOWLIST: 'approved-model',
  RI_MODEL_MONTHLY_LIMIT_USD: '120',
  RI_USAGE_LEDGER_ARMED: 'synthetic-armed-2026-12',
  RI_MODEL_BILLING_RESET_DAY: '23',
  RI_MODEL_PRICES: JSON.stringify({
    'approved-model': {
      inputPerMTok: 1,
      outputPerMTok: 5,
      cacheReadPerMTok: 0.1,
      cacheWritePerMTok: 1.25,
      unknownCallUsd: 0.5,
    },
  }),
  ANTHROPIC_API_KEY: 'placeholder-not-a-real-key',
};

describe('the credit boundary: local, test and CI never reach a live model', () => {
  for (const environment of ['local', 'test', 'ci']) {
    it(`uses the mock in ${environment} even when every live setting is present`, async () => {
      const live = fakeLiveProvider();
      const factory = vi.fn(() => live);
      const gateway = createModelGateway({
        env: { ...fullyEnabled, RI_ENVIRONMENT: environment },
        liveProviderFactory: factory,
      });

      expect(gateway.access.mode).toBe('mock');
      await gateway.complete(request);
      expect(factory).not.toHaveBeenCalled();
      expect(live.calls).toBe(0);
    });
  }

  it('refuses a CI runner that claims to be a deployed preview, and builds nothing', () => {
    const factory = vi.fn(() => fakeLiveProvider());
    const env = { ...fullyEnabled, CI: 'true', RI_ENVIRONMENT: 'deployed-preview' };

    expect(() => decideModelAccess(env)).toThrow(EnvironmentError);
    expect(() => createModelGateway({ env, liveProviderFactory: factory })).toThrow(EnvironmentError);
    expect(factory).not.toHaveBeenCalled();
  });

  it('uses the mock when nothing is configured at all', () => {
    expect(decideModelAccess({})).toMatchObject({ mode: 'mock', environment: 'local' });
  });

  it('rejects a live provider passed off as the mock', () => {
    expect(() =>
      createModelGateway({ env: { RI_ENVIRONMENT: 'test' }, mockProvider: fakeLiveProvider() }),
    ).toThrow(ModelAccessError);
  });
});

describe('a deployed environment must be explicit', () => {
  it('refuses to guess when RI_MODEL_CALLS is missing', () => {
    expect(() => decideModelAccess({ RI_ENVIRONMENT: 'deployed-preview' })).toThrow(ModelAccessError);
  });

  it('refuses a value that is neither enabled nor mock', () => {
    expect(() =>
      decideModelAccess({ RI_ENVIRONMENT: 'deployed-preview', RI_MODEL_CALLS: 'true' }),
    ).toThrow(ModelAccessError);
  });

  it('honours an explicit mock', () => {
    expect(
      decideModelAccess({ RI_ENVIRONMENT: 'deployed-preview', RI_MODEL_CALLS: 'mock' }),
    ).toMatchObject({ mode: 'mock', environment: 'deployed-preview' });
  });

  it('needs an allowlist before live calls are enabled', () => {
    expect(() =>
      decideModelAccess({ RI_ENVIRONMENT: 'deployed-preview', RI_MODEL_CALLS: 'enabled' }),
    ).toThrow(/RI_MODEL_ALLOWLIST/);
    expect(() =>
      decideModelAccess({
        RI_ENVIRONMENT: 'deployed-preview',
        RI_MODEL_CALLS: 'enabled',
        RI_MODEL_ALLOWLIST: ' , ',
      }),
    ).toThrow(/RI_MODEL_ALLOWLIST/);
  });

  it('authorizes live calls in production only when it says so and names the allowlist', () => {
    expect(decideModelAccess({ ...fullyEnabled, RI_ENVIRONMENT: 'deployed-production' }).mode).toBe('live');
    expect(decideModelAccess({ ...fullyEnabled, RI_ENVIRONMENT: 'deployed-production', RI_MODEL_CALLS: 'mock' }).mode).toBe('mock');
    expect(() => decideModelAccess({ ...fullyEnabled, RI_ENVIRONMENT: 'deployed-production', RI_MODEL_ALLOWLIST: '' }))
      .toThrow(/RI_MODEL_ALLOWLIST/);
  });

  it('fails closed when live is enabled but no live provider exists', () => {
    expect(() =>
      createModelGateway({ env: { ...fullyEnabled, RI_ENVIRONMENT: 'deployed-preview' } }),
    ).toThrow(/no live provider is configured/);
  });
});

describe('a live gateway in a deployed preview', () => {
  const env = { ...fullyEnabled, RI_ENVIRONMENT: 'deployed-preview' };

  it('calls the injected provider for an approved model', async () => {
    const live = fakeLiveProvider();
    const gateway = createModelGateway({
      env,
      liveProviderFactory: () => live,
      recordUsage: () => undefined,
      usageLedger: new InMemoryUsageLedger(),
    });

    expect(gateway.access).toMatchObject({ mode: 'live', allowedModels: ['approved-model'] });
    await expect(gateway.complete(request)).resolves.toMatchObject({ text: 'live answer' });
    expect(live.calls).toBe(1);
  });

  it('refuses a model that is not on the allowlist, before calling anything', async () => {
    const live = fakeLiveProvider();
    const gateway = createModelGateway({
      env,
      liveProviderFactory: () => live,
      recordUsage: () => undefined,
      usageLedger: new InMemoryUsageLedger(),
    });

    await expect(gateway.complete({ ...request, model: 'some-other-model' })).rejects.toThrow(
      ModelAccessError,
    );
    expect(live.calls).toBe(0);
  });

  it('rejects a factory that returns a mock', () => {
    expect(() =>
      createModelGateway({
        env,
        liveProviderFactory: () => new MockModelProvider(),
        recordUsage: () => undefined,
      usageLedger: new InMemoryUsageLedger(),
      }),
    ).toThrow(/not live/);
  });

  it('refuses to start live when the ledger cannot be written, so the spend limit could never be reached', () => {
    const live = fakeLiveProvider();
    const readOnly = new InMemoryUsageLedger();
    // A separate sink does not count: only what lands in the ledger is read back by the limit.
    expect(() =>
      createModelGateway({
        env,
        liveProviderFactory: () => live,
        recordUsage: () => undefined,
        usageLedger: { recordsBetween: (from, to) => readOnly.recordsBetween(from, to), armedMarker: () => readOnly.armedMarker() },
      }),
    ).toThrow(/nothing records their usage in the ledger/);
    expect(live.calls).toBe(0);
  });

  it('hands the factory the frozen live decision it made', () => {
    const factory = vi.fn(() => fakeLiveProvider());
    const gateway = createModelGateway({
      env,
      liveProviderFactory: factory,
      recordUsage: () => undefined,
      usageLedger: new InMemoryUsageLedger(),
    });

    expect(factory).toHaveBeenCalledWith(env, gateway.access);
    expect(Object.isFrozen(gateway.access)).toBe(true);
    expect(gateway.access.mode === 'live' && Object.isFrozen(gateway.access.allowedModels)).toBe(true);
  });
});

describe('usage records', () => {
  it('keep the known usage of a whole answer whose hand-over failed, and pass the failure on', async () => {
    const records: UsageRecord[] = [];
    const whole: ModelProvider = {
      kind: 'mock',
      complete: () => Promise.resolve({ text: 'whole answer', stopReason: 'end' as const, usage: { inputTokens: 10, outputTokens: 5 } }),
    };
    const gateway = createModelGateway({ env: { RI_ENVIRONMENT: 'test' }, mockProvider: whole, recordUsage: (record) => { records.push(record); } });
    const stopped = new Error('synthetic: the reply was stopped');
    if (gateway.stream === undefined) throw new Error('The gateway always streams.');
    await expect(gateway.stream(request, { onDelta: () => Promise.reject(stopped) })).rejects.toBe(stopped);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ outcome: 'failed', failure: 'unknown', inputTokens: 10, outputTokens: 5 });
  });

  it('carry metadata and never content', async () => {
    const records: UsageRecord[] = [];
    let clock = 1_000;
    const gateway = createModelGateway({
      env: { RI_ENVIRONMENT: 'test' },
      mockProvider: new MockModelProvider({ 'compiler.clarify': 'Which date is the lunch?' }),
      recordUsage: (record) => {
        records.push(record);
      },
      now: () => {
        clock += 250;
        return clock;
      },
    });

    await gateway.complete({
      ...request,
      input: [{ role: 'untrusted-record', text: 'SECRET-MARKER request body' }],
    });

    expect(records).toHaveLength(1);
    const [record] = records;
    expect(record).toMatchObject({
      purpose: 'compiler.clarify',
      model: 'approved-model',
      environment: 'test',
      providerKind: 'mock',
      outcome: 'completed',
      stopReason: 'end',
      latencyMs: 250,
    });
    expect(record).toMatchObject({ cacheReadInputTokens: 0, cacheWriteInputTokens: 0 });
    expect(Object.keys(record ?? {}).sort()).toEqual([
      'at',
      'cacheReadInputTokens',
      'cacheWriteInputTokens',
      'environment',
      'failure',
      'inputTokens',
      'latencyMs',
      'model',
      'outcome',
      'outputTokens',
      'providerKind',
      'purpose',
      'stopReason',
    ]);
    expect(JSON.stringify(records)).not.toContain('SECRET-MARKER');
    expect(JSON.stringify(records)).not.toContain('Which date');
  });
});

describe('usage records when things go wrong', () => {
  const failing: ModelProvider = {
    kind: 'mock',
    complete: () => Promise.reject(new Error('upstream timed out')),
  };

  it('record a failed attempt, with usage unknown rather than zero', async () => {
    const records: UsageRecord[] = [];
    const gateway = createModelGateway({
      env: { RI_ENVIRONMENT: 'test' },
      mockProvider: failing,
      recordUsage: (record) => {
        records.push(record);
      },
    });

    await expect(gateway.complete(request)).rejects.toThrow('upstream timed out');
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      outcome: 'failed',
      failure: 'unknown',
      inputTokens: null,
      outputTokens: null,
      cacheReadInputTokens: null,
      cacheWriteInputTokens: null,
      stopReason: null,
      purpose: 'compiler.clarify',
    });
  });

  it('never lose an answer because the usage sink failed', async () => {
    const sinkErrors: unknown[] = [];
    const gateway = createModelGateway({
      env: { RI_ENVIRONMENT: 'test' },
      mockProvider: new MockModelProvider({ 'compiler.clarify': 'Which date is the lunch?' }),
      recordUsage: () => {
        throw new Error('usage store unavailable');
      },
      onUsageRecordingError: (error) => sinkErrors.push(error),
    });

    await expect(gateway.complete(request)).resolves.toMatchObject({ text: 'Which date is the lunch?' });
    expect(sinkErrors).toHaveLength(1);
  });

  it('waits for a durable sink to store the record before answering, and survives it rejecting', async () => {
    const order: string[] = [];
    const sinkErrors: unknown[] = [];
    const gateway = createModelGateway({
      env: { RI_ENVIRONMENT: 'test' },
      mockProvider: new MockModelProvider({ 'compiler.clarify': 'Which date is the lunch?' }),
      recordUsage: async () => {
        await Promise.resolve();
        order.push('stored');
      },
    });
    await gateway.complete(request).then(() => order.push('answered'));
    expect(order).toEqual(['stored', 'answered']);

    const rejecting = createModelGateway({
      env: { RI_ENVIRONMENT: 'test' },
      mockProvider: new MockModelProvider({ 'compiler.clarify': 'Which date is the lunch?' }),
      recordUsage: () => Promise.reject(new Error('usage store unavailable')),
      onUsageRecordingError: (error) => sinkErrors.push(error),
    });
    await expect(rejecting.complete(request)).resolves.toMatchObject({ text: 'Which date is the lunch?' });
    expect(sinkErrors).toHaveLength(1);
  });
});

describe('the mock provider', () => {
  it('marks unscripted output so it cannot pass for a real answer', async () => {
    const result = await new MockModelProvider().complete(request);
    expect(JSON.parse(result.text)).toMatchObject({ mock: true, purpose: 'compiler.clarify' });
  });
});

describe('rate-limit hits', () => {
  it('are recorded as such, so they can be counted', async () => {
    const records: UsageRecord[] = [];
    const gateway = createModelGateway({
      env: { RI_ENVIRONMENT: 'test' },
      mockProvider: { kind: 'mock', complete: () => Promise.reject(new ModelProviderError('rate_limited', true, 429)) },
      recordUsage: (record) => {
        records.push(record);
      },
    });
    await expect(gateway.complete(request)).rejects.toBeInstanceOf(ModelProviderError);
    expect(records[0]).toMatchObject({ outcome: 'failed', failure: 'rate_limited' });
  });
});

describe('the mock provider’s record of requests', () => {
  it('keeps requests for tests by default, and none when built not to record', async () => {
    const request = { purpose: 'synthetic.purpose', model: 'mock', system: 'Synthetic system.', input: [{ role: 'staff' as const, text: 'A synthetic question.' }], maxOutputTokens: 10, thinking: 'off' as const };
    const recording = new MockModelProvider();
    await recording.complete(request);
    expect(recording.calls).toHaveLength(1);
    const quiet = new MockModelProvider({}, {}, { record: false });
    await quiet.complete(request);
    await quiet.stream(request, { onDelta: () => Promise.resolve() });
    expect(quiet.calls).toHaveLength(0);
  });
});
