import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  AesGcmEnvelopeCipher,
  keyringFromEnvironment,
  type EnvironmentKeyring,
} from '../src/adapters/crypto/aes-gcm-envelope.js';
import { EncryptionRefusedError, type Envelope, type FieldBinding } from '../src/ports/idk/encryption.js';

// Synthetic keys and records only. Nothing here is a real key, person or message.
const key = (): Uint8Array => new Uint8Array(randomBytes(32));
const keyring = (environment: string, keys: Record<string, Uint8Array>, activeKeyId: string): EnvironmentKeyring => ({
  environment,
  activeKeyId,
  keys: new Map(Object.entries(keys)),
});
const text = (value: string): Uint8Array => new TextEncoder().encode(value);
const read = (value: Uint8Array): string => new TextDecoder().decode(value);

const alicesMessage: FieldBinding = {
  table: 'messages',
  column: 'body',
  ownerId: 'synthetic-alice',
  recordId: '00000000-0000-4000-8000-000000000001',
};

async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof EncryptionRefusedError) return error.refusal;
    throw error;
  }
  throw new Error('expected the value to be refused');
}

function flip(bytes: Uint8Array, at: number): Uint8Array {
  const copy = new Uint8Array(bytes);
  copy[at] = (copy[at] ?? 0) ^ 0x01;
  return copy;
}

describe('envelope encryption of private fields (privacy audit, option B)', () => {
  it('opens what it sealed, and the stored bytes do not contain the plaintext', async () => {
    const cipher = new AesGcmEnvelopeCipher(keyring('preview', { 'preview-2026a': key() }, 'preview-2026a'));
    const secret = 'Synthetic: I need leave for a family matter next week.';
    const sealed = await cipher.seal(text(secret), alicesMessage);

    expect(read(await cipher.open(sealed, alicesMessage))).toBe(secret);
    expect(Buffer.from(sealed.body).includes(Buffer.from('family matter'))).toBe(false);
    expect(Buffer.from(sealed.header).includes(Buffer.from('family matter'))).toBe(false);
    expect(cipher.keyIdOf(sealed.header)).toBe('preview-2026a');
  });

  it('uses a fresh data key and nonce for every value, so equal plaintexts do not look equal', async () => {
    const cipher = new AesGcmEnvelopeCipher(keyring('preview', { k1: key() }, 'k1'));
    const first = await cipher.seal(text('same words'), alicesMessage);
    const second = await cipher.seal(text('same words'), alicesMessage);
    expect(Buffer.from(first.body).equals(Buffer.from(second.body))).toBe(false);
    expect(Buffer.from(first.header).equals(Buffer.from(second.header))).toBe(false);
  });

  it('refuses a tampered body or header instead of returning altered text', async () => {
    const cipher = new AesGcmEnvelopeCipher(keyring('preview', { k1: key() }, 'k1'));
    const sealed = await cipher.seal(text('Synthetic request details'), alicesMessage);

    const lastBodyByte = sealed.body.length - 1;
    expect(await refusal(cipher.open({ ...sealed, body: flip(sealed.body, lastBodyByte) }, alicesMessage))).toBe(
      'unauthentic',
    );
    const lastHeaderByte = sealed.header.length - 1;
    expect(
      await refusal(cipher.open({ ...sealed, header: flip(sealed.header, lastHeaderByte) }, alicesMessage)),
    ).toBe('unauthentic');
    expect(await refusal(cipher.open({ ...sealed, body: sealed.body.subarray(0, 10) }, alicesMessage))).toBe(
      'malformed',
    );
  });

  it('refuses a value presented for another owner, record, column or table', async () => {
    const cipher = new AesGcmEnvelopeCipher(keyring('preview', { k1: key() }, 'k1'));
    const sealed = await cipher.seal(text('Synthetic private question'), alicesMessage);

    // A database administrator moving a row to themselves, or copying a value into another row,
    // gets nothing the application will open.
    for (const moved of [
      { ...alicesMessage, ownerId: 'synthetic-mallory' },
      { ...alicesMessage, recordId: '00000000-0000-4000-8000-000000000002' },
      { ...alicesMessage, column: 'detail' },
      { ...alicesMessage, table: 'conversations', column: 'title' },
    ]) {
      expect(await refusal(cipher.open(sealed, moved))).toBe('unauthentic');
    }
  });

  it('refuses to pair one record\'s header with another record\'s body', async () => {
    const cipher = new AesGcmEnvelopeCipher(keyring('preview', { k1: key() }, 'k1'));
    const first = await cipher.seal(text('first'), alicesMessage);
    const second = await cipher.seal(text('second'), alicesMessage);
    const swapped: Envelope = { header: first.header, body: second.body };
    expect(await refusal(cipher.open(swapped, alicesMessage))).toBe('unauthentic');
  });

  it('refuses a value sealed in another environment, even under a key with the same id', async () => {
    const production = new AesGcmEnvelopeCipher(keyring('production', { k1: key() }, 'k1'));
    const preview = new AesGcmEnvelopeCipher(keyring('preview', { k1: key() }, 'k1'));
    const sealed = await production.seal(text('Synthetic production text'), alicesMessage);

    expect(await refusal(preview.open(sealed, alicesMessage))).toBe('wrong-environment');
    expect(await refusal(preview.rewrap(sealed.header, alicesMessage))).toBe('wrong-environment');

    // Relabelling the header as preview does not help, even if someone wrongly reused the same key
    // bytes in both environments: the environment is part of what each layer authenticates.
    const reused = key();
    const productionReused = new AesGcmEnvelopeCipher(keyring('production', { k1: reused }, 'k1'));
    const previewReused = new AesGcmEnvelopeCipher(keyring('preview', { k1: reused }, 'k1'));
    const victim = await productionReused.seal(text('Synthetic production text'), alicesMessage);
    const asPreview = Buffer.from('preview', 'utf8');
    const forged = new Uint8Array(
      Buffer.concat([
        Buffer.from([1, asPreview.length]),
        asPreview,
        Buffer.from(victim.header.subarray(2 + 'production'.length)),
      ]),
    );
    expect(previewReused.keyIdOf(forged)).toBe('k1');
    expect(await refusal(previewReused.open({ header: forged, body: victim.body }, alicesMessage))).toBe(
      'unauthentic',
    );
  });

  it('rotates by key id: rewraps headers only, and old keys can then be retired', async () => {
    const old = key();
    const next = key();
    const before = new AesGcmEnvelopeCipher(keyring('preview', { 'k-2026a': old }, 'k-2026a'));
    const sealed = await before.seal(text('Synthetic attachment bytes'), alicesMessage);

    const during = new AesGcmEnvelopeCipher(keyring('preview', { 'k-2026a': old, 'k-2026b': next }, 'k-2026b'));
    expect(read(await during.open(sealed, alicesMessage))).toBe('Synthetic attachment bytes');
    const rewrapped = await during.rewrap(sealed.header, alicesMessage);
    expect(during.keyIdOf(rewrapped)).toBe('k-2026b');

    const after = new AesGcmEnvelopeCipher(keyring('preview', { 'k-2026b': next }, 'k-2026b'));
    // The body, which for an attachment is the stored object, is not rewritten.
    expect(read(await after.open({ header: rewrapped, body: sealed.body }, alicesMessage))).toBe(
      'Synthetic attachment bytes',
    );
    // A header nobody rewrapped is refused by name once its key is gone, never silently.
    expect(await refusal(after.open(sealed, alicesMessage))).toBe('unknown-key');
  });

  it('makes every copy of a body unreadable once its header is destroyed', async () => {
    const cipher = new AesGcmEnvelopeCipher(keyring('preview', { k1: key() }, 'k1'));
    const sealed = await cipher.seal(text('Synthetic expired file'), alicesMessage);
    const otherHeader = (await cipher.seal(text('unrelated'), alicesMessage)).header;
    // A backup or cache that kept the body but not this header holds nothing readable.
    expect(await refusal(cipher.open({ header: otherHeader, body: sealed.body }, alicesMessage))).toBe('unauthentic');
  });

  it('reads IDK_DATA_KEYS by name and refuses malformed ones without echoing them', () => {
    const material = Buffer.from(key()).toString('base64');
    const keys = (value: unknown) => ({ IDK_DATA_KEYS: JSON.stringify(value) });
    const ring = keyringFromEnvironment(keys({ activeKeyId: 'k-2026a', keys: { 'k-2026a': material } }), 'preview');
    expect(ring.environment).toBe('preview');
    expect(ring.activeKeyId).toBe('k-2026a');
    expect([...ring.keys.keys()]).toEqual(['k-2026a']);

    const short = Buffer.from(randomBytes(16)).toString('base64');
    for (const env of [
      {},
      { IDK_DATA_KEYS: '' },
      { IDK_DATA_KEYS: `k1:${material}` },
      keys([material]),
      keys({ keys: { k1: material } }),
      keys({ activeKeyId: 'k1' }),
      keys({ activeKeyId: 'k1', keys: { k1: short } }),
      keys({ activeKeyId: 'k1', keys: { k1: `${material}!` } }),
      keys({ activeKeyId: 'k2', keys: { k1: material } }),
      keys({ activeKeyId: 'Bad Id', keys: { 'Bad Id': material } }),
      keys({ activeKeyId: 'k1', keys: { k1: material, 'Bad Id': material } }),
    ]) {
      let message = '';
      try {
        keyringFromEnvironment(env, 'preview');
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).not.toBe('');
      expect(message).not.toContain(material);
      expect(message).not.toContain(short);
    }
  });
});
