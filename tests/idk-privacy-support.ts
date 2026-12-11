// A software passkey for tests: real ES256 or Ed25519 keys made per run, the WebAuthn byte formats
// built by hand (a tiny CBOR writer), no network and no browser. Nothing here is a real credential.
import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign, webcrypto, type KeyObject } from 'node:crypto';

type CryptoKey = webcrypto.CryptoKey;

type Cbor = number | string | Buffer | Cbor[] | Map<Cbor, Cbor>;

function head(major: number, length: number): Buffer {
  if (length < 24) return Buffer.from([(major << 5) | length]);
  if (length < 256) return Buffer.from([(major << 5) | 24, length]);
  if (length < 65536) {
    const b = Buffer.alloc(3);
    b[0] = (major << 5) | 25;
    b.writeUInt16BE(length, 1);
    return b;
  }
  const b = Buffer.alloc(5);
  b[0] = (major << 5) | 26;
  b.writeUInt32BE(length, 1);
  return b;
}

export function cbor(value: Cbor): Buffer {
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === 'string') {
    const bytes = Buffer.from(value, 'utf8');
    return Buffer.concat([head(3, bytes.length), bytes]);
  }
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  if (Array.isArray(value)) return Buffer.concat([head(4, value.length), ...value.map(cbor)]);
  const parts: Buffer[] = [head(5, value.size)];
  for (const [k, v] of value) parts.push(cbor(k), cbor(v));
  return Buffer.concat(parts);
}

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest();
const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');

export class FakePasskey {
  readonly credentialId = randomBytes(32);
  readonly #private: KeyObject;
  readonly cose: Buffer;
  counter = 0;
  /** Flags to send: user present and verified by default. */
  flags = 0x05;

  constructor(readonly algorithm: 'ES256' | 'EdDSA' = 'ES256', readonly rpId = 'idk.example.test', readonly origin = 'https://idk.example.test') {
    if (algorithm === 'ES256') {
      const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
      this.#private = privateKey;
      const jwk = publicKey.export({ format: 'jwk' });
      this.cose = cbor(new Map<Cbor, Cbor>([[1, 2], [3, -7], [-1, 1],
        [-2, Buffer.from(jwk.x ?? '', 'base64url')], [-3, Buffer.from(jwk.y ?? '', 'base64url')]]));
    } else {
      const { privateKey, publicKey } = generateKeyPairSync('ed25519');
      this.#private = createPrivateKey(privateKey.export({ format: 'pem', type: 'pkcs8' }));
      const jwk = publicKey.export({ format: 'jwk' });
      this.cose = cbor(new Map<Cbor, Cbor>([[1, 1], [3, -8], [-1, 6], [-2, Buffer.from(jwk.x ?? '', 'base64url')]]));
    }
  }

  #authData(withCredential: boolean, rpId = this.rpId): Buffer {
    this.counter += 1;
    const count = Buffer.alloc(4);
    count.writeUInt32BE(this.counter);
    const flags = this.flags | (withCredential ? 0x40 : 0);
    const base = Buffer.concat([sha256(Buffer.from(rpId, 'utf8')), Buffer.from([flags]), count]);
    if (!withCredential) return base;
    const idLength = Buffer.alloc(2);
    idLength.writeUInt16BE(this.credentialId.length);
    return Buffer.concat([base, Buffer.alloc(16), idLength, this.credentialId, this.cose]);
  }

  #clientData(type: string, challenge: string, origin = this.origin): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }), 'utf8');
  }

  /** What navigator.credentials.create() would give the page, encoded for the service. */
  register(challenge: string, options: { origin?: string; rpId?: string; type?: string } = {}) {
    const clientDataJSON = this.#clientData(options.type ?? 'webauthn.create', challenge, options.origin);
    const attestationObject = cbor(new Map<Cbor, Cbor>([['fmt', 'none'], ['attStmt', new Map()], ['authData', this.#authData(true, options.rpId)]]));
    return { credentialId: b64url(this.credentialId), clientDataJSON: b64url(clientDataJSON), attestationObject: b64url(attestationObject), prf: true as const };
  }

  /** What navigator.credentials.get() would give the page, encoded for the service. */
  assert(challenge: string, options: { origin?: string; rpId?: string; tamper?: boolean } = {}) {
    const clientDataJSON = this.#clientData('webauthn.get', challenge, options.origin);
    const authenticatorData = this.#authData(false, options.rpId);
    const signed = Buffer.concat([authenticatorData, sha256(clientDataJSON)]);
    const signature = this.algorithm === 'ES256' ? sign('sha256', signed, this.#private) : sign(null, signed, this.#private);
    if (options.tamper === true) signature[signature.length - 1] = (signature[signature.length - 1] ?? 0) ^ 0xff;
    return {
      credentialId: b64url(this.credentialId), clientDataJSON: b64url(clientDataJSON),
      authenticatorData: b64url(authenticatorData), signature: b64url(signature),
    };
  }
}

/**
 * What a browser's device envelope looks like to the service: version 1, a nonce, ciphertext and a
 * tag. Made here with a random key the service never sees, standing in for the passkey's key.
 */
export async function clientSeal(text: string, key: CryptoKey): Promise<string> {
  const iv = randomBytes(12);
  const sealed = new Uint8Array(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text)));
  return Buffer.concat([Buffer.from([1]), iv, sealed]).toString('base64');
}

export const clientKey = (): Promise<CryptoKey> =>
  webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
