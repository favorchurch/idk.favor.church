import type { ModelProvider, ModelRequest, ModelResult } from './types.js';

/**
 * Deterministic stand-in for a model. Used by every local, test and CI run.
 *
 * Responses are scripted per purpose. An unscripted purpose returns a fixed,
 * recognisable marker so that mock output can never be mistaken for a real
 * model's answer.
 */
export class MockModelProvider implements ModelProvider {
  readonly kind = 'mock' as const;
  readonly calls: ModelRequest[] = [];

  constructor(private readonly scripted: Readonly<Record<string, string>> = {}) {}

  complete(request: ModelRequest): Promise<ModelResult> {
    this.calls.push(request);
    const text =
      this.scripted[request.purpose] ??
      JSON.stringify({ mock: true, purpose: request.purpose, note: 'unscripted mock response' });
    const inputCharacters =
      request.system.length + request.input.reduce((total, part) => total + part.text.length, 0);
    return Promise.resolve({
      text,
      stopReason: 'end',
      usage: {
        inputTokens: Math.ceil(inputCharacters / 4),
        outputTokens: Math.ceil(text.length / 4),
      },
    });
  }
}
