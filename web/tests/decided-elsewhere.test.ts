// A decision refused because it was already made reads the list again, so the open form goes.
import { describe, expect, it } from 'vitest';
import { ApiError, setFetch } from '../src/api/http';
import { actions, getState, loadEscalations } from '../src/store/store';
import { bootAs, useFake } from './helpers';

describe('deciding something already decided', () => {
  it('reads the list again and shows it as decided', async () => {
    await bootAs('owner');
    await loadEscalations();
    const open = getState().escalations.find((e) => e.status === 'open');
    expect(open).toBeDefined();
    if (!open) return;
    const got = useFake('owner', 0.02);
    let listed = 0;
    setFetch(async (input, init) => {
      if (/\/decide$/.test(input)) {
        return new Response(JSON.stringify({ error: 'already_decided', detail: ['This was already decided.'] }), { status: 409, headers: { 'content-type': 'application/json' } });
      }
      if (/\/v1\/knowledge\/escalations$/.test(input)) {
        listed += 1;
        return new Response(JSON.stringify({ escalations: [], people: [] }), { headers: { 'content-type': 'application/json' } });
      }
      return got.fake.fetch(input, init);
    });
    await expect(actions.decide(open.id, 'owner', 'keep', '', open.currentRevisionId ?? undefined)).rejects.toBeInstanceOf(ApiError);
    expect(listed).toBe(1);
    expect(getState().escalations.find((e) => e.id === open.id && e.status === 'open')).toBeUndefined();
  });
});
