// A person who can no longer ask still sees their access log, and can still turn a passkey off.
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { setFetch } from '../src/api/http';
import { App } from '../src/app/App';
import { navigate } from '../src/app/router';
import { getState, update } from '../src/store/store';
import { render, settle, until, useFake } from './helpers';

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

describe('your privacy, without Ask', () => {
  it('shows the access log and "turn off", but not "turn on"', async () => {
    const got = useFake('staff', 0.02);
    setFetch(async (input, init) => {
      if (input.endsWith('/v1/me/privacy')) {
        return json({
          deviceKeys: [{ id: 'synthetic-key', credentialId: 'AAAA', createdAt: '2026-12-01T00:00:00Z', lastUsedAt: null, disabled: false }],
          accessLog: [{ id: 'synthetic-read', conversationId: 'synthetic-conv', at: '2026-12-20T00:00:00Z', reason: 'Synthetic reason.', outcome: 'device-locked' }],
        });
      }
      const answer = await got.fake.fetch(input, init);
      if (!input.endsWith('/v1/me')) return answer;
      const me = (await answer.json()) as { capabilities: string[] };
      return json({ ...me, capabilities: me.capabilities.filter((c) => c !== 'ask') });
    });
    update((s) => ({ ...s, phase: 'booting' }));
    await act(async () => navigate('/you'));
    const { el, unmount } = await render(<App />);
    await until(() => getState().phase !== 'booting');
    await settle(8);
    expect(getState().capabilities).not.toContain('ask');
    expect(el.querySelector('#access-log')).not.toBeNull();
    expect(el.querySelectorAll('.access li')).toHaveLength(1);
    const buttons = [...el.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(buttons).toContain('turn off');
    expect(buttons).not.toContain('turn on');
    await unmount();
  });
});
