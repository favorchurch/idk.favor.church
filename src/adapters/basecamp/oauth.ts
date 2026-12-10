import type { DelegatedAccount, DelegatedAuthorizer, DelegatedTokens } from '../../ports/idk/filing.js';
import type { HttpTransport } from './filing.js';

export interface LaunchpadOptions {
  readonly transport: HttpTransport;
  readonly clientId: string;
  /** Read from the secret store at the moment of exchange. Never configured as plain text here. */
  readonly clientSecret: () => Promise<string>;
  /** The Basecamp account requests are filed in. A person without access to it is not connected. */
  readonly accountId: string;
  readonly userAgent: string;
  /** Default `https://launchpad.37signals.com`. */
  readonly launchpadBase?: string;
}

/**
 * Basecamp's OAuth 2 provider, Launchpad: the web-server authorization-code flow. Endpoint shapes
 * follow the bc3-api authentication guide and have not been exercised against Launchpad from this
 * repository.
 *
 * PKCE: the challenge is sent (`code_challenge`, S256) and the verifier is sent at exchange, but
 * Launchpad's documentation does not say it enforces PKCE. The binding that is relied on is the
 * single-use `state`, stored server-side against the signed-in person who started the flow.
 */
export class LaunchpadAuthorizer implements DelegatedAuthorizer {
  readonly #base: string;

  constructor(private readonly options: LaunchpadOptions) {
    this.#base = (options.launchpadBase ?? 'https://launchpad.37signals.com').replace(/\/$/, '');
  }

  authorizationUrl(input: { state: string; codeChallenge: string; redirectUri: string }): string {
    const query = new URLSearchParams({
      type: 'web_server',
      client_id: this.options.clientId,
      redirect_uri: input.redirectUri,
      state: input.state,
      code_challenge: input.codeChallenge,
      code_challenge_method: 'S256',
    });
    return `${this.#base}/authorization/new?${query.toString()}`;
  }

  async exchange(input: { code: string; codeVerifier: string; redirectUri: string }):
    Promise<{ tokens: DelegatedTokens; account: DelegatedAccount; scopes: readonly string[] }> {
    const query = new URLSearchParams({
      type: 'web_server',
      client_id: this.options.clientId,
      redirect_uri: input.redirectUri,
      client_secret: await this.options.clientSecret(),
      code: input.code,
      code_verifier: input.codeVerifier,
    });
    const token = await this.options.transport({
      method: 'POST',
      url: `${this.#base}/authorization/token`,
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': this.options.userAgent },
      body: query.toString(),
    });
    const tokenBody = token.status === 200 ? (JSON.parse(token.body) as Record<string, unknown>) : null;
    const accessToken = tokenBody?.['access_token'];
    if (typeof accessToken !== 'string' || accessToken === '') throw new Error('Launchpad did not issue a token.');
    const refreshToken = typeof tokenBody?.['refresh_token'] === 'string' ? tokenBody['refresh_token'] : null;
    const expiresIn = typeof tokenBody?.['expires_in'] === 'number' ? tokenBody['expires_in'] : null;

    const identity = await this.#identity(accessToken);
    if (identity === null) throw new Error('This person has no access to the configured account.');
    const first = typeof identity.first_name === 'string' ? identity.first_name : '';
    const last = typeof identity.last_name === 'string' ? identity.last_name : '';
    const displayName = `${first} ${last}`.trim();
    return {
      tokens: {
        accessToken,
        refreshToken,
        expiresAt: expiresIn === null ? null : new Date(Date.now() + expiresIn * 1000).toISOString(),
      },
      account: { ref: this.options.accountId, displayName: displayName === '' ? 'Your account' : displayName },
      scopes: [],
    };
  }
  async member(accessToken: string): Promise<boolean> {
    return (await this.#identity(accessToken)) !== null;
  }

  async #identity(accessToken: string): Promise<{ first_name?: unknown; last_name?: unknown } | null> {
    const who = await this.options.transport({
      method: 'GET',
      url: `${this.#base}/authorization.json`,
      headers: { authorization: `Bearer ${accessToken}`, 'user-agent': this.options.userAgent, accept: 'application/json' },
    });
    if (who.status === 401 || who.status === 403) return null;
    if (who.status !== 200) throw new Error('Launchpad did not say who this is.');
    const body = JSON.parse(who.body) as {
      identity?: { first_name?: unknown; last_name?: unknown };
      accounts?: { id?: unknown; product?: unknown }[];
    };
    const account = (body.accounts ?? []).find((entry) => String(entry.id) === this.options.accountId && entry.product === 'bc3');
    return account === undefined ? null : body.identity ?? {};

  }

}
