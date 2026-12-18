import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import type { GrantEnvironment } from '../../ports/idk/identity.js';
import type { SignInProvider, SignInResult } from '../../ports/sign-in.js';

/**
 * Sign in with Vercel, for idk's preview operators only (founder, 2026-12-11). It stands in for
 * Auth0 until Favor's Auth0 client has idk's addresses, so that an Operator can sign in, read what
 * Bananabot publishes and approve Bananabot's connection.
 *
 * Vercel proves who someone is with an OpenID Connect ID token (RS256, issuer `https://vercel.com`,
 * audience = this app's client ID). Vercel knows nothing about Rock, so the Rock person comes from
 * an explicit allowlist that maps one Vercel subject to one Rock person. A subject that is not on
 * the list is refused, whoever it is, and team membership alone grants nothing. Everything a
 * session may do is still decided per request against Rock, as with Auth0.
 */
export const VERCEL_ISSUER = 'https://vercel.com';
export const VERCEL_AUTHORIZE_URL = 'https://vercel.com/oauth/authorize';
export const VERCEL_TOKEN_URL = 'https://api.vercel.com/login/oauth/token';
export const VERCEL_JWKS_URL = 'https://vercel.com/.well-known/jwks';

export type VercelTransport = (url: string, init: RequestInit) => Promise<Response>;

export interface VercelSignInOptions {
  readonly clientId: string;
  /** Held privately. Sent only in the token exchange, to Vercel's token endpoint. */
  readonly clientSecret: string;
  /** Vercel subject to Rock person ID. Nobody else can sign in. */
  readonly operators: ReadonlyMap<string, string>;
  readonly transport: VercelTransport;
  /** Defaults to Vercel's published key set. Tests pass a generated key. */
  readonly signingKeys?: JWTVerifyGetKey;
  readonly now?: () => Date;
  readonly timeoutMs?: number;
  /**
   * Told the subject of a proven Vercel account that is not on the list, so the founder can find
   * their own subject on a first sign-in. A subject is an identifier, not a credential.
   */
  readonly onUnlisted?: (subject: string) => void;
}

const TokenResponse = z.object({ id_token: z.string().min(1) });
const ROCK_PERSON = /^[1-9][0-9]{0,9}$/;
const SUBJECT = /^[A-Za-z0-9_-]{1,128}$/;

export function createVercelSignIn(options: VercelSignInOptions): SignInProvider {
  if (options.clientId.trim() === '' || options.clientSecret.trim() === '') {
    throw new TypeError('The Sign in with Vercel client ID and secret are required.');
  }
  if (options.operators.size === 0) throw new TypeError('Sign in with Vercel needs at least one operator.');
  const signingKeys = options.signingKeys ?? createRemoteJWKSet(new URL(VERCEL_JWKS_URL));
  const now = options.now ?? (() => new Date());

  return {
    authorizeUrl({ state, codeChallenge, redirectUri }) {
      const url = new URL(VERCEL_AUTHORIZE_URL);
      url.search = new URLSearchParams({
        response_type: 'code',
        client_id: options.clientId,
        redirect_uri: redirectUri,
        scope: 'openid profile',
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      }).toString();
      return url.toString();
    },

    async exchange({ code, codeVerifier, redirectUri }): Promise<SignInResult> {
      let idToken: string;
      try {
        // Never follow a redirect: a 307 or 308 would send the client secret on to the new address.
        const response = await options.transport(VERCEL_TOKEN_URL, {
          method: 'POST',
          redirect: 'error',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            client_id: options.clientId,
            client_secret: options.clientSecret,
            code,
            code_verifier: codeVerifier,
            redirect_uri: redirectUri,
          }).toString(),
          signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
        });
        if (!response.ok) return { ok: false, reason: 'exchange-failed' };
        idToken = TokenResponse.parse(await response.json()).id_token;
      } catch {
        // The underlying error may quote the request, which holds the secret. Never pass it on.
        return { ok: false, reason: 'exchange-failed' };
      }

      let claims;
      try {
        ({ payload: claims } = await jwtVerify(idToken, signingKeys, {
          issuer: VERCEL_ISSUER,
          audience: options.clientId,
          algorithms: ['RS256'],
          currentDate: now(),
          requiredClaims: ['sub', 'exp'],
        }));
      } catch {
        return { ok: false, reason: 'verification-failed' };
      }

      const subject = claims.sub;
      if (typeof subject !== 'string' || !SUBJECT.test(subject) || typeof claims.exp !== 'number') {
        return { ok: false, reason: 'invalid-claims' };
      }
      const rockPersonId = options.operators.get(subject);
      if (rockPersonId === undefined) {
        options.onUnlisted?.(subject);
        return { ok: false, reason: 'missing-rock-person' };
      }

      const name = [claims['name'], claims['preferred_username']]
        .find((value): value is string => typeof value === 'string' && value.trim() !== '');
      return {
        ok: true,
        identity: { rockPersonId, subject: `vercel|${subject}`, expiresAt: new Date(claims.exp * 1000) },
        displayName: name?.trim().slice(0, 120) ?? 'Signed in',
      };
    },
  };
}

/** `IDK_VERCEL_OPERATORS`: `subject=rockPersonId`, comma-separated. */
export function parseVercelOperators(value: string): ReadonlyMap<string, string> {
  const operators = new Map<string, string>();
  for (const entry of value.split(',').map((part) => part.trim()).filter((part) => part !== '')) {
    const [subject = '', person = '', ...rest] = entry.split('=').map((part) => part.trim());
    if (rest.length > 0 || !SUBJECT.test(subject) || !ROCK_PERSON.test(person)) {
      throw new TypeError('IDK_VERCEL_OPERATORS must be subject=rockPersonId pairs.');
    }
    if (operators.has(subject)) throw new TypeError('IDK_VERCEL_OPERATORS lists a subject twice.');
    operators.set(subject, person);
  }
  return operators;
}

/**
 * From `IDK_VERCEL_CLIENT_ID`, `IDK_VERCEL_CLIENT_SECRET` and `IDK_VERCEL_OPERATORS`. None set:
 * `undefined`. Some set: an error naming the missing ones, never their values. Production: an
 * error, because production sign-in is Auth0 only.
 */
export function createVercelSignInFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  environment: GrantEnvironment,
  transport: VercelTransport,
  onUnlisted?: (subject: string) => void,
): SignInProvider | undefined {
  const names = [
    'IDK_VERCEL_CLIENT_ID',
    'IDK_VERCEL_CLIENT_SECRET',
    'IDK_VERCEL_OPERATORS',
  ] as const;
  const values = names.map((name) => env[name]?.trim() ?? '');
  if (values.every((value) => value === '')) return undefined;
  if (environment !== 'preview') throw new TypeError('Sign in with Vercel is for the preview only.');
  const missing = names.filter((_, index) => values[index] === '');
  if (missing.length > 0) throw new TypeError(`Sign in with Vercel is missing ${missing.join(', ')}.`);
  const [clientId = '', clientSecret = '', operators = ''] = values;
  return createVercelSignIn({
    clientId,
    clientSecret,
    operators: parseVercelOperators(operators),
    transport,
    ...(onUnlisted ? { onUnlisted } : {}),
  });
}
