import type { SignInProvider } from '../../ports/sign-in.js';
import type { GrantEnvironment } from '../../ports/idk/identity.js';
import { createAuth0SignInProvider, type Auth0Transport } from './code-flow.js';
import type { RockSource } from './config.js';
import { createRemoteSigningKeyResolver, type SigningKeyResolver } from './signing-keys.js';
import { createAuth0StaffIdentityVerifier } from './verifier.js';

/**
 * PR 43's Auth0 code flow, bound to one idk environment. The environment decides the Rock source
 * the access token must carry (`https://auth.favor.church/rock_source`), and an internal Rock repository's host
 * table decides that source from the callback host. A sign-in that went through a preview host
 * therefore never produces a production idk session, and the reverse.
 */
export interface IdkSignInOptions {
  readonly environment: GrantEnvironment;
  readonly domain: string;
  readonly audience: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly transport: Auth0Transport;
  /** Defaults to the tenant's published key set. Tests pass a generated key. */
  readonly signingKeys?: SigningKeyResolver;
  readonly now?: () => Date;
}

const SOURCE: Record<GrantEnvironment, RockSource> = { preview: 'preview', production: 'production' };

export function createIdkSignIn(options: IdkSignInOptions): SignInProvider {
  return createAuth0SignInProvider({
    domain: options.domain,
    clientId: options.clientId,
    clientSecret: options.clientSecret,
    audience: options.audience,
    transport: options.transport,
    verifier: createAuth0StaffIdentityVerifier({
      domain: options.domain,
      audience: options.audience,
      expectedRockSource: SOURCE[options.environment],
      signingKeys: options.signingKeys ?? createRemoteSigningKeyResolver({ domain: options.domain }),
      now: options.now ?? (() => new Date()),
    }),
  });
}

/**
 * From `AUTH0_DOMAIN`, `AUTH0_AUDIENCE`, `AUTH0_CLIENT_ID` and `AUTH0_CLIENT_SECRET` (the names
 * rock-mcp and Ask Rock use). None set: `undefined`, and idk has no sign-in. Some set: an error
 * naming the missing ones, never their values.
 */
export function createIdkSignInFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  environment: GrantEnvironment,
  transport: Auth0Transport,
): SignInProvider | undefined {
  const names = ['AUTH0_DOMAIN', 'AUTH0_AUDIENCE', 'AUTH0_CLIENT_ID', 'AUTH0_CLIENT_SECRET'] as const;
  const values = names.map((name) => env[name]?.trim() ?? '');
  if (values.every((value) => value === '')) return undefined;
  const missing = names.filter((_, index) => values[index] === '');
  if (missing.length > 0) throw new TypeError(`idk sign-in is missing ${missing.join(', ')}.`);
  const [domain = '', audience = '', clientId = '', clientSecret = ''] = values;
  return createIdkSignIn({ environment, domain, audience, clientId, clientSecret, transport });
}
