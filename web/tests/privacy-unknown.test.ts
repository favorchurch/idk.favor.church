// Device protection is never dropped because one privacy read failed. Synthetic people only.
import { describe, expect, it } from 'vitest';
import { setFetch } from '../src/api/http';
import { createFakeApi } from '../src/dev/fake-api';
import { PrivacyUnknownError, startConversation } from '../src/services/ask';
import { boot } from '../src/store/boot';
import { actions, devicePreferred, getState, loadPrivacy } from '../src/store/store';

/** The fake API, with the privacy read failing while `down.privacy` is set. */
function withPrivacy(down: { privacy: boolean }) {
  const fake = createFakeApi({ as: 'staff', pace: 0 });
  const started: string[] = [];
  setFetch(async (input, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    if (input.includes('/v1/me/privacy') && down.privacy) {
      return new Response(JSON.stringify({ error: 'unavailable' }), { status: 503, headers: { 'content-type': 'application/json' } });
    }
    if (method === 'POST' && /\/v1\/conversations$/.test(input)) started.push(input);
    return fake.fetch(input, init);
  });
  return started;
}

describe('starting a conversation when privacy could not be read', () => {
  it('starts nothing while it is unknown, and starts normally once a read succeeds', async () => {
    const down = { privacy: true };
    const started = withPrivacy(down);
    await boot();
    expect(getState().phase).toBe('ready');
    expect(getState().privacyUnknown).toBe(true);

    await expect(startConversation('Where is the roster?')).rejects.toBeInstanceOf(PrivacyUnknownError);
    expect(started).toEqual([]);

    down.privacy = false;
    const id = await startConversation('Where is the roster?');
    expect(id).toBeTruthy();
    expect(getState().privacyUnknown).toBe(false);
    expect(started).toHaveLength(1);
  });

  it('treats "not offered here" (404) as known, and starts normally', async () => {
    const started = withPrivacy({ privacy: false });
    await boot();
    expect(getState().privacyUnknown).toBe(false);
    expect(await startConversation('Where is the roster?')).toBeTruthy();
    expect(started).toHaveLength(1);
  });
});

describe('turning device protection on when the read after it fails', () => {
  it('counts protection as on from the registered passkey, so new conversations are protected', async () => {
    const down = { privacy: false };
    withPrivacy(down);
    await boot();
    expect(devicePreferred(getState())).toBe(false);
    down.privacy = true;
    actions.keyAdded({ id: 'key-synthetic', credentialId: 'credential-synthetic', createdAt: new Date().toISOString(), lastUsedAt: null, disabled: false });
    await loadPrivacy();
    expect(devicePreferred(getState())).toBe(true);
  });
});
