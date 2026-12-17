import { randomUUID } from 'node:crypto';
import { botSwitch, STEWARD_KILL_SWITCH } from '../../../domain/idk/authorization.js';
import type { ActorScope, Database, Queryable } from '../../../ports/idk/database.js';
import type { DotsBridgeConfig } from './config.js';
import { identityOfClient, OFFLINE_ACCESS } from './config.js';
import { credentialFits, digest, newCredential, pkceMatches } from './tokens.js';

/**
 * The bridge's records (migration 0014), always on the worker login, always filtered by this
 * environment. Token work runs as the worker subject of the client's own identity; consent runs as
 * the approving operator, so the grant row names them (0014's policy holds the service to it).
 */
export const REQUEST_SECONDS = 600;
export const CODE_SECONDS = 60;
/** A link lasts until it is turned off or revoked. The column is NOT NULL, so this stands for never. */
const NEVER = '9999-12-31T00:00:00.000Z';

export interface PendingRequest {
  readonly clientId: string;
  readonly clientName: string;
  readonly redirectUri: string;
  readonly state: string | null;
  readonly scopes: readonly string[];
}

export interface IssuedTokens {
  readonly accessToken: string;
  readonly expiresIn: number;
  readonly refreshToken: string | null;
  readonly scopes: readonly string[];
}

export interface VerifiedAccess {
  readonly grantId: string;
  readonly clientId: string;
  readonly subject: string;
  readonly scopes: readonly string[];
  readonly resource: string;
}

export interface BotState {
  readonly subject: string;
  readonly name: string;
  readonly on: boolean;
  readonly linked: boolean;
}

export type TokenError = 'invalid_grant' | 'invalid_scope' | 'invalid_target' | 'temporarily_unavailable';

interface GrantRow {
  id: string;
  client_id: string;
  subject: string;
  scopes: string[];
  resource: string;
  revoked_at: string | Date | null;
}

const iso = (ms: number) => new Date(ms).toISOString();
const past = (value: string | Date, nowMs: number) => (value instanceof Date ? value.getTime() : Date.parse(value)) <= nowMs;

export class BridgeStore {
  readonly #db: Database;
  readonly #config: DotsBridgeConfig;
  readonly #now: () => number;

  constructor(db: Database, config: DotsBridgeConfig, now: () => number) {
    this.#db = db;
    this.#config = config;
    this.#now = now;
  }

  #as(subject: string): ActorScope {
    return { role: 'worker', actorId: subject, audiences: [] };
  }

  /** Work done before any bot is linked or identified: pending requests, lookups. Writes no audit row. */
  get #lookup(): ActorScope {
    return this.#as('worker:bridge');
  }

  #subjectOf(clientId: string): string | undefined {
    return identityOfClient(this.#config, clientId)?.subject;
  }

  /** The switch for every bot, or this bot's own. Engaged or unreadable: both stop it. */
  async switchedOff(subject: string): Promise<boolean> {
    try {
      return await this.#db.transaction(this.#lookup, async (tx) => {
        const found = await tx.query<{ engaged: boolean }>('SELECT engaged FROM idk.kill_switches WHERE name = ANY ($1::text[])',
          [[STEWARD_KILL_SWITCH, botSwitch(subject)]]);
        return found.rows.some((row) => row.engaged);
      });
    } catch {
      return true;
    }
  }

  /** Whether the switch for every bot is engaged, for the operator's page. */
  async stewardStopped(): Promise<boolean> {
    return this.#db.transaction(this.#lookup, async (tx) => (await tx.query<{ engaged: boolean }>(
      'SELECT engaged FROM idk.kill_switches WHERE name = $1', [STEWARD_KILL_SWITCH])).rows[0]?.engaged === true);
  }

  /** Records a validated authorization request; returns its single-use id. */
  async createRequest(input: PendingRequest & { readonly codeChallenge: string }): Promise<string> {
    const id = newCredential('request', this.#config.environment);
    const now = this.#now();
    await this.#db.transaction(this.#lookup, (tx) => tx.query(
      `INSERT INTO idk.oauth_requests (id_hash, environment, client_id, client_name, redirect_uri, code_challenge, state,
         resource, scopes, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::text[], $10::timestamptz, $11::timestamptz)`,
      [digest(id), this.#config.environment, input.clientId, input.clientName, input.redirectUri, input.codeChallenge,
        input.state, this.#config.resource, [...input.scopes], iso(now), iso(now + REQUEST_SECONDS * 1000)]));
    return id;
  }

  /** The undecided, unexpired request, or null. */
  async readRequest(id: string): Promise<PendingRequest | null> {
    if (!credentialFits(id, 'request', this.#config.environment)) return null;
    return this.#db.transaction(this.#lookup, async (tx) => {
      const found = await tx.query<{ client_id: string; client_name: string; redirect_uri: string; state: string | null;
        scopes: string[]; expires_at: string | Date; decided_at: unknown }>(
        `SELECT client_id, client_name, redirect_uri, state, scopes, expires_at, decided_at FROM idk.oauth_requests
         WHERE id_hash = $1 AND environment = $2`, [digest(id), this.#config.environment]);
      const row = found.rows[0];
      if (row === undefined || row.decided_at !== null || past(row.expires_at, this.#now())) return null;
      return { clientId: row.client_id, clientName: row.client_name, redirectUri: row.redirect_uri, state: row.state,
        scopes: row.scopes };
    });
  }

  /**
   * An operator's decision, made once. Approving creates the grant (superseding any live grant
   * for the same client and subject) and a two-minute code. Returns null when the request is
   * unknown, expired or already decided.
   */
  async decide(operatorId: string, id: string, approved: readonly string[] | null):
    Promise<(PendingRequest & { readonly code: string | null; readonly grantId: string | null }) | null> {
    if (!credentialFits(id, 'request', this.#config.environment)) return null;
    const now = this.#now();
    const scope: ActorScope = { role: 'worker', actorId: operatorId, audiences: [] };
    return this.#db.transaction(scope, async (tx) => {
      const found = await tx.query<{ client_id: string; client_name: string; redirect_uri: string; state: string | null;
        scopes: string[]; code_challenge: string; resource: string; expires_at: string | Date; decided_at: unknown }>(
        `SELECT client_id, client_name, redirect_uri, state, scopes, code_challenge, resource, expires_at, decided_at
         FROM idk.oauth_requests WHERE id_hash = $1 AND environment = $2 FOR UPDATE`, [digest(id), this.#config.environment]);
      const row = found.rows[0];
      if (row === undefined || row.decided_at !== null || past(row.expires_at, now)) return null;
      const subject = this.#subjectOf(row.client_id);
      if (subject === undefined) return null;
      await tx.query('UPDATE idk.oauth_requests SET decided_at = $2::timestamptz, decided_by = $3 WHERE id_hash = $1',
        [digest(id), iso(now), operatorId]);
      const base = { clientId: row.client_id, clientName: row.client_name, redirectUri: row.redirect_uri, state: row.state };
      if (approved === null) {
        await auditOperator(tx, operatorId, iso(now), 'admin.oauth.deny', row.client_id, {});
        return { ...base, scopes: [], code: null, grantId: null };
      }
      const superseded = await tx.query(
        `UPDATE idk.oauth_grants SET revoked_at = $4::timestamptz, revoked_reason = 'superseded'
         WHERE environment = $1 AND client_id = $2 AND subject = $3 AND revoked_at IS NULL`,
        [this.#config.environment, row.client_id, subject, iso(now)]);
      const grantId = randomUUID();
      await tx.query(
        `INSERT INTO idk.oauth_grants (id, environment, client_id, subject, scopes, resource, approved_by, approved_at)
         VALUES ($1, $2, $3, $4, $5::text[], $6, $7, $8::timestamptz)`,
        [grantId, this.#config.environment, row.client_id, subject, [...approved], row.resource, operatorId, iso(now)]);
      const code = newCredential('code', this.#config.environment);
      await tx.query(
        `INSERT INTO idk.oauth_codes (code_hash, grant_id, environment, client_id, redirect_uri, code_challenge, created_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8::timestamptz)`,
        [digest(code), grantId, this.#config.environment, row.client_id, row.redirect_uri, row.code_challenge, iso(now),
          iso(now + CODE_SECONDS * 1000)]);
      await auditOperator(tx, operatorId, iso(now), 'admin.oauth.approve', grantId, {
        client: row.client_id, subject, scopes: approved, superseded: superseded.rowCount,
      });
      return { ...base, scopes: approved, code, grantId };
    });
  }

  /** Authorization code grant (OAuth 2.1 section 4.1.3) with PKCE. A reused code revokes its grant. */
  async exchangeCode(input: { clientId: string; code: unknown; redirectUri: unknown; verifier: unknown;
    resource: string | null }): Promise<IssuedTokens | TokenError> {
    if (!credentialFits(input.code, 'code', this.#config.environment)) return 'invalid_grant';
    const subject = this.#subjectOf(input.clientId);
    if (subject === undefined) return 'invalid_grant';
    const code = input.code;
    const now = this.#now();
    const outcome = await this.#db.transaction(this.#as(subject), async (tx): Promise<IssuedTokens | TokenError | 'reused'> => {
      const found = await tx.query<{ grant_id: string; client_id: string; redirect_uri: string; code_challenge: string;
        expires_at: string | Date; used_at: unknown }>(
        `SELECT grant_id, client_id, redirect_uri, code_challenge, expires_at, used_at FROM idk.oauth_codes
         WHERE code_hash = $1 AND environment = $2 FOR UPDATE`, [digest(code), this.#config.environment]);
      const row = found.rows[0];
      if (row === undefined || row.client_id !== input.clientId) return 'invalid_grant';
      if (row.used_at !== null) {
        await this.#revokeGrant(tx, row.grant_id, 'code-reused', now);
        await auditWorker(tx, subject, iso(now), 'oauth.code.reuse', row.grant_id, {});
        return 'reused';
      }
      if (past(row.expires_at, now) || row.redirect_uri !== input.redirectUri ||
          !pkceMatches(input.verifier, row.code_challenge)) {
        return 'invalid_grant';
      }
      await tx.query('UPDATE idk.oauth_codes SET used_at = $2::timestamptz WHERE code_hash = $1', [digest(code), iso(now)]);
      const grant = await this.#grant(tx, row.grant_id);
      if (grant === null) return 'invalid_grant';
      if (input.resource !== null && input.resource !== grant.resource) return 'invalid_target';
      const issued = await this.#issue(tx, grant, grant.scopes, now);
      await auditWorker(tx, subject, iso(now), 'oauth.token.issue', grant.id, { grant: 'authorization_code' });
      return issued;
    });
    return outcome === 'reused' ? 'invalid_grant' : outcome;
  }

  /**
   * Refresh token grant. A link stays on until an operator turns it off (founder, 2026-12-17), so the
   * refresh token neither expires nor rotates: a client that refreshes twice at once, or loses an
   * answer, keeps its link. This gives up the reuse detection OAuth 2.1 section 4.3.1 asks for with a
   * public client; the bot's own switch and revocation are what end a link.
   */
  async refresh(input: { clientId: string; refreshToken: unknown; scope: readonly string[] | null; resource: string | null }):
    Promise<IssuedTokens | TokenError> {
    if (!credentialFits(input.refreshToken, 'refresh', this.#config.environment)) return 'invalid_grant';
    const subject = this.#subjectOf(input.clientId);
    if (subject === undefined) return 'invalid_grant';
    const token = input.refreshToken;
    const now = this.#now();
    return this.#db.transaction(this.#as(subject), async (tx): Promise<IssuedTokens | TokenError> => {
      const found = await tx.query<{ grant_id: string; scopes: string[]; rotated_at: unknown; revoked_at: unknown }>(
        `SELECT grant_id, scopes, rotated_at, revoked_at FROM idk.oauth_tokens
         WHERE token_hash = $1 AND environment = $2 AND kind = 'refresh'`, [digest(token), this.#config.environment]);
      const row = found.rows[0];
      if (row === undefined) return 'invalid_grant';
      const grant = await this.#grant(tx, row.grant_id);
      if (grant === null || grant.client_id !== input.clientId) return 'invalid_grant';
      if (row.rotated_at !== null || row.revoked_at !== null) return 'invalid_grant';
      if (input.resource !== null && input.resource !== grant.resource) return 'invalid_target';
      const scopes = input.scope ?? row.scopes;
      if (scopes.length === 0 || scopes.some((s) => !row.scopes.includes(s))) return 'invalid_scope';
      const issued = await this.#issue(tx, grant, scopes, now, token);
      await auditWorker(tx, subject, iso(now), 'oauth.token.refresh', grant.id, {});
      return issued;
    });
  }

  /**
   * Token revocation (RFC 7009). A refresh token takes its whole grant with it; an access token
   * goes alone. Unknown tokens, and tokens of another client, change nothing.
   */
  async revoke(clientId: string, token: unknown): Promise<void> {
    const kind = credentialFits(token, 'refresh', this.#config.environment) ? 'refresh'
      : credentialFits(token, 'access', this.#config.environment) ? 'access' : null;
    const subject = this.#subjectOf(clientId);
    if (kind === null || typeof token !== 'string' || subject === undefined) return;
    const now = this.#now();
    await this.#db.transaction(this.#as(subject), async (tx) => {
      const found = await tx.query<{ grant_id: string; client_id: string }>(
        `SELECT t.grant_id, g.client_id FROM idk.oauth_tokens t JOIN idk.oauth_grants g ON g.id = t.grant_id
         WHERE t.token_hash = $1 AND t.environment = $2 AND t.kind = $3`, [digest(token), this.#config.environment, kind]);
      const row = found.rows[0];
      if (row === undefined || row.client_id !== clientId) return;
      if (kind === 'refresh') await this.#revokeGrant(tx, row.grant_id, 'revoked', now);
      else {
        await tx.query('UPDATE idk.oauth_tokens SET revoked_at = $2::timestamptz WHERE token_hash = $1 AND revoked_at IS NULL',
          [digest(token), iso(now)]);
      }
      await auditWorker(tx, subject, iso(now), 'oauth.revoke', row.grant_id, { kind });
    });
  }

  /** A live access token of this environment, with its live grant, or null. */
  async verifyAccess(token: string): Promise<VerifiedAccess | null> {
    if (!credentialFits(token, 'access', this.#config.environment)) return null;
    try {
      return await this.#db.transaction(this.#lookup, async (tx) => {
        const found = await tx.query<{ grant_id: string; scopes: string[]; expires_at: string | Date; revoked_at: unknown;
          client_id: string; subject: string; resource: string; grant_revoked: unknown }>(
          `SELECT t.grant_id, t.scopes, t.expires_at, t.revoked_at, g.client_id, g.subject, g.resource,
             g.revoked_at AS grant_revoked
           FROM idk.oauth_tokens t JOIN idk.oauth_grants g ON g.id = t.grant_id
           WHERE t.token_hash = $1 AND t.environment = $2 AND g.environment = $2 AND t.kind = 'access'`,
          [digest(token), this.#config.environment]);
        const row = found.rows[0];
        if (row === undefined || row.revoked_at !== null || row.grant_revoked !== null || past(row.expires_at, this.#now())) {
          return null;
        }
        // The client must still be configured, and still act as the bot it was approved for.
        if (this.#subjectOf(row.client_id) !== row.subject) return null;
        return { grantId: row.grant_id, clientId: row.client_id, subject: row.subject, scopes: row.scopes, resource: row.resource };
      });
    } catch {
      return null;
    }
  }

  /** One audit row for an MCP tool call, as the linked bot. */
  async auditToolCall(access: VerifiedAccess, tool: string, detail: Record<string, unknown>): Promise<void> {
    await this.#db.transaction(this.#as(access.subject), (tx) =>
      auditWorker(tx, access.subject, iso(this.#now()), 'mcp.tool.call', tool, { grant: access.grantId, ...detail }));
  }

  /** Live grants, for the operator's view. */
  async listGrants(operatorId: string): Promise<Record<string, unknown>[]> {
    const scope: ActorScope = { role: 'worker', actorId: operatorId, audiences: [] };
    return this.#db.transaction(scope, async (tx) => {
      const found = await tx.query<{ id: string; client_id: string; subject: string; scopes: string[]; approved_by: string;
        approved_at: string | Date }>(
        `SELECT id, client_id, subject, scopes, approved_by, approved_at FROM idk.oauth_grants
         WHERE environment = $1 AND revoked_at IS NULL ORDER BY approved_at DESC LIMIT 50`, [this.#config.environment]);
      await auditOperator(tx, operatorId, iso(this.#now()), 'admin.oauth.list', 'grants', { count: found.rows.length });
      return found.rows.map((r) => ({
        id: r.id, clientId: r.client_id, subject: r.subject, scopes: r.scopes, approvedBy: r.approved_by,
        approvedAt: (r.approved_at instanceof Date ? r.approved_at : new Date(r.approved_at)).toISOString(),
      }));
    });
  }

  /** An operator revokes one grant and every token it holds. */
  async operatorRevoke(operatorId: string, grantId: string): Promise<boolean> {
    const scope: ActorScope = { role: 'worker', actorId: operatorId, audiences: [] };
    const now = this.#now();
    return this.#db.transaction(scope, async (tx) => {
      const found = await tx.query('SELECT 1 FROM idk.oauth_grants WHERE id = $1 AND environment = $2 AND revoked_at IS NULL',
        [grantId, this.#config.environment]);
      if (found.rows.length === 0) return false;
      await this.#revokeGrant(tx, grantId, 'operator', now);
      await auditOperator(tx, operatorId, iso(now), 'admin.oauth.revoke', grantId, {});
      return true;
    });
  }

  /** Every configured bot: whether it is on, and whether anything is linked to it. */
  async listBots(operatorId: string): Promise<BotState[]> {
    return this.#db.transaction(this.#as(operatorId), async (tx) => {
      const off = await tx.query<{ name: string }>('SELECT name FROM idk.kill_switches WHERE engaged');
      const live = await tx.query<{ client_id: string; subject: string }>(
        'SELECT client_id, subject FROM idk.oauth_grants WHERE environment = $1 AND revoked_at IS NULL', [this.#config.environment]);
      const names = new Set(off.rows.map((row) => row.name));
      return this.#config.identities.map(({ subject, name, clientIds }) => ({ subject, name, on: !names.has(botSwitch(subject)),
        linked: live.rows.some((row) => row.subject === subject && clientIds.includes(row.client_id)) }));
    });
  }

  /** Turns one bot on or off, as the operator. Its link is kept, so turning it on again needs no new approval. */
  async setBot(operatorId: string, subject: string, on: boolean): Promise<void> {
    const now = iso(this.#now());
    await this.#db.transaction(this.#as(operatorId), async (tx) => {
      await tx.query(`INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at) VALUES ($1, $2, '', $3, $4::timestamptz)
        ON CONFLICT (name) DO UPDATE SET engaged = excluded.engaged, reason = '', set_by = excluded.set_by, set_at = excluded.set_at`,
      [botSwitch(subject), !on, operatorId, now]);
      await auditOperator(tx, operatorId, now, on ? 'admin.bot.on' : 'admin.bot.off', subject, {});
    });
  }

  async #grant(tx: Queryable, id: string): Promise<GrantRow | null> {
    const found = await tx.query<GrantRow>(
      `SELECT id, client_id, subject, scopes, resource, revoked_at FROM idk.oauth_grants
       WHERE id = $1 AND environment = $2`, [id, this.#config.environment]);
    const row = found.rows[0];
    return row === undefined || row.revoked_at !== null || this.#subjectOf(row.client_id) !== row.subject ? null : row;
  }

  async #revokeGrant(tx: Queryable, grantId: string, reason: string, now: number): Promise<void> {
    await tx.query(
      `UPDATE idk.oauth_grants SET revoked_at = $2::timestamptz, revoked_reason = $3 WHERE id = $1 AND revoked_at IS NULL`,
      [grantId, iso(now), reason]);
    await tx.query(
      'UPDATE idk.oauth_tokens SET revoked_at = $2::timestamptz WHERE grant_id = $1 AND revoked_at IS NULL', [grantId, iso(now)]);
  }

  async #issue(tx: Queryable, grant: GrantRow, scopes: readonly string[], now: number, current?: string): Promise<IssuedTokens> {
    const access = newCredential('access', this.#config.environment);
    const accessScopes = scopes.filter((s) => s !== OFFLINE_ACCESS);
    const insert = (token: string, kind: 'access' | 'refresh', tokenScopes: readonly string[], expiresAt: string) => tx.query(
      `INSERT INTO idk.oauth_tokens (token_hash, grant_id, environment, kind, scopes, issued_at, expires_at)
       VALUES ($1, $2, $3, $4, $5::text[], $6::timestamptz, $7::timestamptz)`,
      [digest(token), grant.id, this.#config.environment, kind, [...tokenScopes], iso(now), expiresAt]);
    await insert(access, 'access', accessScopes, iso(now + this.#config.accessTokenSeconds * 1000));
    let refreshToken: string | null = current ?? null;
    // Refresh tokens only when the operator granted offline access (the ChatGPT help centre's
    // documented way to ask for them).
    if (refreshToken === null && scopes.includes(OFFLINE_ACCESS)) {
      refreshToken = newCredential('refresh', this.#config.environment);
      await insert(refreshToken, 'refresh', scopes, NEVER);
    }
    return { accessToken: access, expiresIn: this.#config.accessTokenSeconds, refreshToken, scopes };
  }
}

async function auditWorker(tx: Queryable, subject: string, at: string, action: string, targetId: string,
  detail: Record<string, unknown>): Promise<void> {
  await tx.query(`INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id, detail)
    VALUES ($1::timestamptz, 'worker', $2, $3, $4, $5, $6::jsonb)`,
  [at, subject, action, action.startsWith('mcp.') ? 'mcp-tool' : 'oauth-grant', targetId, JSON.stringify(detail)]);
}

/** Operator actions on the worker login, as the operator: 0010's `admin.*` audit policy. */
async function auditOperator(tx: Queryable, operatorId: string, at: string, action: string, targetId: string,
  detail: Record<string, unknown>): Promise<void> {
  await tx.query(`INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id, detail)
    VALUES ($1::timestamptz, 'person', $2, $3, 'oauth-grant', $4, $5::jsonb)`,
  [at, operatorId, action, targetId, JSON.stringify(detail)]);
}
