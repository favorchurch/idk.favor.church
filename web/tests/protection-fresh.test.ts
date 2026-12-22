// Whether a new conversation is device-protected is read when it starts, not when the tab opened.
import { beforeEach, describe, expect, it } from 'vitest';
import { setFetch } from '../src/api/http';
import { startConversation } from '../src/services/ask';
import { update } from '../src/store/store';
import { bootAs } from './helpers';

describe('starting a conversation', () => {
  beforeEach(async () => {
    await bootAs('staff');
  });

  it('follows protection turned on in another tab', async () => {
    const asked: string[] = [];
    update((s) => ({ ...s, privacy: { deviceKeys: [], accessLog: [] }, privacyUnknown: false }));
    setFetch(async (input, init) => {
      asked.push(`${(init?.method ?? 'GET').toUpperCase()} ${input}`);
      if (input.endsWith('/v1/me/privacy')) {
        return new Response(JSON.stringify({ deviceKeys: [{ id: 'synthetic-key', credentialId: 'AAAA', createdAt: '2026-12-01T00:00:00Z', lastUsedAt: null, disabled: false }], accessLog: [] }),
          { headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500, headers: { 'content-type': 'application/json' } });
    });
    // This tab has no passkey unlocked, so a device conversation can't start here: it must not start
    // a standard one in its place.
    await expect(startConversation('Hello')).rejects.toBeDefined();
    expect(asked).toContain('GET /v1/me/privacy');
    expect(asked).not.toContain('POST /v1/conversations');
  });
});
