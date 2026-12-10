import type { ModelProviderFailure } from './types.js';

/** The gateway refused, or could not be set up. No model was called. */
export class ModelAccessError extends Error {
  override readonly name: string = 'ModelAccessError';
}

/** A durable provider billing exhaustion blocks further calls until cleared or the period resets. */
export class ModelUsageExhaustedError extends ModelAccessError {
  override readonly name = 'ModelUsageExhaustedError';
  constructor() { super('The shared model usage is exhausted. No model was called.'); }
}

/**
 * The month's model spend has reached its limit, so the gateway refused before
 * calling. Staff should be told they can file by hand. Carries amounts and
 * dates only.
 */
export class ModelSpendLimitError extends ModelAccessError {
  override readonly name = 'ModelSpendLimitError';

  constructor(
    readonly spentUsd: number,
    readonly limitUsd: number,
    readonly periodStart: Date,
    readonly periodEnd: Date,
  ) {
    super(
      `The model spend limit for the period starting ${periodStart.toISOString()} has been reached ` +
        `(US$${spentUsd.toFixed(2)} of US$${limitUsd.toFixed(2)}). No model was called.`,
    );
  }
}

/**
 * The provider was called and the call failed. The attempt may have been
 * billed. The message carries the failure kind, the HTTP status and the
 * vendor's request ID, never prompt or response content.
 */
export class ModelProviderError extends Error {
  override readonly name = 'ModelProviderError';

  constructor(
    readonly failure: ModelProviderFailure,
    readonly retryable: boolean,
    readonly status: number | null = null,
    readonly requestId: string | null = null,
  ) {
    super(
      `The model provider call failed: ${failure}` +
        (status === null ? '' : `, HTTP ${status}`) +
        (requestId === null ? '' : `, request ${requestId}`) +
        '.',
    );
  }
}

/**
 * The caller stopped a streamed call before it finished. Text already delivered stands. The
 * attempt may have been billed, so a live gateway records it with unknown usage.
 */
export class ModelAbortedError extends Error {
  override readonly name = 'ModelAbortedError';

  constructor() {
    super('The model call was stopped before it finished.');
  }
}
