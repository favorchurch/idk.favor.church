import { ModelAbortedError } from './errors.js';
import type { ModelProvider, ModelRequest, ModelResult, ModelStreamOptions } from './types.js';

export interface MockStreamSettings {
  /** Characters per streamed piece, at most; pieces break after a space where they can. Default 24. */
  readonly chunkSize?: number;
  /** Awaited before each piece. A test uses it to hold a stream part-way. */
  readonly pace?: (request: ModelRequest, index: number) => Promise<void>;
}

/** Split text into pieces of at most `size` characters, breaking after spaces where possible. */
export function streamPieces(text: string, size: number): string[] {
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > size) {
    const space = rest.lastIndexOf(' ', size - 1);
    const cut = space > 0 ? space + 1 : size;
    pieces.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest.length > 0) pieces.push(rest);
  return pieces;
}

/**
 * Deterministic stand-in for a model. Used by every local, test and CI run.
 *
 * Responses are scripted per purpose. An unscripted purpose returns a fixed,
 * recognisable marker so that mock output can never be mistaken for a real
 * model's answer. Streaming hands the same text over in pieces.
 */
export class MockModelProvider implements ModelProvider {
  readonly kind = 'mock' as const;
  /** Every request, for tests to inspect. Empty when built with `record: false`. */
  readonly calls: ModelRequest[] = [];

  constructor(
    private readonly scripted: Readonly<Record<string, string>> = {},
    private readonly streaming: MockStreamSettings = {},
    // A deployed mock (preview, or live answers off) keeps no record: requests carry what people
    // wrote, and a warm instance would otherwise hold all of it, unsealed, for as long as it lives.
    private readonly options: { readonly record?: boolean } = {},
  ) {}

  #remember(request: ModelRequest): void {
    if (this.options.record !== false) this.calls.push(request);
  }

  complete(request: ModelRequest): Promise<ModelResult> {
    this.#remember(request);
    return Promise.resolve(this.#result(request));
  }

  async stream(request: ModelRequest, options: ModelStreamOptions): Promise<ModelResult> {
    this.#remember(request);
    const result = this.#result(request);
    const pieces = streamPieces(result.text, this.streaming.chunkSize ?? 24);
    for (const [index, piece] of pieces.entries()) {
      await this.streaming.pace?.(request, index);
      if (options.signal?.aborted === true) throw new ModelAbortedError();
      await options.onDelta(piece);
    }
    return result;
  }

  #result(request: ModelRequest): ModelResult {
    const text =
      this.scripted[request.purpose] ??
      JSON.stringify({ mock: true, purpose: request.purpose, note: 'unscripted mock response' });
    const inputCharacters =
      request.system.length + request.input.reduce((total, part) => total + part.text.length, 0);
    return {
      text,
      stopReason: 'end',
      usage: {
        inputTokens: Math.ceil(inputCharacters / 4),
        outputTokens: Math.ceil(text.length / 4),
      },
    };
  }
}
