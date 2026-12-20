import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fmtDate } from '../src/components/ui';

describe('dates show the person’s own day', () => {
  let zone: string | undefined;
  beforeEach(() => { zone = process.env.TZ; process.env.TZ = 'Asia/Manila'; });
  afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

  it('turns a full timestamp into the local calendar day', () => {
    // 23:00 UTC on Dec 19 is 7 AM on Dec 20 in Manila.
    expect(fmtDate('2025-12-19T23:00:00Z')).toBe('Dec 20, 2025');
  });

  it('keeps a bare date as it is', () => {
    expect(fmtDate('2025-12-19')).toBe('Dec 19, 2025');
  });
});
