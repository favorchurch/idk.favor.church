import { createHash, randomBytes } from 'node:crypto';
import type { Database } from '../../../ports/idk/database.js';
import type { SecretStore } from '../../../ports/idk/filing.js';
import type { PersonContext } from '../../../ports/idk/request-context.js';
import { scopeOf } from './conversations.js';
import type { AskDependencies, ConnectionSettings } from './dependencies.js';

const BASECAMP_TOKEN_LIFETIME_MS = 14 * 24 * 60 * 60 * 1000;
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
  | { readonly status: 'reconnect_required' }
  | { readonly status: 'unavailable'; readonly detail: string };

/** A failed membership check is kept for 10 seconds rather than the 30 a real answer is kept. */
const FAILED_CHECK_SHORTER_MS = 20_000;

/** A stored Basecamp token that is there, well formed and not past its expiry. */
function tokenUsable(raw: string | null, now: number): boolean {
  if (raw === null) return false;
  let tokens: unknown;
  try {
    tokens = JSON.parse(raw);
  } catch {
    return false;
  }
  if (typeof tokens !== 'object' || tokens === null || !('accessToken' in tokens) ||
    typeof tokens.accessToken !== 'string' || tokens.accessToken === '') return false;
  return !('expiresAt' in tokens) || tokens.expiresAt === null ||
    (typeof tokens.expiresAt === 'string' && Date.parse(tokens.expiresAt) > now);
}

export function basecampMembership(
  db: Database, secrets: SecretStore, settings: ConnectionSettings, now: () => number,
): (ownerId: string) => Promise<boolean> {
  const cache = new Map<string, { at: number; member: boolean }>();
  return async (ownerId) => {
    if (settings.accountRef === undefined) return false;
    const grant = (await db.transaction({ role: 'app', actorId: ownerId, audiences: [] }, (tx) =>
      tx.query<{ secret_ref: string }>(`SELECT secret_ref FROM idk.delegated_grants
        WHERE provider = 'basecamp' AND owner_id = $1 AND account_ref = $2 AND revoked_at IS NULL`,
      [ownerId, settings.accountRef]))).rows[0];
    if (grant === undefined) return false;
    const raw = await secrets.get(grant.secret_ref, ownerId);
    if (!tokenUsable(raw, now())) return false;
    const tokens = JSON.parse(raw ?? '') as { accessToken: string };
    const key = `${ownerId}/${grant.secret_ref}`;
    const previous = cache.get(key);
    const start = now();
    if (previous !== undefined && start >= previous.at && start - previous.at < 30_000) return previous.member;
    // A check that fails (Basecamp down, slow or limiting) answers "not a member", as before, and is
    // remembered too, for a shorter time: without that, every request this person makes during an
    // outage waits on another call to Basecamp, and adds to the load that is limiting it.
    const member = await Promise.resolve(settings.authorizer.member?.(tokens.accessToken))
      .then((answer) => answer === true, () => null);
    if (cache.size >= 2000) {
      const oldest = cache.keys().next();
      if (!oldest.done) cache.delete(oldest.value);
    }
    cache.set(key, member === null ? { at: start - FAILED_CHECK_SHORTER_MS, member: false } : { at: start, member });
    return member === true;
  };
}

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
    const rows = await this.deps.db.transaction(scopeOf(person), (tx) => tx.query<{ display_name: string; secret_ref: string }>(
      `SELECT display_name, secret_ref FROM idk.delegated_grants WHERE owner_id = $1 AND provider = 'basecamp' AND revoked_at IS NULL
         AND ($2::text IS NULL OR account_ref = $2)`, [person.principal.id, this.deps.connections?.accountRef ?? null]));
    const grant = rows.rows[0];
    if (grant === undefined) return { status: 'not_connected' };
    if (this.deps.connections.accountRef !== undefined && !person.capabilities.has('request')) {
      return { status: 'reconnect_required' };
    }
    // The grant row outlives the token it points to: once the token has run out or been purged, the
    // connection no longer works, so it is not shown as connected and the person is asked to connect
    // again, rather than finding out when a filing fails.
    const raw = await this.deps.secrets.get(grant.secret_ref, person.principal.id);
    return tokenUsable(raw, this.now()) ? { status: 'connected', account: grant.display_name } : { status: 'reconnect_required' };
  }

  async start(person: PersonContext, returnPath: string): Promise<{ authorizeUrl: string } | null> {
    const settings = this.deps.connections;
    if (settings === undefined) return null;
    const state = b64url(randomBytes(32));
    const verifier = b64url(randomBytes(32));
    const challenge = b64url(createHash('sha256').update(verifier).digest());
    const created = new Date(this.now());
    const verifierRef = await this.deps.secrets.put(verifier, person.principal.id, created.getTime() + START_LIFETIME_MS);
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
    const verifier = await this.deps.secrets.get(started.verifier_ref, owner);
    await this.deps.secrets.remove(started.verifier_ref, owner);
    const back = (outcome: string) => {
      const target = new URL(safeReturnPath(started.return_path), this.deps.serviceOrigin);
      target.searchParams.set('connection', outcome);
      const path = safeReturnPath(target.pathname);
      return path + target.search + target.hash;
    };
    if (new Date(started.expires_at).getTime() <= this.now() || verifier === null) return back('failed');
    if (input.error !== null || input.code === null) return back('denied');

    let exchanged;
    try {
      exchanged = await settings.authorizer.exchange({ code: input.code, codeVerifier: verifier, redirectUri: settings.redirectUri });
    } catch {
      return back('failed');
    }
    if (settings.accountRef !== undefined && exchanged.account.ref !== settings.accountRef) return back('failed');
    const expires = exchanged.tokens.expiresAt === null ? this.now() + BASECAMP_TOKEN_LIFETIME_MS : Date.parse(exchanged.tokens.expiresAt);
    if (!Number.isFinite(expires) || expires <= this.now()) return back('failed');
    const secretRef = await this.deps.secrets.put(JSON.stringify(exchanged.tokens), owner, expires);
    const replaced = await this.deps.db.transaction(scopeOf(person), async (tx) => {
      // On a first connect there is no grant row for FOR UPDATE to lock, so two callbacks at once
      // would both see none, and the token of the one that wrote first would never be removed.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('idk.basecamp-grant:' || $1, 0))`, [owner]);
      const old = await tx.query<{ secret_ref: string }>(
        `SELECT secret_ref FROM idk.delegated_grants WHERE owner_id = $1 AND provider = 'basecamp' FOR UPDATE`, [owner]);
      await tx.query(
        `INSERT INTO idk.delegated_grants (owner_id, provider, account_ref, display_name, secret_ref, scopes, granted_at, revoked_at)
         VALUES ($1, 'basecamp', $2, $3, $4, $5, $6, NULL)
         ON CONFLICT (owner_id, provider) DO UPDATE SET account_ref = EXCLUDED.account_ref, display_name = EXCLUDED.display_name,
           secret_ref = EXCLUDED.secret_ref, scopes = EXCLUDED.scopes, granted_at = EXCLUDED.granted_at, revoked_at = NULL`,
        [owner, exchanged.account.ref, exchanged.account.displayName, secretRef, [...exchanged.scopes], new Date(this.now()).toISOString()]);
      // A request that waited for this connection can be filed now.
      await tx.query(`UPDATE idk.request_drafts SET problem = NULL WHERE owner_id = $1 AND problem->>'action' = 'reconnect' AND state <> 'submitted'`, [owner]);
      return old.rows[0]?.secret_ref ?? null;
    });
    if (replaced !== null && replaced !== secretRef) await this.deps.secrets.remove(replaced, owner).catch(() => undefined);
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
    if (ref !== null) await this.deps.secrets.remove(ref, person.principal.id);
  }
}
