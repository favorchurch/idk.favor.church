import { describe, expect, it } from 'vitest';
import { ModelProviderError, ModelSpendLimitError, ModelUsageExhaustedError } from '../src/model-gateway/errors.js';
import { failureOf } from '../src/service/idk/ask/turns.js';

describe('usage exhaustion failures', () => {
  it('distinguishes the ledger reset from provider credit', () => {
    const start = new Date('2026-11-23T00:00:00Z');
    const end = new Date('2026-12-23T00:00:00Z');
    expect(failureOf(new ModelSpendLimitError(120, 120, start, end))).toMatchObject({ code: 'usage_exhausted', reason: 'budget', resetsAt: end.toISOString(), message: "We've used this month's shared AI. Until it resets, you can keep going with your own ChatGPT or Claude." });
    // The reset time travels in resetsAt for the page to word in the reader's own time; the message never carries a raw UTC stamp.
    expect(failureOf(new ModelSpendLimitError(120, 120, start, end)).message).not.toContain(end.toISOString());
    expect(failureOf(new ModelUsageExhaustedError())).toMatchObject({ code: 'usage_exhausted', reason: 'provider', message: 'Our shared AI is out of credit right now. You can keep going with your own ChatGPT or Claude.' });
    expect(failureOf(new ModelProviderError('billing', false, 402, null))).toMatchObject({ code: 'usage_exhausted', reason: 'provider' });
  });
});
