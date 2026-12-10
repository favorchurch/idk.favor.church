import { ModelAccessError, ModelUsageExhaustedError } from '../../../model-gateway/errors.js';
import { billingPeriodContaining } from '../../../model-gateway/spend-guard.js';
import type { StoredCredentialSource } from '../../../model-gateway/stored-credential-gateway.js';
import type { ActorScope, Database } from '../../../ports/idk/database.js';
import type { PersonContext } from '../../../ports/idk/request-context.js';
import { at, Sealer, unlessWithheld } from '../sealing.js';
import { NATIVE_ASK_SETTINGS } from '../ask/native-settings.js';

/**
 * The operator's model settings (migration 0019): the Anthropic API key, kept sealed, and whether
 * idk answers with the real model or the mock. See docs/architecture/idk-api.md, "Model".
 *
 * Who may do what, enforced by the database as well as here:
 *   - the operator path (`idk_worker` acting as a person with `operate`) sets, replaces and clears
 *     the key and turns the switch on or off. It can read when and by whom, never the key;
 *   - the runtime that answers a turn reads the key as its own scope ({@link MODEL_CREDENTIAL_SCOPE}),
 *     opens it in memory for one call and keeps nothing.
 * The key is never returned, logged, audited or echoed, in whole or in part, and the service makes
 * no call to the vendor to check it: a wrong key shows itself as the first failed answer.
 */

/** The service's own scope for reading the key at answer time. Never a person's. */
export const MODEL_CREDENTIAL_SCOPE: ActorScope = { role: 'app', actorId: 'service:model-credential', audiences: [] };

export const MODEL_CALLS = 'model-calls';

/** Light shape check only: one printable ASCII token, 8 to 512 characters. */
export const API_KEY_PATTERN = /^[\x21-\x7e]{8,512}$/;
export const ADMIN_KEY_PATTERN = /^sk-ant-admin[\x21-\x7e]{1,500}$/;

export interface ModelSettingsStatus {
  readonly credential: { readonly set: boolean; readonly setAt: string | null; readonly setBy: string | null };
  readonly adminCredential: { readonly set: boolean; readonly setAt: string | null; readonly setBy: string | null };
  /** Live answers are on: armed, and not stopped. */
  readonly live: boolean;
  /** idk stopped itself (the shared latch). Every turn is refused until an operator turns live on again. */
  readonly stopped: { readonly reason: string; readonly since: string } | null;
  /** Whether this deployment may answer live at all (`RI_MODEL_CALLS=enabled`). When false, `live` cannot be turned on. */
  readonly available: boolean;
  readonly providerExhausted: boolean;
  readonly budget: { readonly limitUsd: number; readonly spentUsd: number; readonly resetsOn: string };
  readonly model: string;
  readonly effort: string;
}

export type SetLive = { readonly kind: 'ok'; readonly live: boolean } | { readonly kind: 'key_not_set' } | { readonly kind: 'not_available' };

export interface ModelSettingsOptions {
  readonly db: Database;
  readonly sealer: Sealer;
  /** `preview` or `production`: the key is stored, and sealed, for exactly one. */
  readonly environment: 'preview' | 'production';
  /** True where the deployment's `RI_MODEL_CALLS` is `enabled`. */
  readonly available: boolean;
  readonly now?: () => number;
}

const iso = (value: Date | string) => (value instanceof Date ? value : new Date(value)).toISOString();

// Emergency SQL can put arbitrary text in reason. Only known, static reasons reach the API.
function stoppedReason(reason: string): string {
  switch (reason) {
    case 'a model call could not be settled in the spend ledger':
    case 'the spend ledger could not be read or written':
    case 'the spend ledger is not armed':
      return reason;
    default:
      return 'the shared model switch was stopped';
  }
}

export class ModelSettings {
  readonly #db: Database;
  readonly #sealer: Sealer;
  readonly #environment: 'preview' | 'production';
  readonly #available: boolean;
  readonly #now: () => number;

  constructor(options: ModelSettingsOptions) {
    this.#db = options.db;
    this.#sealer = options.sealer;
    this.#environment = options.environment;
    this.#available = options.available;
    this.#now = options.now ?? Date.now;
  }

  /** The operator's scope: the worker role, with their own person id as actor (as the traced read does). */
  static #operator(operator: PersonContext): ActorScope {
    if (!operator.capabilities.has('operate')) throw new ModelAccessError('Model settings require the operate capability.');
    return { role: 'worker', actorId: operator.principal.id, audiences: [] };
  }

  /** One writer at a time, so "turn on" cannot pass while "clear" is running. */
  static async #lock(tx: { query: (text: string, params?: readonly unknown[]) => Promise<unknown> }): Promise<void> {
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('idk.model-settings', 0))`);
  }

  async status(operator: PersonContext): Promise<ModelSettingsStatus> {
    const now = this.#now();
    const period = billingPeriodContaining(new Date(now), NATIVE_ASK_SETTINGS.resetDay);
    const key = period.start.toISOString().slice(0, 10);
    const read = await this.#db.transaction(ModelSettings.#operator(operator), async (tx) => {
      const credential = await tx.query<{ set_at: Date | string; set_by: string }>(
        `SELECT set_at, set_by FROM idk.model_credential WHERE environment = $1`, [this.#environment]);
      const adminCredential = await tx.query<{ set_at: Date | string; set_by: string }>(
        `SELECT set_at, set_by FROM idk.admin_credential WHERE environment = $1`, [this.#environment]);
      const latch = await tx.query<{ engaged: boolean; reason: string; set_at: Date | string }>(
        `SELECT engaged, reason, set_at FROM idk.kill_switches WHERE name = $1`, [MODEL_CALLS]);
      const exhausted = await tx.query<{ period_start: Date | string }>(
        `SELECT period_start FROM idk.provider_exhaustion WHERE environment = $1`, [this.#environment]);
      const spend = await tx.query<{ spent: string }>(
        `SELECT settled_micros + reserved_micros AS spent FROM idk.spend_periods WHERE period_start = $1`, [key]);
      return { credential: credential.rows[0], adminCredential: adminCredential.rows[0], exhausted: exhausted.rows[0], latch: latch.rows[0], spend: spend.rows[0] };
    });
    return {
      credential: read.credential === undefined
        ? { set: false, setAt: null, setBy: null }
        : { set: true, setAt: iso(read.credential.set_at), setBy: read.credential.set_by },
      adminCredential: read.adminCredential === undefined
        ? { set: false, setAt: null, setBy: null }
        : { set: true, setAt: iso(read.adminCredential.set_at), setBy: read.adminCredential.set_by },
      live: this.#available && read.latch !== undefined && !read.latch.engaged && read.credential !== undefined,
      stopped: read.latch?.engaged === true ? { reason: stoppedReason(read.latch.reason), since: iso(read.latch.set_at) } : null,
      available: this.#available,
      providerExhausted: read.exhausted !== undefined && iso(read.exhausted.period_start) === period.start.toISOString(),
      budget: {
        limitUsd: NATIVE_ASK_SETTINGS.monthlyLimitUsd,
        spentUsd: Number(read.spend?.spent ?? 0) / 1_000_000,
        resetsOn: period.end.toISOString().slice(0, 10),
      },
      model: NATIVE_ASK_SETTINGS.model,
      effort: NATIVE_ASK_SETTINGS.effort,
    };
  }

  /** Seal the analytics credential separately. The database records the audit event. */
  async setAdminCredential(operator: PersonContext, apiKey: string): Promise<void> {
    const scope = ModelSettings.#operator(operator);
    const sealed = await this.#sealer.text(apiKey, at.adminCredential(this.#environment));
    await this.#db.transaction(scope, async (tx) => {
      await ModelSettings.#lock(tx);
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('idk.usage-cache:' || $1, 0))`, [this.#environment]);
      await tx.query(`UPDATE idk.usage_cache SET spent_usd = NULL, updated_at = NULL, vendor_limit_usd = NULL, refresh_claim = NULL, last_attempt = '1970-01-01T00:00:00Z', failed = false WHERE environment = $1`, [this.#environment]);
      const params = [this.#environment, sealed, this.#sealer.keyId, new Date(this.#now()).toISOString(), operator.principal.id];
      const result = await tx.query(`UPDATE idk.admin_credential SET api_key_enc = $2, key_id = $3, set_at = $4, set_by = $5 WHERE environment = $1`, params);
      if (result.rowCount === 0) await tx.query(`INSERT INTO idk.admin_credential (environment, api_key_enc, key_id, set_at, set_by) VALUES ($1, $2, $3, $4, $5)`, params);
    });
  }

  async clearAdminCredential(operator: PersonContext): Promise<void> {
    await this.#db.transaction(ModelSettings.#operator(operator), async (tx) => {
      await ModelSettings.#lock(tx);
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('idk.usage-cache:' || $1, 0))`, [this.#environment]);
      await tx.query(`UPDATE idk.usage_cache SET spent_usd = NULL, updated_at = NULL, vendor_limit_usd = NULL, refresh_claim = NULL, last_attempt = '1970-01-01T00:00:00Z', failed = false WHERE environment = $1`, [this.#environment]);
      await tx.query(`DELETE FROM idk.admin_credential WHERE environment = $1`, [this.#environment]);
    });
  }

  async clearProviderExhaustion(operator: PersonContext): Promise<void> {
    await this.#db.transaction(ModelSettings.#operator(operator), async (tx) => {
      await tx.query(`DELETE FROM idk.provider_exhaustion WHERE environment = $1`, [this.#environment]);
    });
  }

  /** Seal and store the key, replacing any earlier one. Live answers keep their state. */
  async setCredential(operator: PersonContext, apiKey: string): Promise<void> {
    const scope = ModelSettings.#operator(operator);
    const sealed = await this.#sealer.text(apiKey, at.modelCredential(this.#environment));
    const at_ = new Date(this.#now()).toISOString();
    await this.#db.transaction(scope, async (tx) => {
      await ModelSettings.#lock(tx);
      const by = operator.principal.id;
      const updated = await tx.query(
        `UPDATE idk.model_credential SET api_key_enc = $2, key_id = $3, set_at = $4, set_by = $5 WHERE environment = $1`,
        [this.#environment, sealed, this.#sealer.keyId, at_, by]);
      if (updated.rowCount === 0) {
        await tx.query(
          `INSERT INTO idk.model_credential (environment, api_key_enc, key_id, set_at, set_by) VALUES ($1, $2, $3, $4, $5)`,
          [this.#environment, sealed, this.#sealer.keyId, at_, by]);
      }
    });
  }

  /**
   * Remove the key, and turn live answers off with it: an armed switch with no key behind it would
   * answer with the mock while saying it was live. A stopped switch is left as it is.
   */
  async clearCredential(operator: PersonContext): Promise<boolean> {
    return this.#db.transaction(ModelSettings.#operator(operator), async (tx) => {
      await ModelSettings.#lock(tx);
      const removed = await tx.query(`DELETE FROM idk.model_credential WHERE environment = $1`, [this.#environment]);
      await tx.query(`DELETE FROM idk.kill_switches WHERE name = $1 AND NOT engaged`, [MODEL_CALLS]);
      return removed.rowCount > 0;
    });
  }

  /**
   * Live answers on (arm the shared switch, which also re-arms one idk stopped) or off (disarm it;
   * turns are answered by the mock again). On needs a stored key and a deployment that may answer live.
   */
  async setLive(operator: PersonContext, on: boolean): Promise<SetLive> {
    return this.#db.transaction(ModelSettings.#operator(operator), async (tx) => {
      await ModelSettings.#lock(tx);
      if (!on) {
        // A stopped switch (idk's own latch) is not an operator's to lose by pressing "off".
        await tx.query(`DELETE FROM idk.kill_switches WHERE name = $1 AND NOT engaged`, [MODEL_CALLS]);
        return { kind: 'ok' as const, live: false };
      }
      if (!this.#available) return { kind: 'not_available' as const };
      const credential = await tx.query(`SELECT environment FROM idk.model_credential WHERE environment = $1`, [this.#environment]);
      if (credential.rows.length === 0) return { kind: 'key_not_set' as const };
      const by = operator.principal.id;
      const at_ = new Date(this.#now()).toISOString();
      await tx.query(
        `INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at) VALUES ($1, false, '', $2, $3)
         ON CONFLICT (name) DO UPDATE SET engaged = false, reason = '', set_by = EXCLUDED.set_by, set_at = EXCLUDED.set_at
         WHERE idk.kill_switches.engaged`, [MODEL_CALLS, by, at_]);
      return { kind: 'ok' as const, live: true };
    });
  }

  /**
   * What the gateway asks before each model call. On only when the switch is armed and a key is
   * stored; the key is opened here, in memory, for that call. A key that will not open is an error,
   * never a quiet fall back to the mock: staff would be answered by a model nobody chose.
   */
  readonly runtime: StoredCredentialSource = {
    read: async () => {
      if (!this.#available) return { on: false } as const;
      // Read both in one snapshot. An engaged latch must never fall through to a mock answer.
      const read = await this.#db.transaction(MODEL_CREDENTIAL_SCOPE, async (tx) => {
        const period = billingPeriodContaining(new Date(this.#now()), NATIVE_ASK_SETTINGS.resetDay);
        const exhausted = await tx.query(`SELECT 1 FROM idk.provider_exhaustion WHERE environment = $1 AND period_start = $2`, [this.#environment, period.start.toISOString()]);
        if (exhausted.rowCount > 0) throw new ModelUsageExhaustedError();
        const state = await tx.query<{ engaged: boolean; api_key_enc: unknown }>(
          `SELECT s.engaged, c.api_key_enc FROM idk.kill_switches s
           LEFT JOIN idk.model_credential c ON c.environment = $2 AND NOT s.engaged WHERE s.name = $1`,
          [MODEL_CALLS, this.#environment]);
        return state.rows[0];
      });
      if (read?.engaged === true) throw new ModelAccessError('The shared spend latch is engaged. No model was called.');
      if (read === undefined || read.api_key_enc === null) return { on: false } as const;
      const apiKey = await unlessWithheld(() => this.#sealer.openText(read.api_key_enc, at.modelCredential(this.#environment)));
      if (apiKey === null) throw new ModelAccessError("idk's stored model key could not be opened, so no model was called. Set the key again.");
      return { on: true, apiKey } as const;
    },
    markProviderExhausted: async () => {
      const period = billingPeriodContaining(new Date(this.#now()), NATIVE_ASK_SETTINGS.resetDay);
      try {
        await this.#db.transaction(MODEL_CREDENTIAL_SCOPE, (tx) => tx.query(
          `INSERT INTO idk.provider_exhaustion (environment, period_start, observed_at) VALUES ($1, $2, $3)
           ON CONFLICT (environment) DO UPDATE SET period_start = EXCLUDED.period_start, observed_at = EXCLUDED.observed_at`,
          [this.#environment, period.start.toISOString(), new Date(this.#now()).toISOString()]));
      } catch {
        // Failure to persist a billing stop must fail closed across instances where possible.
        await this.#db.transaction({ role: 'app', actorId: 'service:ask-spend', audiences: [] }, (tx) => tx.query(
          `INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at) VALUES ($1, true, $2, $3, now())
           ON CONFLICT (name) DO UPDATE SET engaged = true, reason = EXCLUDED.reason, set_by = EXCLUDED.set_by, set_at = EXCLUDED.set_at`,
          [MODEL_CALLS, 'the spend ledger could not be read or written', 'service:ask-spend']));
        throw new ModelUsageExhaustedError();
      }
    },
  };
}
