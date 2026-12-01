import { resolveEnvironment, type EnvSource, type RuntimeEnvironment } from '../config/environment.js';
import { MockModelProvider } from './mock-provider.js';
import type { ModelProvider, ModelRequest, ModelResult, UsageRecord } from './types.js';

export class ModelAccessError extends Error {
  override readonly name = 'ModelAccessError';
}

export type ModelAccess =
  | { readonly mode: 'mock'; readonly environment: RuntimeEnvironment; readonly reason: string }
  | {
      readonly mode: 'live';
      readonly environment: RuntimeEnvironment;
      readonly allowedModels: readonly string[];
    };

/**
 * Environments that may reach a live model. Production is deliberately absent:
 * a production release is not authorized, and adding it here is a reviewed
 * change that needs a decision record.
 */
const LIVE_ENVIRONMENTS: readonly RuntimeEnvironment[] = ['deployed-preview'];

function parseAllowlist(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

/**
 * Decide, from the environment alone, whether this process may call a model.
 *
 * - Local, test and CI always get the mock. No variable can change that, so
 *   organizational model credits cannot be spent from a laptop, an agent
 *   session or a CI run.
 * - A deployed environment must say what it wants. `RI_MODEL_CALLS=mock` is an
 *   explicit mock. `RI_MODEL_CALLS=enabled` is live and needs an allowlist of
 *   model IDs. Anything else is an error, never a silent fallback.
 */
export function decideModelAccess(env: EnvSource): ModelAccess {
  const environment = resolveEnvironment(env);

  if (environment === 'local' || environment === 'test' || environment === 'ci') {
    return { mode: 'mock', environment, reason: `${environment} environments never call a live model` };
  }

  const requested = env['RI_MODEL_CALLS']?.trim();
  if (requested === 'mock') {
    return { mode: 'mock', environment, reason: 'RI_MODEL_CALLS=mock' };
  }
  if (requested !== 'enabled') {
    throw new ModelAccessError(
      'RI_MODEL_CALLS must be set to "enabled" or "mock" in a deployed environment. Refusing to guess.',
    );
  }
  if (!LIVE_ENVIRONMENTS.includes(environment)) {
    throw new ModelAccessError(
      `Live model calls are not authorized in the ${environment} environment.`,
    );
  }
  const allowedModels = parseAllowlist(env['RI_MODEL_ALLOWLIST']);
  if (allowedModels.length === 0) {
    throw new ModelAccessError(
      'RI_MODEL_ALLOWLIST must name at least one approved model ID before live calls are enabled.',
    );
  }
  return { mode: 'live', environment, allowedModels };
}

export interface ModelGatewayOptions {
  readonly env: EnvSource;
  /**
   * Builds the live provider. Supplied only by a deployed entrypoint. This
   * repository ships none, so no code path here can reach a real model.
   */
  readonly liveProviderFactory?: (env: EnvSource) => ModelProvider;
  readonly mockProvider?: ModelProvider;
  /** Receives metadata only, for every attempt including failed ones. See `UsageRecord`. */
  readonly recordUsage?: (record: UsageRecord) => void;
  /**
   * Called if `recordUsage` itself throws. The model's answer is still returned:
   * a failed bookkeeping write must not discard a paid result or cause a second call.
   */
  readonly onUsageRecordingError?: (error: unknown) => void;
  readonly now?: () => number;
}

export interface ModelGateway {
  readonly access: ModelAccess;
  complete(request: ModelRequest): Promise<ModelResult>;
}

/** The only way the rest of the codebase talks to a model. */
export function createModelGateway(options: ModelGatewayOptions): ModelGateway {
  const access = decideModelAccess(options.env);
  const now = options.now ?? Date.now;

  let provider: ModelProvider;
  if (access.mode === 'mock') {
    provider = options.mockProvider ?? new MockModelProvider();
    if (provider.kind !== 'mock') {
      throw new ModelAccessError('A live provider was supplied where only a mock is permitted.');
    }
  } else {
    if (options.liveProviderFactory === undefined) {
      throw new ModelAccessError(
        'Live model calls are enabled but no live provider is configured for this deployment.',
      );
    }
    provider = options.liveProviderFactory(options.env);
    if (provider.kind !== 'live') {
      throw new ModelAccessError('The live provider factory returned a provider that is not live.');
    }
  }

  return {
    access,
    async complete(request: ModelRequest): Promise<ModelResult> {
      if (access.mode === 'live' && !access.allowedModels.includes(request.model)) {
        throw new ModelAccessError('The requested model ID is not on the approved allowlist.');
      }
      const startedAt = now();
      const record = (
        outcome: Pick<UsageRecord, 'outcome' | 'inputTokens' | 'outputTokens' | 'stopReason'>,
      ): void => {
        try {
          options.recordUsage?.({
            purpose: request.purpose,
            model: request.model,
            environment: access.environment,
            providerKind: provider.kind,
            ...outcome,
            latencyMs: Math.max(0, now() - startedAt),
            at: new Date(startedAt).toISOString(),
          });
        } catch (error) {
          options.onUsageRecordingError?.(error);
        }
      };

      let result: ModelResult;
      try {
        result = await provider.complete(request);
      } catch (error) {
        // The vendor may have billed this attempt. Record that it happened, with usage unknown.
        record({ outcome: 'failed', inputTokens: null, outputTokens: null, stopReason: null });
        throw error;
      }
      record({
        outcome: 'completed',
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        stopReason: result.stopReason,
      });
      return result;
    },
  };
}
