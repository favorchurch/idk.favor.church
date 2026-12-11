import type { EnvSource } from '../config/environment.js';
import { assertStoredKeyConfiguration, createStoredKeyProviderFactory, parseEffort, type ClaudeClientDependencies } from './claude-client.js';
import { ModelAccessError, ModelProviderError } from './errors.js';
import { createModelGateway, decideModelAccess, type ModelGateway, type ModelGatewayOptions } from './gateway.js';
import { parseSpendLimitConfig, SPEND_ENV, type SpendLimitConfig } from './spend-guard.js';
import type { SpendReservations } from './spend-reservations.js';
import type { ModelRequest, ModelResult, ModelStreamOptions } from './types.js';

/**
 * What the operator has decided, read fresh for each model call: whether live answers are on, and,
 * only when they are, the key to use. A latched or unreadable store rejects instead of answering. The
 * implementation (`src/service/idk/model/`) reads the sealed key as the service's own scope, opens
 * it in memory, and holds on to nothing.
 */
export interface StoredCredentialSource {
  read(): Promise<{ readonly on: false } | { readonly on: true; readonly apiKey: string }>;
  markProviderExhausted?(): Promise<void>;
}

export interface StoredCredentialGatewayOptions {
  readonly env: EnvSource;
  readonly source: StoredCredentialSource;
  /**
   * The durable US$ ledger and latch (`PostgresSpendLedger`), built from the spend limits this
   * gateway read from the environment. Every live call is reserved on it before it is made.
   */
  readonly spendReservations: (spend: SpendLimitConfig) => SpendReservations;
  /** Transport for the API. Tests pass a fake; a deployment passes none and uses the platform's. */
  readonly fetch?: ClaudeClientDependencies['fetch'];
  readonly recordUsage?: ModelGatewayOptions['recordUsage'];
  readonly onUsageRecordingError?: ModelGatewayOptions['onUsageRecordingError'];
  readonly newCallId?: ModelGatewayOptions['newCallId'];
  readonly now?: () => number;
}

/** A process that is not in a deployed environment can never answer with this gateway. */
const MOCK_ENV: EnvSource = { RI_ENVIRONMENT: 'test' };

/**
 * The gateway a deployed idk uses when live answers are ratified (ADR 0019 point 7). Per call:
 *
 *   - live answers are **on** and a key is stored: the real provider, built for this one call from
 *     the stored key, through the gateway's own rules: the allowlist, the pinned effort, the
 *     durable reservation before the call and settlement after, and the shared latch;
 *   - otherwise: the mock gateway, as a deployment with `RI_MODEL_CALLS=mock` answers.
 *
 * It cannot be built where the model gateway would not issue a live decision (local, test, CI,
 * production today): it throws `ModelAccessError`, so no such process can reach a key, a client or
 * the network through this module. The key is never cached: a cleared or rotated key, and a switch
 * turned off, take effect on the next call on every instance.
 */
export function createStoredCredentialGateway(options: StoredCredentialGatewayOptions): ModelGateway {
  // The usage ledger's arming marker belongs to the Redis-backed ledger. Here "armed" is the shared
  // `model-calls` switch row, which the reservation reads before every call, so the marker is not
  // asked of the deployment: it is named for what arms this ledger instead.
  const access = decideModelAccess(options.env);
  if (access.mode !== 'live') {
    throw new ModelAccessError('Stored model credentials are used only where live model calls are enabled.');
  }
  // Fail at start, not at the first question: the settings every live call will need.
  assertStoredKeyConfiguration(options.env);
  const env: EnvSource = { ...options.env, [SPEND_ENV.armed]: 'postgres-model-calls-switch' };
  parseEffort(env);
  const spend = parseSpendLimitConfig(env);
  const unpriced = access.allowedModels.some((model) => {
    const price = spend.prices[model];
    return price === undefined || Object.values(price).some((value) => !Number.isFinite(value) || value <= 0);
  });
  if (unpriced) {
    throw new ModelAccessError(`Every model on the allowlist needs positive prices and a positive unknown-call charge (${SPEND_ENV.prices}).`);
  }

  const reservations = options.spendReservations(spend);
  const mock = createModelGateway({ env: MOCK_ENV });
  const choose = async (): Promise<ModelGateway> => {
    let decided: Awaited<ReturnType<StoredCredentialSource['read']>>;
    try {
      decided = await options.source.read();
    } catch (error) {
      if (error instanceof ModelAccessError) throw error;
      throw new ModelAccessError("idk's model settings could not be read, so no model was called.");
    }
    if (!decided.on) return mock;
    return createModelGateway({
      env,
      liveProviderFactory: createStoredKeyProviderFactory(decided.apiKey, options.fetch === undefined ? {} : { fetch: options.fetch }),
      spendReservations: reservations,
      ...(options.recordUsage === undefined ? {} : { recordUsage: options.recordUsage }),
      ...(options.onUsageRecordingError === undefined ? {} : { onUsageRecordingError: options.onUsageRecordingError }),
      ...(options.newCallId === undefined ? {} : { newCallId: options.newCallId }),
      ...(options.now === undefined ? {} : { now: options.now }),
    });
  };

  async function recordBilling<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); } catch (error) {
      if (error instanceof ModelProviderError && error.failure === 'billing' && error.status === 402) {
        await options.source.markProviderExhausted?.();
      }
      throw error;
    }
  }
  return {
    access,
    async complete(request: ModelRequest): Promise<ModelResult> {
      return recordBilling(async () => (await choose()).complete(request));
    },
    async stream(request: ModelRequest, streamOptions: ModelStreamOptions): Promise<ModelResult> {
      return recordBilling(async () => {
        const gateway = await choose();
        return gateway.stream === undefined ? gateway.complete(request) : gateway.stream(request, streamOptions);
      });
    },
  };
}
