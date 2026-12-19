import { createHash, createPublicKey, timingSafeEqual, verify, type KeyObject } from 'node:crypto';

/**
 * The server's half of the two WebAuthn ceremonies device protection uses (registration and
 * assertion), with no dependency: a small CBOR reader and `node:crypto`. ES256 and EdDSA only.
 *
 * What this proves, and what it does not: that a passkey the person holds answered a challenge idk
 * issued, for this site. It does NOT see, check or need the PRF output that becomes the person's
 * encryption key: that is derived in the browser and never sent. Attestation is not relied on (the
 * client asks for none): idk makes no claim about which authenticator model holds the passkey.
 */

export class WebAuthnRefused extends Error {
  constructor(readonly code: string) {
    super(`The passkey response was refused (${code}).`);
    this.name = 'WebAuthnRefused';
  }
}

const refuse = (code: string): never => {
  throw new WebAuthnRefused(code);
};

export const base64url = {
  encode: (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url'),
  decode: (text: string): Buffer => {
    if (!/^[A-Za-z0-9_-]*$/.test(text)) refuse('malformed');
    return Buffer.from(text, 'base64url');
  },
};

// ------------------------------------------------------------------ CBOR (RFC 8949), the subset WebAuthn uses

export type Cbor = number | bigint | string | Buffer | boolean | null | undefined | Cbor[] | Map<Cbor, Cbor>;

/** Reads one CBOR item at `at`. Returns it and where it ended. Indefinite lengths and tags are refused. */
export function readCbor(bytes: Buffer, at = 0, depth = 0): { value: Cbor; end: number } {
  if (depth > 16) refuse('malformed');
  if (at >= bytes.length) refuse('malformed');
  const initial = bytes[at] ?? 0;
  const major = initial >> 5;
  const info = initial & 0x1f;
  let offset = at + 1;
  const need = (n: number) => {
    if (offset + n > bytes.length) refuse('malformed');
  };
  let length: number;
  if (info < 24) length = info;
  else if (info === 24) { need(1); length = bytes.readUInt8(offset); offset += 1; }
  else if (info === 25) { need(2); length = bytes.readUInt16BE(offset); offset += 2; }
  else if (info === 26) { need(4); length = bytes.readUInt32BE(offset); offset += 4; }
  else if (info === 27) {
    need(8);
    const big = bytes.readBigUInt64BE(offset);
    offset += 8;
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) refuse('malformed');
    length = Number(big);
  } else return refuse('malformed');

  switch (major) {
    case 0: return { value: length, end: offset };
    case 1: return { value: -1 - length, end: offset };
    case 2: need(length); return { value: Buffer.from(bytes.subarray(offset, offset + length)), end: offset + length };
    case 3: {
      need(length);
      // Text that is not UTF-8 is a malformed message, refused as one, not a fault in the service.
      let text: string;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(offset, offset + length));
      } catch {
        return refuse('malformed');
      }
      return { value: text, end: offset + length };
    }
    case 4: {
      const items: Cbor[] = [];
      for (let i = 0; i < length; i += 1) {
        const item = readCbor(bytes, offset, depth + 1);
        items.push(item.value);
        offset = item.end;
      }
      return { value: items, end: offset };
    }
    case 5: {
      const map = new Map<Cbor, Cbor>();
      for (let i = 0; i < length; i += 1) {
        const key = readCbor(bytes, offset, depth + 1);
        const value = readCbor(bytes, key.end, depth + 1);
        map.set(key.value, value.value);
        offset = value.end;
      }
      return { value: map, end: offset };
    }
    case 7:
      if (info === 20) return { value: false, end: offset };
      if (info === 21) return { value: true, end: offset };
      if (info === 22) return { value: null, end: offset };
      if (info === 23) return { value: undefined, end: offset };
      return refuse('malformed');
    default:
      return refuse('malformed');
  }
}

// ------------------------------------------------------------------ authenticator data

const FLAG_UP = 0x01;
const FLAG_UV = 0x04;
const FLAG_AT = 0x40;

export interface AuthenticatorData {
  readonly rpIdHash: Buffer;
  readonly userPresent: boolean;
  readonly userVerified: boolean;
  readonly signCount: number;
  readonly credential?: { readonly id: Buffer; readonly publicKey: Buffer };
}

export function parseAuthenticatorData(bytes: Buffer): AuthenticatorData {
  if (bytes.length < 37) refuse('malformed');
  const flags = bytes[32] ?? 0;
  const out = {
    rpIdHash: bytes.subarray(0, 32),
    userPresent: (flags & FLAG_UP) !== 0,
    userVerified: (flags & FLAG_UV) !== 0,
    signCount: bytes.readUInt32BE(33),
  };
  if ((flags & FLAG_AT) === 0) return out;
  if (bytes.length < 55) refuse('malformed');
  const idLength = bytes.readUInt16BE(53);
  const idEnd = 55 + idLength;
  if (bytes.length < idEnd + 1) refuse('malformed');
  const key = readCbor(bytes, idEnd);
  return { ...out, credential: { id: Buffer.from(bytes.subarray(55, idEnd)), publicKey: Buffer.from(bytes.subarray(idEnd, key.end)) } };
}

// ------------------------------------------------------------------ COSE keys

export const ES256 = -7;
export const EDDSA = -8;

/** The COSE key as a Node key object, with its algorithm. Only P-256/ES256 and Ed25519/EdDSA. */
export function coseKey(cose: Buffer): { key: KeyObject; algorithm: typeof ES256 | typeof EDDSA } {
  const { value } = readCbor(cose);
  if (!(value instanceof Map)) return refuse('unsupported_key');
  const kty = value.get(1);
  const alg = value.get(3);
  const crv = value.get(-1);
  const x = value.get(-2);
  try {
    if (kty === 2 && alg === ES256 && crv === 1) {
      const y = value.get(-3);
      if (!Buffer.isBuffer(x) || !Buffer.isBuffer(y) || x.length !== 32 || y.length !== 32) return refuse('unsupported_key');
      return { key: createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: x.toString('base64url'), y: y.toString('base64url') }, format: 'jwk' }), algorithm: ES256 };
    }
    if (kty === 1 && alg === EDDSA && crv === 6) {
      if (!Buffer.isBuffer(x) || x.length !== 32) return refuse('unsupported_key');
      return { key: createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: x.toString('base64url') }, format: 'jwk' }), algorithm: EDDSA };
    }
  } catch (error) {
    if (error instanceof WebAuthnRefused) throw error;
    return refuse('unsupported_key');
  }
  return refuse('unsupported_key');
}

// ------------------------------------------------------------------ the ceremonies

export interface Expected {
  /** The challenge idk issued, raw bytes. */
  readonly challenge: Uint8Array;
  /** The page's origin, e.g. https://idk.favor.church. */
  readonly origin: string;
  /** The relying party id, the origin's host. */
  readonly rpId: string;
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && timingSafeEqual(a, b);
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest();

function checkClientData(clientDataJSON: Buffer, type: 'webauthn.create' | 'webauthn.get', expected: Expected): void {
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(clientDataJSON));
  } catch {
    return refuse('malformed');
  }
  if (typeof data !== 'object' || data === null) return refuse('malformed');
  const { type: seenType, challenge, origin, crossOrigin } = data as Record<string, unknown>;
  if (seenType !== type) refuse('wrong_type');
  if (typeof challenge !== 'string' || !sameBytes(base64url.decode(challenge), expected.challenge)) refuse('wrong_challenge');
  if (origin !== expected.origin) refuse('wrong_origin');
  if (crossOrigin === true) refuse('cross_origin');
}

function checkAuthenticator(auth: AuthenticatorData, expected: Expected): void {
  if (!sameBytes(auth.rpIdHash, sha256(Buffer.from(expected.rpId, 'utf8')))) refuse('wrong_rp');
  if (!auth.userPresent) refuse('user_not_present');
}

export interface Registered {
  readonly credentialId: Buffer;
  /** The COSE public key, as registered. */
  readonly publicKey: Buffer;
  readonly algorithm: typeof ES256 | typeof EDDSA;
  readonly signCount: number;
  readonly userVerified: boolean;
}

/** Checks a registration (navigator.credentials.create) against what idk issued. */
export function verifyRegistration(input: { clientDataJSON: Buffer; attestationObject: Buffer }, expected: Expected): Registered {
  checkClientData(input.clientDataJSON, 'webauthn.create', expected);
  const { value } = readCbor(input.attestationObject);
  if (!(value instanceof Map)) return refuse('malformed');
  const authData = value.get('authData');
  if (!Buffer.isBuffer(authData)) return refuse('malformed');
  const auth = parseAuthenticatorData(authData);
  checkAuthenticator(auth, expected);
  if (auth.credential === undefined) return refuse('no_credential');
  const { algorithm } = coseKey(auth.credential.publicKey);
  return {
    credentialId: auth.credential.id,
    publicKey: auth.credential.publicKey,
    algorithm,
    signCount: auth.signCount,
    userVerified: auth.userVerified,
  };
}

/** Checks an assertion (navigator.credentials.get) with the stored public key. */
export function verifyAssertion(
  input: { clientDataJSON: Buffer; authenticatorData: Buffer; signature: Buffer },
  stored: { publicKey: Buffer; signCount: number },
  expected: Expected,
): { signCount: number; userVerified: boolean } {
  checkClientData(input.clientDataJSON, 'webauthn.get', expected);
  const auth = parseAuthenticatorData(input.authenticatorData);
  checkAuthenticator(auth, expected);
  const { key, algorithm } = coseKey(stored.publicKey);
  const signed = Buffer.concat([input.authenticatorData, sha256(input.clientDataJSON)]);
  const ok = algorithm === ES256
    ? verify('sha256', signed, { key, dsaEncoding: 'der' }, input.signature)
    : verify(null, signed, key, input.signature);
  if (!ok) refuse('bad_signature');
  // A counter that goes backwards means a copied authenticator. Zero means it keeps none, but only
  // an authenticator that has always answered zero keeps none: one that counted before and now
  // answers zero has gone backwards too, and taking that zero would turn the check off for good.
  if (stored.signCount !== 0 && auth.signCount <= stored.signCount) refuse('counter');
  return { signCount: auth.signCount, userVerified: auth.userVerified };
}
