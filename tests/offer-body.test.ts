import { describe, expect, it } from 'vitest';
import { OfferBodySchema } from '../src/service/idk/ask/device.js';

describe('taking idk’s request offer', () => {
  it('accepts every open question the draft model may write, up to its own 600 characters', () => {
    const offer = (question: string) => ({ templateId: 'synthetic-issue', fields: {}, unknowns: [{ key: 'when', question }] });
    expect(OfferBodySchema.safeParse(offer('q'.repeat(600))).success).toBe(true);
    expect(OfferBodySchema.safeParse(offer('q'.repeat(601))).success).toBe(false);
  });
});
