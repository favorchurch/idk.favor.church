import { describe, expect, it } from 'vitest';
import { usagePeriod } from '../src/model-gateway/usage-period.js';

describe('usage period', () => {
  it('changes periods at the configured UTC minute', () => {
    const before = usagePeriod(new Date('2026-12-23T07:29:59Z'), 23, 7, 30);
    expect(before.start.toISOString()).toBe('2026-11-23T07:30:00.000Z');
    expect(before.end.toISOString()).toBe('2026-12-23T07:30:00.000Z');
    const at = usagePeriod(new Date('2026-12-23T07:30:00Z'), 23, 7, 30);
    expect(at.start.toISOString()).toBe('2026-12-23T07:30:00.000Z');
    expect(at.end.toISOString()).toBe('2027-01-23T07:30:00.000Z');
  });
  it('clamps a late-month day in February and restores it later', () => {
    const p = usagePeriod(new Date('2028-03-01T00:00:00Z'), 31, 0, 0);
    expect(p.start.toISOString()).toBe('2028-02-29T00:00:00.000Z');
    expect(p.end.toISOString()).toBe('2028-03-31T00:00:00.000Z');
  });
  it('rejects invalid configuration', () => {
    expect(() => usagePeriod(new Date(), 0, 0, 0)).toThrow();
    expect(() => usagePeriod(new Date(), 23, 24, 0)).toThrow();
    expect(() => usagePeriod(new Date(NaN), 23, 0, 0)).toThrow();
  });
});
