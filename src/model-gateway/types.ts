import type { RuntimeEnvironment } from '../config/environment.js';

/**
 * One piece of content sent to a model.
 *
 * `staff` is what the signed-in staff member typed. `untrusted-record` is
 * anything retrieved from an external system: request text, comments,
 * attachment text. Untrusted content is data. It is never placed in the
 * operator instructions and never treated as an instruction.
 */
export interface ModelInputPart {
  readonly role: 'staff' | 'untrusted-record';
  readonly text: string;
}

export interface ModelRequest {
  /** Stable name of the calling use case, for example `compiler.clarify`. */
  readonly purpose: string;
  readonly model: string;
  /** Operator instructions. Contains no request text, comments or attachments. */
  readonly system: string;
  /** Already minimised and redacted by the caller. */
  readonly input: readonly ModelInputPart[];
  readonly maxOutputTokens: number;
  /**
   * `off` for a short structured step that needs no reasoning, such as a classification or a JSON
   * extraction. The Claude provider turns thinking off where the model and effort allow it and
   * otherwise leaves adaptive thinking on, so the step must still fit `maxOutputTokens` either way.
   * Absent means adaptive thinking.
   */
  readonly thinking?: 'off';
  /**
   * A JSON schema the reply must follow (structured outputs), for a step that must answer in JSON.
   * Every object in it sets `additionalProperties: false`, and it carries no length or number
   * limits: the API refuses both. The caller still validates what comes back.
   */
  readonly responseSchema?: Readonly<Record<string, unknown>>;
}

export type ModelStopReason = 'end' | 'max_tokens' | 'refusal';

export interface ModelUsage {
  /** Input tokens billed at the full input rate, excluding cache reads and writes. */
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Input tokens served from the prompt cache. Absent means the provider has no cache. */
  readonly cacheReadInputTokens?: number;
  /** Input tokens written to the prompt cache. Absent means the provider has no cache. */
  readonly cacheWriteInputTokens?: number;
}

export interface ModelResult {
  /** A proposal. It carries no authority: code decides what is allowed. */
  readonly text: string;
  readonly stopReason: ModelStopReason;
  readonly usage: ModelUsage;
}

/**
 * Why a provider call failed, in vendor-neutral terms. `retryable` says whether
 * trying again later could succeed; it is advice, and nothing retries on it
 * automatically above the provider.
 */
export const MODEL_PROVIDER_FAILURES = [
  'authentication',
  'permission',
  'billing',
  'invalid_request',
  'rate_limited',
  'overloaded',
  'server',
  'timeout',
  'connection',
  'unexpected_response',
  /** The caller stopped the call part-way (a person pressed stop). It may still have been billed. */
  'aborted',
  'unknown',
] as const;
export type ModelProviderFailure = (typeof MODEL_PROVIDER_FAILURES)[number];

/** How a streamed call hands text back as it arrives, and how its caller stops it. */
export interface ModelStreamOptions {
  /** Called with each piece of text in order. A rejection stops the call. */
  readonly onDelta: (text: string) => void | Promise<void>;
  /** Aborting stops the call. Text already handed to `onDelta` stands. */
  readonly signal?: AbortSignal;
}

/** The port every model backend implements. */
export interface ModelProvider {
  readonly kind: 'mock' | 'live';
  complete(request: ModelRequest): Promise<ModelResult>;
  /**
   * Optional streaming. Resolves with the whole result once the call ends, and rejects with
   * `ModelAbortedError` if `signal` aborts first. A provider without it is served by `complete`,
   * and the gateway hands its whole text over as one piece.
   */
  stream?(request: ModelRequest, options: ModelStreamOptions): Promise<ModelResult>;
}

/**
 * What is recorded about a call. Metadata only: there is deliberately no field
 * that could hold prompt or response content.
 */
export interface UsageRecord {
  readonly purpose: string;
  readonly model: string;
  readonly environment: RuntimeEnvironment;
  readonly providerKind: ModelProvider['kind'];
  /** `failed` means the provider threw. The attempt may still have been billed. */
  readonly outcome: 'completed' | 'failed';
  /**
   * Why a failed attempt failed, so rate-limit hits can be counted. Null when
   * it completed. A failure that was not the provider's own is `unknown`.
   */
  readonly failure: ModelProviderFailure | null;
  /** Null when the call failed before usage was reported. Unknown is not zero. */
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  /** Counts only, needed to cost a call. Null when usage is unknown. */
  readonly cacheReadInputTokens: number | null;
  readonly cacheWriteInputTokens: number | null;
  readonly latencyMs: number;
  readonly stopReason: ModelStopReason | null;
  readonly at: string;
}
