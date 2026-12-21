// Device protection in the browser, against a fake authenticator: real WebCrypto, a software
// passkey whose PRF is HMAC-SHA-256 over the salt with a secret of its own (as authenticators do
// with hmac-secret), and a fake service. No network and no real passkey.
import { openableNow } from '../src/store/store';
import { beforeEach, describe, expect, it } from 'vitest';
import { setFetch } from '../src/api/http';
import type { DeviceKey, Message } from '../src/data/types';
import {
  contextOf,
  DeviceError,
  enable,
  forget,
  fromB64url,
  keyFor,
  open,
  openConversation,
  PRF_SALT,
  seal,
  sealAndStore,
  toB64url,
  unlock,
  unsealedIds,
  type Env,
} from '../src/services/device';

const bytes = (n: number, fill: number) => new Uint8Array(new ArrayBuffer(n)).fill(fill);

/** A passkey. `secret` is what syncs between a person's devices; the PRF is derived from it. */
class FakeAuthenticator {
  readonly credentialId: Uint8Array<ArrayBuffer>;
  calls: { kind: 'create' | 'get'; options: unknown }[] = [];
  constructor(readonly secret: Uint8Array<ArrayBuffer>, readonly prf = true, id = 1) {
    this.credentialId = bytes(32, id);
  }
  async #prf(salt: BufferSource): Promise<ArrayBuffer> {
    const key = await crypto.subtle.importKey('raw', this.secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return crypto.subtle.sign('HMAC', key, salt);
  }
  credential(response: Record<string, ArrayBuffer>, prf: unknown) {
    return { rawId: this.credentialId.buffer, response, getClientExtensionResults: () => (prf === undefined ? {} : { prf }) };
  }
  readonly container: Env['credentials'] = {
    create: async (options) => {
      this.calls.push({ kind: 'create', options });
      const response = { clientDataJSON: bytes(8, 2).buffer, attestationObject: bytes(8, 3).buffer };
      return this.credential(response, this.prf ? { enabled: true } : undefined) as unknown as Credential;
    },
    get: async (options) => {
      this.calls.push({ kind: 'get', options });
      const ext = (options?.publicKey?.extensions as { prf?: { evalByCredential?: Record<string, { first: BufferSource }> } }).prf;
      const salt = ext?.evalByCredential?.[toB64url(this.credentialId)]?.first;
      const response = { clientDataJSON: bytes(8, 4).buffer, authenticatorData: bytes(37, 5).buffer, signature: bytes(64, 6).buffer };
      return this.credential(response, this.prf && salt ? { results: { first: await this.#prf(salt) } } : undefined) as unknown as Credential;
    },
  };
}

/** The service's side: it issues challenges and keeps credential ids. Records every body it is sent. */
function fakeService() {
  const keys: (DeviceKey & { raw: string })[] = [];
  const sent: unknown[] = [];
  const service: Env['api'] = {
    deviceChallenge: async () => ({
      challengeId: 'challenge-1',
      challenge: toB64url(bytes(32, 9)),
      rpId: 'idk.example.test',
      user: { id: toB64url(bytes(32, 8)), name: 'idk · Ana', displayName: 'Ana Synthetic' },
      credentials: keys.filter((k) => !k.disabled).map((k) => ({ id: k.credentialId, deviceKeyId: k.id })),
    }),
    registerDeviceKey: async (body) => {
      sent.push(body);
      const key = { id: `key-${keys.length + 1}`, credentialId: body.credentialId, createdAt: '2026-12-10T00:00:00Z', lastUsedAt: null, disabled: false, raw: body.credentialId };
      keys.push(key);
      return key;
    },
    assertDeviceKey: async (body) => {
      sent.push(body);
      const key = keys.find((k) => k.credentialId === body.credentialId);
      if (!key) throw new Error('unknown');
      return { deviceKeyId: key.id };
    },
  };
  return { service, keys, sent };
}

const binding = (record: string) => ({ owner: 'person:synthetic-ana', conversation: 'c-1', record });

beforeEach(() => forget());

describe('device protection with a passkey PRF', () => {
  it('turns on with a PRF passkey, derives a key that cannot be exported, and sends idk no secret', async () => {
    const passkey = new FakeAuthenticator(bytes(32, 42));
    const { service, sent } = fakeService();
    const deviceKey = await enable({ credentials: passkey.container, api: service });
    const create = passkey.calls[0]?.options as CredentialCreationOptions;
    expect((create.publicKey?.extensions as { prf: unknown }).prf).toEqual({ eval: { first: PRF_SALT } });
    expect(create.publicKey?.authenticatorSelection?.userVerification).toBe('required');
    const key = keyFor(deviceKey.id);
    expect(key).toBeDefined();
    await expect(crypto.subtle.exportKey('raw', key!)).rejects.toThrow();
    // What reached the service: ids and signed WebAuthn data. The PRF output never does.
    const prf = new Uint8Array(await crypto.subtle.sign('HMAC',
      await crypto.subtle.importKey('raw', passkey.secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), PRF_SALT));
    expect(JSON.stringify(sent)).not.toContain(toB64url(prf));
    const sealed = await seal(key!, binding('m-1'), { text: 'Synthetic private words' });
    expect(atob(sealed)).not.toContain('Synthetic');
    expect(await open(key!, binding('m-1'), sealed)).toEqual({ text: 'Synthetic private words' });
  });

  it('opens on another device holding the same synced passkey, and never with another passkey', async () => {
    const { service } = fakeService();
    const first = new FakeAuthenticator(bytes(32, 42));
    const deviceKey = await enable({ credentials: first.container, api: service });
    const sealed = await seal(keyFor(deviceKey.id)!, binding('m-1'), { text: 'Synthetic words' });
    // A new tab on another device: nothing is held, the passkey synced.
    forget();
    const synced = new FakeAuthenticator(bytes(32, 42));
    expect(await unlock(deviceKey.id, { credentials: synced.container, api: service })).toBe(deviceKey.id);
    expect(await open(keyFor(deviceKey.id)!, binding('m-1'), sealed)).toEqual({ text: 'Synthetic words' });
    // The same credential id but a different secret is a different key: nothing opens.
    forget();
    const impostor = new FakeAuthenticator(bytes(32, 7));
    await unlock(deviceKey.id, { credentials: impostor.container, api: service });
    await expect(open(keyFor(deviceKey.id)!, binding('m-1'), sealed)).rejects.toThrow(DeviceError);
  });

  it('registers nothing when the passkey gives no PRF, and says when the prompt is closed', async () => {
    const { service, keys } = fakeService();
    await expect(enable({ credentials: new FakeAuthenticator(bytes(32, 1), false).container, api: service })).rejects.toMatchObject({ code: 'no_prf' });
    expect(keys).toEqual([]);
    const closed: Env['credentials'] = {
      create: () => Promise.reject(Object.assign(new Error('closed'), { name: 'NotAllowedError' })),
      get: () => Promise.resolve(null),
    };
    await expect(enable({ credentials: closed, api: service })).rejects.toMatchObject({ code: 'cancelled' });
    expect(keys).toEqual([]);
    // No key turned on: there is nothing to unlock.
    await expect(unlock(undefined, { credentials: closed, api: service })).rejects.toMatchObject({ code: 'no_key' });
  });

  it('says protection is on when the passkey was registered but its second prompt was closed', async () => {
    const { service, keys } = fakeService();
    // Some passkeys give a PRF only when used, not when made, so turning on takes a second prompt.
    const passkey = new FakeAuthenticator(bytes(32, 42));
    const made = passkey.container.create;
    const firstUse: Env['credentials'] = {
      create: async (options) => {
        const c = (await made(options)) as unknown as { getClientExtensionResults: () => unknown };
        return { ...c, getClientExtensionResults: () => ({ prf: { enabled: true } }) } as unknown as Credential;
      },
      get: () => Promise.reject(Object.assign(new Error('closed'), { name: 'NotAllowedError' })),
    };
    const deviceKey = await enable({ credentials: firstUse, api: service });
    expect(deviceKey).toMatchObject({ id: 'key-1', unlocked: false });
    expect(keys).toHaveLength(1);
    expect(keyFor(deviceKey.id)).toBeUndefined();
    // It unlocks later, when a conversation asks.
    expect(await unlock(deviceKey.id, { credentials: passkey.container, api: service })).toBe(deviceKey.id);
    expect(keyFor(deviceKey.id)).toBeDefined();
  });

  it('binds each value to its place: a sealed message moved to another record or conversation does not open', async () => {
    const { service } = fakeService();
    const deviceKey = await enable({ credentials: new FakeAuthenticator(bytes(32, 42)).container, api: service });
    const key = keyFor(deviceKey.id)!;
    const sealed = await seal(key, binding('m-1'), { text: 'x' });
    await expect(open(key, binding('m-2'), sealed)).rejects.toThrow(DeviceError);
    await expect(open(key, { ...binding('m-1'), conversation: 'c-2' }, sealed)).rejects.toThrow(DeviceError);
    const tampered = fromB64url(sealed.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 1;
    let s = '';
    for (const b of tampered) s += String.fromCharCode(b);
    await expect(open(key, binding('m-1'), btoa(s))).rejects.toThrow(DeviceError);
  });

  it('shows a conversation as locked without its key, and opens it with the key, leaving out what will not open', async () => {
    const { service } = fakeService();
    const deviceKey = await enable({ credentials: new FakeAuthenticator(bytes(32, 42)).container, api: service });
    const key = keyFor(deviceKey.id)!;
    const at = (record: string) => ({ owner: 'person:synthetic-ana', conversation: 'c-1', record });
    const conversation = {
      id: 'c-1', owner: 'person:synthetic-ana', startedAt: '', updatedAt: '', title: '', artifact: null, busy: false,
      protection: 'device' as const, deviceKeyId: deviceKey.id, sealedTitle: await seal(key, at('title'), { title: 'Synthetic title' }),
      messages: [
        { id: 'm-1', from: 'you' as const, text: '', sealed: await seal(key, at('m-1'), { text: 'Synthetic question' }) },
        { id: 'm-2', from: 'idk' as const, text: '', sealed: await seal(key, at('m-9'), { text: 'moved here' }) },
        { id: 'm-3', from: 'idk' as const, text: 'Sent to B3.', gap: 'r-1' },
      ],
    };
    const opened = await openConversation(conversation);
    expect(opened.locked).toBe(false);
    expect(opened.conversation.title).toBe('Synthetic title');
    expect(opened.conversation.messages.map((m) => m.text)).toEqual(['Synthetic question', 'Sent to B3.']);
    forget();
    expect((await openConversation(conversation)).locked).toBe(true);
  });

  it('sends the model only words: never a withheld answer or a notice, and not too much', () => {
    const messages: Message[] = [
      { id: '1', from: 'you', text: 'first' },
      { id: '2', from: 'idk', text: 'This answer came from an article you can no longer read.', withheld: true },
      { id: '3', from: 'idk', text: 'Sent to B3.', gap: 'r' },
      ...Array.from({ length: 30 }, (_, i) => ({ id: `x${i}`, from: 'you' as const, text: 'y'.repeat(2000) })),
    ];
    const context = contextOf(messages);
    expect(context.length).toBeLessThanOrEqual(24);
    expect(JSON.stringify(context).length).toBeLessThanOrEqual(60_000);
    expect(context.some((m) => m.text.includes('no longer read') || m.text === 'Sent to B3.')).toBe(false);
  });

  it('keeps a turn under the service’s 64 KiB body limit, escapes included (review fr-a1b38732)', () => {
    const quoted = '"\\\n'.repeat(1500);
    const messages: Message[] = Array.from({ length: 24 }, (_, i) => ({ id: `q${i}`, from: 'you' as const, text: quoted }));
    const text = 'z'.repeat(8000);
    const body = JSON.stringify({ clientKey: 'x'.repeat(120), text, attachmentIds: [], context: contextOf(messages, text) });
    expect(body.length).toBeLessThanOrEqual(64 * 1024);
  });

  it('hands a long backlog back in batches the service takes, the title with the first', async () => {
    const { service } = fakeService();
    const deviceKey = await enable({ credentials: new FakeAuthenticator(bytes(32, 42)).container, api: service });
    const puts: { title?: string; messages?: unknown[] }[] = [];
    setFetch(async (_input, init) => {
      puts.push(JSON.parse(String(init?.body)) as { title?: string; messages?: unknown[] });
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const messages = Array.from({ length: 10 }, (_, i) => ({ id: `m-${i}`, from: 'you' as const, text: `Synthetic ${i}` }));
    const conversation = {
      id: 'c-1', owner: 'person:synthetic-ana', startedAt: '', updatedAt: '', title: 'Synthetic', artifact: null, busy: false,
      protection: 'device' as const, deviceKeyId: deviceKey.id, messages,
    };
    const sealed = await sealAndStore(conversation, messages.map((m) => m.id), 'Synthetic title');
    expect(Object.keys(sealed)).toHaveLength(10);
    expect(puts.map((p) => p.messages?.length ?? 0)).toEqual([8, 2]);
    expect(puts.map((p) => p.title !== undefined)).toEqual([true, false]);
  });

  it('knows which settled messages still need a sealed copy handed back', () => {
    const conversation = {
      id: 'c-1', owner: 'o', startedAt: '', updatedAt: '', title: '', artifact: null, busy: false, protection: 'device' as const,
      messages: [
        { id: 'a', from: 'you' as const, text: 'held here only' },
        { id: 'b', from: 'idk' as const, text: 'sealed already', sealed: 'AQ==' },
        { id: 'c', from: 'idk' as const, text: 'still streaming', streaming: true },
        { id: 'd', from: 'idk' as const, text: 'Sent to B3.', gap: 'r' },
        // A send the service refused before naming it: kept on screen, never handed back.
        { id: 'you-1', from: 'you' as const, text: 'did not send' },
        { id: 'reply-1', from: 'idk' as const, text: 'That did not send.', failed: true },
      ],
    };
    expect(unsealedIds(conversation)).toEqual(['a']);
  });
});

describe('a conversation read while its passkey was locked', () => {
  it('is worth reading again once the passkey is unlocked in this tab, from any conversation', async () => {
    const passkey = new FakeAuthenticator(bytes(32, 7));
    const { service } = fakeService();
    const conv = { id: 'c-2', protection: 'device' as const, deviceKeyId: 'not-yet' };
    const before = { locked: { 'c-2': true }, conversations: [conv] } as unknown as Parameters<typeof openableNow>[0];
    expect(openableNow(before, 'c-2')).toBe(false);
    const deviceKey = await enable({ credentials: passkey.container, api: service });
    const after = { locked: { 'c-2': true }, conversations: [{ ...conv, deviceKeyId: deviceKey.id }] } as unknown as Parameters<typeof openableNow>[0];
    expect(openableNow(after, 'c-2')).toBe(true);
    // Already open here: nothing to read again.
    expect(openableNow({ ...after, locked: { 'c-2': false } }, 'c-2')).toBe(false);
  });
});
