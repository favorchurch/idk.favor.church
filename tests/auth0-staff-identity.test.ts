import { exportSPKI, generateKeyPair, SignJWT } from 'jose';
import type { CryptoKey, JWTPayload } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  auth0Issuer,
  createAuth0StaffIdentityVerifier,
  createRemoteSigningKeyResolver,
  ROCK_CLAIMS,
  SigningKeyNotFoundError,
} from '../src/adapters/auth0/index.js';
import type { Auth0VerifierOptions, SigningKeyResolver } from '../src/adapters/auth0/index.js';
import type { IdentityRefusalReason, StaffIdentityResult } from '../src/ports/staff-identity.js';

// Everything here is invented: a made-up tenant, audience, subject and Rock
// person ID. Keys are generated per run. No token ever leaves this process.
const DOMAIN = 'tenant.example.test';
const ISSUER = `https://${DOMAIN}/`;
const AUDIENCE = 'https://api.example.test';
const KEY_ID = 'test-key-1';
const SUBJECT = 'auth0|synthetic-subject-0001';
const ROCK_PERSON_ID = 424242;
const NOW = new Date('2026-12-01T12:00:00Z');
const nowSeconds = Math.floor(NOW.getTime() / 1000);

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

let tenantKeys: { publicKey: CryptoKey; privateKey: CryptoKey };
let otherKeys: { publicKey: CryptoKey; privateKey: CryptoKey };

beforeAll(async () => {
  tenantKeys = await generateKeyPair('RS256');
  otherKeys = await generateKeyPair('RS256');
});

function validClaims(): JWTPayload {
  return {
    iss: ISSUER,
    aud: AUDIENCE,
    sub: SUBJECT,
    iat: nowSeconds - 60,
    nbf: nowSeconds - 60,
    exp: nowSeconds + 3600,
    [ROCK_CLAIMS.personId]: ROCK_PERSON_ID,
    [ROCK_CLAIMS.personFound]: true,
    [ROCK_CLAIMS.accountStatus]: 'active',
    [ROCK_CLAIMS.source]: 'preview',
  };
}

/** Builds a token from the valid claims, with some replaced or (when undefined) removed. */
function claimsWith(overrides: Record<string, unknown>): JWTPayload {
  const merged: Record<string, unknown> = { ...validClaims(), ...overrides };
  return Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== undefined)) as JWTPayload;
}

async function signed(claims: JWTPayload, key: CryptoKey = tenantKeys.privateKey): Promise<string> {
  return new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: KEY_ID }).sign(key);
}

/** A key resolver that never touches a network. It counts how often it was asked. */
function staticKeys(publicKey: CryptoKey): SigningKeyResolver & { calls: number } {
  const resolver = Object.assign(
    async () => {
      resolver.calls += 1;
      return publicKey;
    },
    { calls: 0 },
  );
  return resolver;
}

function verifierWith(overrides: Partial<Auth0VerifierOptions> = {}) {
  const signingKeys = staticKeys(tenantKeys.publicKey);
  const verifier = createAuth0StaffIdentityVerifier({
    domain: DOMAIN,
    audience: AUDIENCE,
    expectedRockSource: 'preview',
    signingKeys,
    now: () => NOW,
    ...overrides,
  });
  return { verifier, signingKeys };
}

function expectRefusal(result: StaffIdentityResult, reason: IdentityRefusalReason, token?: string) {
  expect(result).toEqual({ ok: false, refusal: { reason } });
  if (token !== undefined) {
    expect(JSON.stringify(result)).not.toContain(token);
  }
}

describe('verifying a staff sign-in token', () => {
  it('identifies the Rock person behind a valid token', async () => {
    const { verifier } = verifierWith();
    const token = await signed(validClaims());

    const result = await verifier.verify(token);

    expect(result).toEqual({
      ok: true,
      identity: {
        rockPersonId: String(ROCK_PERSON_ID),
        subject: SUBJECT,
        expiresAt: new Date((nowSeconds + 3600) * 1000),
      },
    });
  });

  it('returns nothing about the person beyond who they are', async () => {
    const { verifier } = verifierWith();
    const token = await signed({ ...validClaims(), email: 'someone@example.test', name: 'Synthetic Person' });

    const result = await verifier.verify(token);

    expect(result.ok && Object.keys(result.identity).sort()).toEqual(['expiresAt', 'rockPersonId', 'subject']);
  });

  it('refuses a token issued for another audience', async () => {
    const { verifier } = verifierWith();
    const token = await signed(claimsWith({ aud: 'https://other-api.example.test' }));

    expectRefusal(await verifier.verify(token), 'wrong-audience', token);
  });

  it('accepts a token whose audience list includes this API, and refuses one that only looks similar', async () => {
    const { verifier } = verifierWith();
    const included = await signed(claimsWith({ aud: ['https://other-api.example.test', AUDIENCE] }));
    const lookalike = await signed(claimsWith({ aud: `${AUDIENCE}/` }));

    expect((await verifier.verify(included)).ok).toBe(true);
    expectRefusal(await verifier.verify(lookalike), 'wrong-audience');
  });

  it('refuses a token from another tenant, including one that differs only by a trailing slash', async () => {
    const { verifier } = verifierWith();
    const otherTenant = await signed(claimsWith({ iss: 'https://other-tenant.example.test/' }));
    const noSlash = await signed(claimsWith({ iss: `https://${DOMAIN}` }));

    expectRefusal(await verifier.verify(otherTenant), 'wrong-issuer', otherTenant);
    expectRefusal(await verifier.verify(noSlash), 'wrong-issuer');
  });

  it('refuses an expired token, and honours the small clock tolerance at the edge', async () => {
    const { verifier } = verifierWith();
    const longExpired = await signed(claimsWith({ exp: nowSeconds - 3600 }));
    const withinTolerance = await signed(claimsWith({ exp: nowSeconds - 10 }));
    const beyondTolerance = await signed(claimsWith({ exp: nowSeconds - 31 }));

    expectRefusal(await verifier.verify(longExpired), 'expired', longExpired);
    expect((await verifier.verify(withinTolerance)).ok).toBe(true);
    expectRefusal(await verifier.verify(beyondTolerance), 'expired');
  });

  it('refuses a token that is not valid yet, and honours the tolerance at the edge', async () => {
    const { verifier } = verifierWith();
    const future = await signed(claimsWith({ nbf: nowSeconds + 3600 }));
    const withinTolerance = await signed(claimsWith({ nbf: nowSeconds + 10 }));
    const beyondTolerance = await signed(claimsWith({ nbf: nowSeconds + 31 }));

    expectRefusal(await verifier.verify(future), 'not-yet-valid', future);
    expect((await verifier.verify(withinTolerance)).ok).toBe(true);
    expectRefusal(await verifier.verify(beyondTolerance), 'not-yet-valid');
  });

  it('judges time by the injected clock, not the real one', async () => {
    const token = await signed(validClaims());
    const later = verifierWith({ now: () => new Date((nowSeconds + 7200) * 1000) }).verifier;

    expectRefusal(await later.verify(token), 'expired');
  });

  it('refuses a token with no expiry or no subject', async () => {
    const { verifier } = verifierWith();
    const noExpiry = await signed(claimsWith({ exp: undefined }));
    const noSubject = await signed(claimsWith({ sub: undefined }));
    const blankSubject = await signed(claimsWith({ sub: '   ' }));

    expectRefusal(await verifier.verify(noExpiry), 'invalid-claims');
    expectRefusal(await verifier.verify(noSubject), 'invalid-claims');
    expectRefusal(await verifier.verify(blankSubject), 'invalid-claims');
  });

  it('refuses an unsigned token and never asks for a key', async () => {
    const { verifier, signingKeys } = verifierWith();
    const unsigned = `${encode({ alg: 'none', typ: 'JWT' })}.${encode(validClaims())}.`;
    const emptySignature = `${encode({ alg: 'none', kid: KEY_ID })}.${encode(validClaims())}.`;
    const stripped = `${(await signed(validClaims())).split('.').slice(0, 2).join('.')}.`;

    expectRefusal(await verifier.verify(unsigned), 'unsupported-algorithm', unsigned);
    expectRefusal(await verifier.verify(emptySignature), 'unsupported-algorithm');
    expectRefusal(await verifier.verify(stripped), 'invalid-signature');
    expect(signingKeys.calls).toBe(1);
  });

  it('refuses a token signed with a key the tenant does not hold', async () => {
    const { verifier } = verifierWith();
    const token = await signed(validClaims(), otherKeys.privateKey);

    expectRefusal(await verifier.verify(token), 'invalid-signature', token);
  });

  it('refuses a token altered after it was signed', async () => {
    const { verifier } = verifierWith();
    const [header, , signature] = (await signed(validClaims())).split('.');
    const forged = `${header}.${encode(claimsWith({ [ROCK_CLAIMS.personId]: 1 }))}.${signature}`;

    expectRefusal(await verifier.verify(forged), 'invalid-signature', forged);
  });

  it('refuses an HMAC token signed with the public key as the secret, and never asks for a key', async () => {
    const { verifier, signingKeys } = verifierWith();
    const publicPem = await exportSPKI(tenantKeys.publicKey);
    const token = await new SignJWT(validClaims())
      .setProtectedHeader({ alg: 'HS256', kid: KEY_ID })
      .sign(new TextEncoder().encode(publicPem));

    expectRefusal(await verifier.verify(token), 'unsupported-algorithm', token);
    expect(signingKeys.calls).toBe(0);
  });

  it('refuses any algorithm other than the pinned one', async () => {
    const { verifier, signingKeys } = verifierWith();
    const ecKeys = await generateKeyPair('ES256');
    const token = await new SignJWT(validClaims()).setProtectedHeader({ alg: 'ES256', kid: KEY_ID }).sign(ecKeys.privateKey);

    expectRefusal(await verifier.verify(token), 'unsupported-algorithm', token);
    expect(signingKeys.calls).toBe(0);
  });
});

describe('the Rock person claim', () => {
  it('refuses a token with no Rock person', async () => {
    const { verifier } = verifierWith();
    const absent = await signed(claimsWith({ [ROCK_CLAIMS.personId]: undefined }));
    const notFound = await signed(claimsWith({ [ROCK_CLAIMS.personFound]: false }));
    const nullClaim = await signed(claimsWith({ [ROCK_CLAIMS.personId]: null }));

    expectRefusal(await verifier.verify(absent), 'missing-rock-person', absent);
    expectRefusal(await verifier.verify(notFound), 'missing-rock-person');
    expectRefusal(await verifier.verify(nullClaim), 'missing-rock-person');
  });

  it.each([
    ['a string, even a numeric one', '424242'],
    ['an empty string', ''],
    ['zero', 0],
    ['a negative number', -7],
    ['a fraction', 12.5],
    ['a number too large to be exact', 2 ** 60],
    ['a boolean', true],
    ['an array', [424242]],
    ['an object', { id: 424242 }],
  ])('refuses a Rock person that is %s', async (_label, value) => {
    const { verifier } = verifierWith();
    const token = await signed(claimsWith({ [ROCK_CLAIMS.personId]: value }));

    expectRefusal(await verifier.verify(token), 'invalid-rock-person', token);
  });

  it('refuses a pending or unstated account, because only an active one is a proven person', async () => {
    const { verifier } = verifierWith();
    const pending = await signed(claimsWith({ [ROCK_CLAIMS.accountStatus]: 'pending' }));
    const unstated = await signed(claimsWith({ [ROCK_CLAIMS.accountStatus]: undefined }));

    expectRefusal(await verifier.verify(pending), 'account-not-active', pending);
    expectRefusal(await verifier.verify(unstated), 'account-not-active');
  });

  it('refuses a person resolved against a different Rock instance than this deployment', async () => {
    const { verifier } = verifierWith({ expectedRockSource: 'preview' });
    const production = await signed(claimsWith({ [ROCK_CLAIMS.source]: 'production' }));
    const unstated = await signed(claimsWith({ [ROCK_CLAIMS.source]: undefined }));

    expectRefusal(await verifier.verify(production), 'rock-instance-mismatch', production);
    expectRefusal(await verifier.verify(unstated), 'rock-instance-mismatch');
  });

  it('accepts a production person in a production deployment', async () => {
    const { verifier } = verifierWith({ expectedRockSource: 'production' });
    const token = await signed(claimsWith({ [ROCK_CLAIMS.source]: 'production' }));

    expect((await verifier.verify(token)).ok).toBe(true);
  });

  it('keeps a very large but exact person ID as a string', async () => {
    const { verifier } = verifierWith();
    const token = await signed(claimsWith({ [ROCK_CLAIMS.personId]: Number.MAX_SAFE_INTEGER }));

    const result = await verifier.verify(token);

    expect(result.ok && result.identity.rockPersonId).toBe('9007199254740991');
  });
});

describe('input that is not a token', () => {
  it.each([
    ['an empty string', ''],
    ['plain text', 'not-a-token'],
    ['two segments', 'aaa.bbb'],
    ['four segments', 'aaa.bbb.ccc.ddd'],
    ['whitespace', '   '],
    ['a Bearer prefix', 'Bearer aaa.bbb.ccc'],
    ['characters outside base64url', 'a a.b b.c c'],
    ['segments that are not JSON', 'aaaa.bbbb.cccc'],
    ['a header that is not an object', `${encode('text')}.${encode({})}.sig`],
    ['a header with no algorithm', `${encode({ typ: 'JWT' })}.${encode({})}.sig`],
    ['a header with a non-string algorithm', `${encode({ alg: 5 })}.${encode({})}.sig`],
    ['an oversized string', `${'a'.repeat(20_000)}.b.c`],
  ])('refuses %s as a malformed token', async (_label, input) => {
    const { verifier, signingKeys } = verifierWith();

    expectRefusal(await verifier.verify(input), 'malformed-token');
    expect(signingKeys.calls).toBe(0);
  });

  it('refuses values that are not even strings', async () => {
    const { verifier } = verifierWith();

    for (const value of [undefined, null, 42, {}, ['a.b.c']]) {
      expectRefusal(await verifier.verify(value as unknown as string), 'malformed-token');
    }
  });

  it('refuses a correctly shaped token whose payload is not JSON', async () => {
    const { verifier } = verifierWith();
    const token = `${encode({ alg: 'RS256', kid: KEY_ID })}.${Buffer.from('not json').toString('base64url')}.c2ln`;

    expect((await verifier.verify(token)).ok).toBe(false);
  });
});

describe('signing keys', () => {
  it('fails closed when the keys cannot be obtained, without leaking what the failure said', async () => {
    const token = await signed(validClaims());
    const { verifier } = verifierWith({
      signingKeys: () => Promise.reject(new Error(`connection refused while verifying ${token}`)),
    });

    const result = await verifier.verify(token);

    expectRefusal(result, 'keys-unavailable', token);
  });

  it('refuses a token that names a key the tenant does not publish', async () => {
    const token = await signed(validClaims());
    const { verifier } = verifierWith({ signingKeys: () => Promise.reject(new SigningKeyNotFoundError()) });

    expectRefusal(await verifier.verify(token), 'unknown-signing-key', token);
  });

  it('never throws for a refusal, whatever the dependency does', async () => {
    const token = await signed(validClaims());
    const { verifier } = verifierWith({
      // Not a real key: an unexpected failure inside verification is still a refusal.
      signingKeys: () => Promise.resolve('not a key' as unknown as CryptoKey),
    });

    const result = await verifier.verify(token);

    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain(token);
  });

  it('builds the real key resolver without contacting anything', () => {
    // Construction is lazy: no request is made until a token is checked.
    expect(typeof createRemoteSigningKeyResolver({ domain: DOMAIN })).toBe('function');
  });
});

describe('configuration', () => {
  it('derives the exact issuer Auth0 puts in a token', () => {
    expect(auth0Issuer('tenant.example.test')).toBe('https://tenant.example.test/');
    expect(auth0Issuer('https://tenant.example.test')).toBe('https://tenant.example.test/');
    expect(auth0Issuer('  https://tenant.example.test/?x=1#y  ')).toBe('https://tenant.example.test/');
  });

  it.each(['', '   ', 'http://tenant.example.test', 'ftp://tenant.example.test', 'https://'])(
    'rejects the Auth0 domain %j',
    (domain) => {
      expect(() => auth0Issuer(domain)).toThrow(TypeError);
    },
  );

  it('rejects a verifier that has no audience', () => {
    expect(() => verifierWith({ audience: '  ' })).toThrow(TypeError);
  });

  it.each([-1, 61, 1.5, Number.NaN])('rejects a clock tolerance of %s', (seconds) => {
    expect(() => verifierWith({ clockToleranceSeconds: seconds })).toThrow(RangeError);
  });

  it('accepts no tolerance at all', async () => {
    const { verifier } = verifierWith({ clockToleranceSeconds: 0 });
    const token = await signed(claimsWith({ exp: nowSeconds - 1 }));

    expectRefusal(await verifier.verify(token), 'expired');
  });
});
