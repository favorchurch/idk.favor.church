import { resolveEnvironment, type EnvSource, type RuntimeEnvironment } from '../config/environment.js';
import { ModelAbortedError, ModelAccessError, ModelProviderError } from './errors.js';
import { MockModelProvider } from './mock-provider.js';
import { assertWithinSpendLimit, parseSpendLimitConfig, SPEND_ENV, type SpendLimitConfig } from './spend-guard.js';
import type { SpendReservations } from './spend-reservations.js';
import type { ModelProvider, ModelRequest, ModelResult, ModelStreamOptions, UsageRecord } from './types.js';
import type { UsageLedger } from './usage-ledger.js';


/** A whole answer came back, but handing its text to the caller failed. Carries the answer's usage. */
class HandOverFailed extends Error {
  constructor(override readonly cause: unknown, readonly result: ModelResult) {
    super('The answer could not be handed over.');
  }
}

export { ModelAbortedError, ModelAccessError, ModelProviderError, ModelSpendLimitError } from './errors.js';

export type ModelAccess =
  | { readonly mode: 'mock'; readonly environment: RuntimeEnvironment; readonly reason: string }
  | {
      readonly mode: 'live';
      readonly environment: RuntimeEnvironment;
      readonly allowedModels: readonly string[];
    };

export type LiveModelAccess = Extract<ModelAccess, { readonly mode: 'live' }>;

/**
 * Environments that may reach a live model: the two deployed ones. Local, test and CI never do,
 * whatever is set. Production was added on the operator's instruction (2026-12-20) so the model page
 * can turn live answers on there; it still needs every deployed setting (`RI_MODEL_CALLS=enabled`,
 * an allowlist, the spend limit) and a stored key switched on by an operator.
 */
const LIVE_ENVIRONMENTS: readonly RuntimeEnvironment[] = ['deployed-preview', 'deployed-production'];

/**
 * Every live decision this module has issued. A live provider factory checks
 * membership before it builds anything, so an object that merely looks like a
 * live decision cannot unlock a real client. Only `decideModelAccess` adds to
 * it, and only for an environment on `LIVE_ENVIRONMENTS`.
 */
const issuedLiveAccess = new WeakSet<object>();

/** True only for a live decision returned by `decideModelAccess` in this process. */
export function isIssuedLiveAccess(access: unknown): access is LiveModelAccess {
  return typeof access === 'object' && access !== null && issuedLiveAccess.has(access);
}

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
  const access: LiveModelAccess = Object.freeze({
    mode: 'live' as const,
    environment,
    allowedModels: Object.freeze(allowedModels),
  });
  issuedLiveAccess.add(access);
  return access;
}

/**
 * Builds the live provider. It receives the live decision the gateway has
 * already made, and must refuse anything `isIssuedLiveAccess` rejects.
 */
export type LiveProviderFactory = (env: EnvSource, access: LiveModelAccess) => ModelProvider;

export interface ModelGatewayOptions {
  readonly env: EnvSource;
  /**
   * Builds the live provider. Supplied only by a deployed entrypoint, and
   * called only after the gateway has decided the mode is live. See
   * `createClaudeProviderFactory` in `./claude-client.ts`.
   */
  readonly liveProviderFactory?: LiveProviderFactory;
  readonly mockProvider?: ModelProvider;
  /**
   * Receives metadata only, for every attempt including failed ones. See `UsageRecord`.
   * A durable sink returns a promise, and the call is answered only after it settles,
   * so a short-lived instance cannot be frozen before its record is written. When live,
   * this is an extra observer: what counts toward the limit is written to `usageLedger`.
   */
  readonly recordUsage?: (record: UsageRecord) => void | Promise<void>;
  /**
   * The monthly spend limit's ledger. Required when the mode is live, and it must
   * be writable (`record`): a live gateway writes every attempt to it and reads the
   * month back from it, so the limit counts exactly what was spent. Ignored otherwise.
   */
  readonly usageLedger?: UsageLedger;
  /**
   * Called if a usage write throws or rejects. The model's answer is still returned:
   * a failed bookkeeping write must not discard a paid result or cause a second call.
   * A live gateway whose ledger write failed then refuses further calls (see `complete`).
   */
  readonly onUsageRecordingError?: (error: unknown) => void;
  /**
   * A durable reservation fence (`spend-reservations.ts`). When set, a live gateway reserves
   * before each call and settles after, and needs no `usageLedger`. Ignored when not live.
   */
  readonly spendReservations?: SpendReservations;
  /** A fresh id per call, for its reservation. Defaults to `crypto.randomUUID`. */
  readonly newCallId?: () => string;
  readonly now?: () => number;
}

export interface ModelGateway {
  readonly access: ModelAccess;
  complete(request: ModelRequest): Promise<ModelResult>;
  /**
   * The same call, with text handed over as it arrives. Every rule of `complete` applies. Rejects
   * with `ModelAbortedError` when `options.signal` aborts; text already delivered stands.
   * Optional on the interface so hand-built test gateways stay valid; `createModelGateway` always
   * provides it.
   */
  stream?(request: ModelRequest, options: ModelStreamOptions): Promise<ModelResult>;
}

type LiveGuard =
  | {
      readonly kind: 'ledger';
      readonly ledger: UsageLedger;
      readonly write: (record: UsageRecord) => void | Promise<void>;
      readonly spend: SpendLimitConfig;
    }
  | { readonly kind: 'reservations'; readonly reservations: SpendReservations; readonly spend: SpendLimitConfig };

/**
 * Everything a live gateway needs besides the provider, checked before the
 * provider is built so that a misconfigured deployment fails without touching
 * a credential.
 */
function prepareLiveGuard(options: ModelGatewayOptions, access: LiveModelAccess): LiveGuard {
  const spend = parseSpendLimitConfig(options.env);
  const unpriced = access.allowedModels.filter((model) => spend.prices[model] === undefined);
  if (unpriced.length > 0) {
    throw new ModelAccessError(
      'Every model on RI_MODEL_ALLOWLIST needs a price so its spend can be limited. ' +
        `Unpriced: ${unpriced.join(', ')}. Add them to ${SPEND_ENV.prices}.`,
    );
  }
  if (options.spendReservations !== undefined) {
    return { kind: 'reservations', reservations: options.spendReservations, spend };
  }
  if (options.usageLedger === undefined) {
    throw new ModelAccessError(
      'Live model calls are enabled but no usage ledger is configured, so the monthly spend limit cannot be enforced.',
    );
  }
  const ledger = options.usageLedger;
  if (ledger.record === undefined) {
    // Without it, calls would succeed without adding their spend to the ledger, and the limit would never be reached.
    throw new ModelAccessError(
      'Live model calls are enabled but nothing records their usage in the ledger, so the monthly spend limit cannot be enforced.',
    );
  }
  const write = ledger.record.bind(ledger);
  return { kind: 'ledger', ledger, write, spend };
}

type RecordedOutcome = Pick<
  UsageRecord,
  'outcome' | 'failure' | 'inputTokens' | 'outputTokens' | 'cacheReadInputTokens' | 'cacheWriteInputTokens' | 'stopReason'
>;

/** The only way the rest of the codebase talks to a model. */
export function createModelGateway(options: ModelGatewayOptions): ModelGateway {
  const access = decideModelAccess(options.env);
  const now = options.now ?? Date.now;

  let provider: ModelProvider;
  let liveGuard: LiveGuard | null = null;
  // Set when a live call's spend could not be written to the ledger. From then on this instance
  // cannot know what it has spent, so it makes no further live calls. A new instance starts clear
  // and reads the ledger again; at most one unrecorded call per instance escapes the count.
  let ledgerWriteFailed = false;
  if (access.mode === 'mock') {
    provider = options.mockProvider ?? new MockModelProvider({}, {}, { record: false });
    if (provider.kind !== 'mock') {
      throw new ModelAccessError('A live provider was supplied where only a mock is permitted.');
    }
  } else {
    if (options.liveProviderFactory === undefined) {
      throw new ModelAccessError(
        'Live model calls are enabled but no live provider is configured for this deployment.',
      );
    }
    liveGuard = prepareLiveGuard(options, access);
    provider = options.liveProviderFactory(options.env, access);
    if (provider.kind !== 'live') {
      throw new ModelAccessError('The live provider factory returned a provider that is not live.');
    }
  }

  const newCallId = options.newCallId ?? (() => crypto.randomUUID());

  async function run(request: ModelRequest, call: () => Promise<ModelResult>): Promise<ModelResult> {
    if (access.mode === 'live' && !access.allowedModels.includes(request.model)) {
      throw new ModelAccessError('The requested model ID is not on the approved allowlist.');
    }
    const callId = newCallId();
    if (liveGuard !== null) {
      if (ledgerWriteFailed) {
        throw new ModelAccessError(
          'A model call’s usage could not be written to the ledger, so this instance makes no further live calls.',
        );
      }
      // Before the call, never after: a refused call costs nothing and records nothing.
      if (liveGuard.kind === 'ledger') {
        await assertWithinSpendLimit(liveGuard.ledger, liveGuard.spend, new Date(now()));
      } else {
        await liveGuard.reservations.reserve({ callId, model: request.model, purpose: request.purpose, at: new Date(now()) });
      }
    }
    const startedAt = now();
    const record = async (outcome: RecordedOutcome): Promise<void> => {
      const usage: UsageRecord = {
        purpose: request.purpose,
        model: request.model,
        environment: access.environment,
        providerKind: provider.kind,
        ...outcome,
        latencyMs: Math.max(0, now() - startedAt),
        at: new Date(startedAt).toISOString(),
      };
      if (liveGuard !== null) {
        try {
          if (liveGuard.kind === 'ledger') {
            await liveGuard.write(usage);
          } else {
            const known =
              usage.inputTokens === null || usage.outputTokens === null
                ? null
                : {
                    inputTokens: usage.inputTokens,
                    outputTokens: usage.outputTokens,
                    cacheReadInputTokens: usage.cacheReadInputTokens ?? 0,
                    cacheWriteInputTokens: usage.cacheWriteInputTokens ?? 0,
                  };
            await liveGuard.reservations.settle({ callId, model: request.model, usage: known, at: new Date(now()) });
          }
        } catch (error) {
          ledgerWriteFailed = true;
          options.onUsageRecordingError?.(error);
        }
      }
      // The observer never writes the ledger twice: when it is the ledger's own writer, skip it.
      if (
        options.recordUsage === undefined ||
        (liveGuard?.kind === 'ledger' && options.recordUsage === options.usageLedger?.record)
      ) {
        return;
      }
      try {
        await options.recordUsage(usage);
      } catch (error) {
        options.onUsageRecordingError?.(error);
      }
    };

    let result: ModelResult;
    try {
      result = await call();
    } catch (error) {
      if (error instanceof HandOverFailed) {
        const { usage } = error.result;
        await record({
          outcome: 'failed',
          failure: error.cause instanceof ModelProviderError ? error.cause.failure
            : error.cause instanceof ModelAbortedError ? 'aborted' : 'unknown',
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          cacheReadInputTokens: usage.cacheReadInputTokens ?? 0,
          cacheWriteInputTokens: usage.cacheWriteInputTokens ?? 0,
          stopReason: error.result.stopReason,
        });
        throw error.cause;
      }
      // A request refused here, before anything was sent (no HTTP status), cost nothing. Any other
      // failure may have been billed: record that it happened, with usage unknown.
      const neverSent = error instanceof ModelProviderError && error.failure === 'invalid_request' && error.status === null;
      await record({
        outcome: 'failed',
        failure:
          error instanceof ModelProviderError ? error.failure : error instanceof ModelAbortedError ? 'aborted' : 'unknown',
        inputTokens: neverSent ? 0 : null,
        outputTokens: neverSent ? 0 : null,
        cacheReadInputTokens: neverSent ? 0 : null,
        cacheWriteInputTokens: neverSent ? 0 : null,
        stopReason: null,
      });
      throw error;
    }
    await record({
      outcome: 'completed',
      failure: null,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      cacheReadInputTokens: result.usage.cacheReadInputTokens ?? 0,
      cacheWriteInputTokens: result.usage.cacheWriteInputTokens ?? 0,
      stopReason: result.stopReason,
    });
    return result;
  }

  return {
    access,
    complete(request: ModelRequest): Promise<ModelResult> {
      return run(request, () => provider.complete(request));
    },
    stream(request: ModelRequest, streamOptions: ModelStreamOptions): Promise<ModelResult> {
      if (streamOptions.signal?.aborted === true) return Promise.reject(new ModelAbortedError());
      return run(request, async () => {
        if (provider.stream !== undefined) return provider.stream(request, streamOptions);
        // A provider that cannot stream (today, the live one) answers whole, handed over as one piece.
        const result = await provider.complete(request);
        try {
          if (result.text.length > 0) await streamOptions.onDelta(result.text);
        } catch (error) {
          // The call finished and its usage is known: record it, though handing the text on failed.
          throw new HandOverFailed(error, result);
        }
        return result;
      });
    },
  };
}
