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
}

export type ModelStopReason = 'end' | 'max_tokens' | 'refusal';

export interface ModelUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface ModelResult {
  /** A proposal. It carries no authority: code decides what is allowed. */
  readonly text: string;
  readonly stopReason: ModelStopReason;
  readonly usage: ModelUsage;
}

/** The port every model backend implements. */
export interface ModelProvider {
  readonly kind: 'mock' | 'live';
  complete(request: ModelRequest): Promise<ModelResult>;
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
  /** Null when the call failed before usage was reported. Unknown is not zero. */
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly latencyMs: number;
  readonly stopReason: ModelStopReason | null;
  readonly at: string;
}
