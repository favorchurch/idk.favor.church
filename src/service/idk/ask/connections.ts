import { createHash, randomBytes } from 'node:crypto';
import type { PersonContext } from '../../../ports/idk/request-context.js';
import { scopeOf } from './conversations.js';
import type { AskDependencies } from './dependencies.js';

const START_LIFETIME_MS = 10 * 60 * 1000;
const b64url = (bytes: Buffer) => bytes.toString('base64url');
const sha256Hex = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/** A same-origin path to come back to. Anything else is home. */
export function safeReturnPath(raw: unknown): string {
  return typeof raw === 'string' && /^\/(?!\/)[\w\-./?=&%#]*$/.test(raw) && raw.length <= 500 ? raw : '/';
}

export type ConnectionStatus =
  | { readonly status: 'connected'; readonly account: string }
  | { readonly status: 'not_connected' }
  | { readonly status: 'unavailable'; readonly detail: string };

/**
 * The person's delegated Basecamp connection (decision 7A): authorization-code flow with a
 * single-use `state` bound server-side to the person who started it, and PKCE. Tokens go to the
 * secret store; `idk.delegated_grants` keeps only the reference and the name shown as "filing as".
 */
export class ConnectionService {
  constructor(private readonly deps: AskDependencies, private readonly now: () => number) {}

  async status(person: PersonContext): Promise<ConnectionStatus> {
    if (this.deps.connections === undefined) {
      return { status: 'unavailable', detail: 'Connecting Basecamp is not set up here yet.' };
    }
    const rows = await this.deps.db.transaction(scopeOf(person), (tx) => tx.query<{ display_name: string }>(
      `SELECT display_name FROM idk.delegated_grants WHERE owner_id = $1 AND provider = 'basecamp' AND revoked_at IS NULL`,
      [person.principal.id]));
    const grant = rows.rows[0];
    return grant === undefined ? { status: 'not_connected' } : { status: 'connected', account: grant.display_name };
  }

  async start(person: PersonContext, returnPath: string): Promise<{ authorizeUrl: string } | null> {
    const settings = this.deps.connections;
    if (settings === undefined) return null;
    const state = b64url(randomBytes(32));
    const verifier = b64url(randomBytes(32));
    const challenge = b64url(createHash('sha256').update(verifier).digest());
    const verifierRef = await this.deps.secrets.put(verifier);
    const created = new Date(this.now());
    await this.deps.db.transaction(scopeOf(person), (tx) => tx.query(
      `INSERT INTO idk.delegated_grant_starts (state_hash, owner_id, provider, verifier_ref, return_path, created_at, expires_at)
       VALUES ($1, $2, 'basecamp', $3, $4, $5, $6)`,
      [sha256Hex(state), person.principal.id, verifierRef, returnPath, created.toISOString(),
        new Date(created.getTime() + START_LIFETIME_MS).toISOString()]));
    return { authorizeUrl: settings.authorizer.authorizationUrl({ state, codeChallenge: challenge, redirectUri: settings.redirectUri }) };
  }

  /**
   * Finish the flow. The `state` must be one this same person started, unused and unexpired; it is
   * consumed whatever happens next. Returns where to send the browser.
   */
  async callback(person: PersonContext, input: { code: string | null; state: string | null; error: string | null }): Promise<string> {
    const settings = this.deps.connections;
    if (settings === undefined || input.state === null || input.state.length > 200) return '/?connection=failed';
    const owner = person.principal.id;
    const started = await this.deps.db.transaction(scopeOf(person), async (tx) => {
      const rows = await tx.query<{ verifier_ref: string; return_path: string; expires_at: Date }>(
        `DELETE FROM idk.delegated_grant_starts WHERE state_hash = $1 AND owner_id = $2
         RETURNING verifier_ref, return_path, expires_at`, [sha256Hex(input.state ?? ''), owner]);
      return rows.rows[0] ?? null;
    });
    if (started === null) return '/?connection=failed';
    const verifier = await this.deps.secrets.get(started.verifier_ref);
    await this.deps.secrets.remove(started.verifier_ref);
    const back = (outcome: string) => `${started.return_path}${started.return_path.includes('?') ? '&' : '?'}connection=${outcome}`;
    if (new Date(started.expires_at).getTime() <= this.now() || verifier === null) return back('failed');
    if (input.error !== null || input.code === null) return back('denied');

    let exchanged;
    try {
      exchanged = await settings.authorizer.exchange({ code: input.code, codeVerifier: verifier, redirectUri: settings.redirectUri });
    } catch {
      return back('failed');
    }
    const secretRef = await this.deps.secrets.put(JSON.stringify(exchanged.tokens));
    const replaced = await this.deps.db.transaction(scopeOf(person), async (tx) => {
      const old = await tx.query<{ secret_ref: string }>(
        `SELECT secret_ref FROM idk.delegated_grants WHERE owner_id = $1 AND provider = 'basecamp' FOR UPDATE`, [owner]);
      await tx.query(
        `INSERT INTO idk.delegated_grants (owner_id, provider, account_ref, display_name, secret_ref, scopes, granted_at, revoked_at)
         VALUES ($1, 'basecamp', $2, $3, $4, $5, $6, NULL)
         ON CONFLICT (owner_id, provider) DO UPDATE SET account_ref = EXCLUDED.account_ref, display_name = EXCLUDED.display_name,
           secret_ref = EXCLUDED.secret_ref, scopes = EXCLUDED.scopes, granted_at = EXCLUDED.granted_at, revoked_at = NULL`,
        [owner, exchanged.account.ref, exchanged.account.displayName, secretRef, [...exchanged.scopes], new Date(this.now()).toISOString()]);
      return old.rows[0]?.secret_ref ?? null;
    });
    if (replaced !== null && replaced !== secretRef) await this.deps.secrets.remove(replaced).catch(() => undefined);
    return back('connected');
  }

  /** Disconnect: the grant is revoked here and its token removed from the secret store. */
  async disconnect(person: PersonContext): Promise<void> {
    const ref = await this.deps.db.transaction(scopeOf(person), async (tx) => {
      const rows = await tx.query<{ secret_ref: string }>(
        `UPDATE idk.delegated_grants SET revoked_at = $2 WHERE owner_id = $1 AND provider = 'basecamp' AND revoked_at IS NULL
         RETURNING secret_ref`, [person.principal.id, new Date(this.now()).toISOString()]);
      return rows.rows[0]?.secret_ref ?? null;
    });
    if (ref !== null) await this.deps.secrets.remove(ref);
  }
}
