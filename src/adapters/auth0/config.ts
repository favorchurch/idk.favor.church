/**
 * The claims Favor's Auth0 post-login Action adds to an access token, as
 * documented in an internal repository (TOKEN_PASSING.md, section 2).
 */
export const ROCK_CLAIMS = {
  personId: 'https://auth.favor.church/rock_person_id',
  personFound: 'https://auth.favor.church/rock_person_found',
  accountStatus: 'https://auth.favor.church/rock_account_status',
  source: 'https://auth.favor.church/rock_source',
} as const;

/** Which Rock instance the Action resolved the person against. */
export type RockSource = 'production' | 'preview' | 'staging';

/**
 * Turns `AUTH0_DOMAIN` into the exact issuer string Auth0 puts in `iss`: HTTPS,
 * no query or fragment, one trailing slash. The same normalization as
 * an internal repository, so a value that works there works here. Throws on a
 * value that is not an HTTPS URL or host. The input is configuration, never a
 * token.
 */
export function auth0Issuer(domainOrIssuer: string): string {
  const trimmed = domainOrIssuer.trim();
  if (trimmed.length === 0) {
    throw new TypeError('The Auth0 domain is required.');
  }
  let url: URL;
  try {
    url = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
  } catch (cause) {
    throw new TypeError('The Auth0 domain must be a host name or an absolute HTTPS URL.', { cause });
  }
  if (url.protocol !== 'https:') {
    throw new TypeError('The Auth0 domain must use HTTPS.');
  }
  url.search = '';
  url.hash = '';
  const issuer = url.toString();
  return issuer.endsWith('/') ? issuer : `${issuer}/`;
}
