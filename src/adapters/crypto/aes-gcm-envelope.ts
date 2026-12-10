import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import {
  EncryptionRefusedError,
  type Envelope,
  type FieldBinding,
  type FieldCipher,
} from '../../ports/idk/encryption.js';

/**
 * AES-256-GCM envelope encryption with Node's `crypto` (privacy audit, option B). A proof: not
 * wired into any service.
 *
 * Header: version (1) | environment length (1) | environment | key id length (1) | key id |
 *         wrap nonce (12) | wrap tag (16) | wrapped data key (32)
 * Body:   version (1) | nonce (12) | tag (16) | ciphertext
 *
 * The wrap is authenticated against the environment, the key id and the binding; the body against
 * the environment and the binding. The body does not depend on the key id, so a rotation rewraps
 * the header and leaves the body, and any stored object, untouched.
 */
const VERSION = 1;
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;

export interface EnvironmentKeyring {
  /** `preview`, `production` or `test`. Never shared between environments. */
  readonly environment: string;
  /** The key that wraps new data keys. */
  readonly activeKeyId: string;
  /** Every key still able to unwrap: the active one and any not yet rotated away. */
  readonly keys: ReadonlyMap<string, Uint8Array>;
}

/**
 * Reads `IDK_ENCRYPTION_KEYS` (`id:base64,id:base64`) and `IDK_ENCRYPTION_ACTIVE_KEY`. Errors name
 * the problem and never the key material.
 */
export function keyringFromEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  environment: string,
): EnvironmentKeyring {
  const listed = env.IDK_ENCRYPTION_KEYS?.trim() ?? '';
  const activeKeyId = env.IDK_ENCRYPTION_ACTIVE_KEY?.trim() ?? '';
  if (listed === '' || activeKeyId === '') {
    throw new Error('IDK_ENCRYPTION_KEYS and IDK_ENCRYPTION_ACTIVE_KEY are both required.');
  }
  const keys = new Map<string, Uint8Array>();
  for (const entry of listed.split(',')) {
    const separator = entry.indexOf(':');
    const id = separator < 0 ? '' : entry.slice(0, separator).trim();
    if (!NAME.test(id)) throw new Error('An encryption key id is missing or malformed.');
    if (keys.has(id)) throw new Error(`Encryption key id ${id} is listed twice.`);
    const material = Buffer.from(entry.slice(separator + 1).trim(), 'base64');
    if (material.length !== KEY_BYTES) throw new Error(`Encryption key ${id} is not 32 bytes.`);
    keys.set(id, new Uint8Array(material));
  }
  return new AesGcmEnvelopeCipher({ environment, activeKeyId, keys }).keyring;
}

export class AesGcmEnvelopeCipher implements FieldCipher {
  readonly environment: string;
  readonly keyring: EnvironmentKeyring;

  constructor(keyring: EnvironmentKeyring) {
    if (!NAME.test(keyring.environment)) throw new Error('The environment name is malformed.');
    for (const [id, key] of keyring.keys) {
      if (!NAME.test(id)) throw new Error('An encryption key id is malformed.');
      if (key.length !== KEY_BYTES) throw new Error(`Encryption key ${id} is not 32 bytes.`);
    }
    if (!keyring.keys.has(keyring.activeKeyId)) {
      throw new Error('The active encryption key is not in the keyring.');
    }
    this.environment = keyring.environment;
    this.keyring = keyring;
  }

  seal(plaintext: Uint8Array, binding: FieldBinding): Promise<Envelope> {
    const dataKey = randomBytes(KEY_BYTES);
    try {
      const body = encryptBody(dataKey, plaintext, this.bodyContext(binding));
      const header = this.wrap(dataKey, this.keyring.activeKeyId, binding);
      return Promise.resolve({ header, body });
    } finally {
      dataKey.fill(0);
    }
  }

  open(envelope: Envelope, binding: FieldBinding): Promise<Uint8Array> {
    try {
      const dataKey = this.unwrap(envelope.header, binding);
      try {
        return Promise.resolve(decryptBody(dataKey, envelope.body, this.bodyContext(binding)));
      } finally {
        dataKey.fill(0);
      }
    } catch (error) {
      return Promise.reject(error);
    }
  }

  rewrap(header: Uint8Array, binding: FieldBinding): Promise<Uint8Array> {
    try {
      const dataKey = this.unwrap(header, binding);
      try {
        return Promise.resolve(this.wrap(dataKey, this.keyring.activeKeyId, binding));
      } finally {
        dataKey.fill(0);
      }
    } catch (error) {
      return Promise.reject(error);
    }
  }

  keyIdOf(header: Uint8Array): string {
    return parseHeader(header).keyId;
  }

  private wrap(dataKey: Uint8Array, keyId: string, binding: FieldBinding): Uint8Array {
    const kek = this.keyring.keys.get(keyId);
    if (kek === undefined) throw new EncryptionRefusedError('unknown-key');
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv('aes-256-gcm', kek, nonce, { authTagLength: TAG_BYTES });
    cipher.setAAD(this.wrapContext(keyId, binding));
    const wrapped = Buffer.concat([cipher.update(dataKey), cipher.final()]);
    const environment = Buffer.from(this.environment, 'utf8');
    const id = Buffer.from(keyId, 'utf8');
    return new Uint8Array(
      Buffer.concat([
        Buffer.from([VERSION, environment.length]),
        environment,
        Buffer.from([id.length]),
        id,
        nonce,
        cipher.getAuthTag(),
        wrapped,
      ]),
    );
  }

  private unwrap(header: Uint8Array, binding: FieldBinding): Buffer {
    const parsed = parseHeader(header);
    if (parsed.environment !== this.environment) throw new EncryptionRefusedError('wrong-environment');
    const kek = this.keyring.keys.get(parsed.keyId);
    if (kek === undefined) throw new EncryptionRefusedError('unknown-key');
    const decipher = createDecipheriv('aes-256-gcm', kek, parsed.nonce, { authTagLength: TAG_BYTES });
    decipher.setAAD(this.wrapContext(parsed.keyId, binding));
    decipher.setAuthTag(parsed.tag);
    try {
      return Buffer.concat([decipher.update(parsed.wrapped), decipher.final()]);
    } catch {
      throw new EncryptionRefusedError('unauthentic');
    }
  }

  private wrapContext(keyId: string, binding: FieldBinding): Buffer {
    return context(['idk-data-key', String(VERSION), this.environment, keyId, ...bindingParts(binding)]);
  }

  private bodyContext(binding: FieldBinding): Buffer {
    return context(['idk-field', String(VERSION), this.environment, ...bindingParts(binding)]);
  }
}

function bindingParts(binding: FieldBinding): string[] {
  for (const part of [binding.table, binding.column, binding.ownerId, binding.recordId]) {
    if (part === '') throw new Error('Every part of a field binding is required.');
  }
  return [binding.table, binding.column, binding.ownerId, binding.recordId];
}

/** Length-prefixed, so no two different bindings can encode to the same bytes. */
function context(parts: readonly string[]): Buffer {
  return Buffer.concat(
    parts.map((part) => {
      const bytes = Buffer.from(part, 'utf8');
      const length = Buffer.alloc(4);
      length.writeUInt32BE(bytes.length);
      return Buffer.concat([length, bytes]);
    }),
  );
}

function encryptBody(dataKey: Uint8Array, plaintext: Uint8Array, aad: Buffer): Uint8Array {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', dataKey, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return new Uint8Array(Buffer.concat([Buffer.from([VERSION]), nonce, cipher.getAuthTag(), ciphertext]));
}

function decryptBody(dataKey: Uint8Array, body: Uint8Array, aad: Buffer): Uint8Array {
  if (body.length < 1 + NONCE_BYTES + TAG_BYTES || body[0] !== VERSION) {
    throw new EncryptionRefusedError('malformed');
  }
  const bytes = Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  const nonce = bytes.subarray(1, 1 + NONCE_BYTES);
  const tag = bytes.subarray(1 + NONCE_BYTES, 1 + NONCE_BYTES + TAG_BYTES);
  const decipher = createDecipheriv('aes-256-gcm', dataKey, nonce, { authTagLength: TAG_BYTES });
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  try {
    return new Uint8Array(
      Buffer.concat([decipher.update(bytes.subarray(1 + NONCE_BYTES + TAG_BYTES)), decipher.final()]),
    );
  } catch {
    throw new EncryptionRefusedError('unauthentic');
  }
}

interface ParsedHeader {
  readonly environment: string;
  readonly keyId: string;
  readonly nonce: Buffer;
  readonly tag: Buffer;
  readonly wrapped: Buffer;
}

function parseHeader(header: Uint8Array): ParsedHeader {
  const bytes = Buffer.from(header.buffer, header.byteOffset, header.byteLength);
  if (bytes.length < 3 || bytes[0] !== VERSION) throw new EncryptionRefusedError('malformed');
  const environmentLength = bytes[1] ?? 0;
  const idAt = 2 + environmentLength;
  const idLength = bytes[idAt] ?? 0;
  const nonceAt = idAt + 1 + idLength;
  const expected = nonceAt + NONCE_BYTES + TAG_BYTES + KEY_BYTES;
  if (environmentLength === 0 || idLength === 0 || bytes.length !== expected) {
    throw new EncryptionRefusedError('malformed');
  }
  return {
    environment: bytes.subarray(2, idAt).toString('utf8'),
    keyId: bytes.subarray(idAt + 1, nonceAt).toString('utf8'),
    nonce: bytes.subarray(nonceAt, nonceAt + NONCE_BYTES),
    tag: bytes.subarray(nonceAt + NONCE_BYTES, nonceAt + NONCE_BYTES + TAG_BYTES),
    wrapped: bytes.subarray(nonceAt + NONCE_BYTES + TAG_BYTES),
  };
}
