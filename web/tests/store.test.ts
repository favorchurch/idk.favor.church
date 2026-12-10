// The cache reads the service's id-keyed records as the slug-keyed shape the pages already use,
// and a star the service refuses does not stay on screen.
import { describe, expect, it } from 'vitest';
import { setFetch } from '../src/api/http';
import { actions, getState, personalOf } from '../src/store/store';
import { bootAs } from './helpers';

describe('the person’s own records', () => {
  it('arrive keyed by opaque article id and are read by slug', async () => {
    await bootAs('staff');
    const mine = personalOf(getState(), 'staff');
    expect(mine.stars).toEqual(['which-request-template', 'awaiting-reply']);
    expect(mine.reading['basecamp-101']?.section).toBe('how a request moves');
    expect(mine.rockUsage).toBe(false);
  });

  it('go back when the service refuses a change', async () => {
    await bootAs('staff');
    setFetch(async () => new Response(JSON.stringify({ error: 'failed' }), { status: 500 }));
    actions.toggleStar('staff', 'basecamp-101');
    expect(personalOf(getState(), 'staff').stars).toContain('basecamp-101');
    await new Promise((r) => setTimeout(r, 20));
    expect(personalOf(getState(), 'staff').stars).not.toContain('basecamp-101');
  });

  it('are not recorded while reading history is paused', async () => {
    const { calls } = await bootAs('staff');
    actions.setHistoryPaused('staff', true);
    actions.recordReading('staff', 'basecamp-101', 0.5, null);
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.some((c) => c.path === '/v1/me/reading')).toBe(false);
  });
});
