import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { DeviceKey } from '../../../contract/idk.js';
import type { Database, Queryable } from '../../../ports/idk/database.js';
import type { PersonContext } from '../../../ports/idk/request-context.js';
import { scopeOf } from '../ask/conversations.js';
import { base64url, verifyAssertion, verifyRegistration, WebAuthnRefused, type Expected } from './webauthn.js';

/**
 * Passkeys for device protection (migration 0018). idk issues the challenge, the browser runs the
 * ceremony and asks the passkey for its PRF output, and the service checks the signed response.
 * Only the credential id and public key are kept. The PRF output, which the browser turns into the
 * person's encryption key, is never sent here, and nothing kept here can produce it.
 */

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
/** Enough for a phone, a laptop and a spare security key, with room to replace them. */
export const DEVICE_KEYS_MAX = 10;

const B64URL = z.string().min(1).max(8192).regex(/^[A-Za-z0-9_-]+$/);

export const ChallengeBodySchema = z.object({ purpose: z.enum(['register', 'assert']) }).strict();

export const RegisterBodySchema = z.object({
  challengeId: z.uuid(),
  credentialId: B64URL,
  clientDataJSON: B64URL,
  attestationObject: B64URL,
  /** The browser says the passkey gave a PRF result. Without one there is no key, so no device protection. */
  prf: z.literal(true),
}).strict();
export type RegisterBody = z.infer<typeof RegisterBodySchema>;

export const AssertBodySchema = z.object({
  challengeId: z.uuid(),
  credentialId: B64URL,
  clientDataJSON: B64URL,
  authenticatorData: B64URL,
  signature: B64URL,
}).strict();
export type AssertBody = z.infer<typeof AssertBodySchema>;

export interface Challenge {
  readonly challengeId: string;
  readonly challenge: string;
  readonly rpId: string;
  /** A stable handle for the passkey's account, derived from the person id. Not their name or id. */
  readonly user: { readonly id: string; readonly name: string; readonly displayName: string };
  /** The person's active passkeys, for `allowCredentials` / `excludeCredentials`. */
  readonly credentials: readonly { readonly id: string; readonly deviceKeyId: string }[];
}

interface KeyRow {
  id: string;
  credential_id: Uint8Array;
  public_key: Uint8Array;
  sign_count: string | number;
  created_at: Date | string;
  last_used_at: Date | string | null;
  disabled_at: Date | string | null;
}

const iso = (value: Date | string | null) => (value === null ? null : (value instanceof Date ? value : new Date(value)).toISOString());

export function deviceKeyView(row: KeyRow): DeviceKey {
  return {
    id: row.id,
    credentialId: base64url.encode(row.credential_id),
    createdAt: iso(row.created_at) ?? '',
    lastUsedAt: iso(row.last_used_at),
    disabled: row.disabled_at !== null,
  };
}

export async function deviceKeysOf(tx: Queryable, owner: string): Promise<DeviceKey[]> {
  const rows = await tx.query<KeyRow>(
    `SELECT id, credential_id, public_key, sign_count, created_at, last_used_at, disabled_at FROM idk.device_keys
     WHERE owner_id = $1 ORDER BY created_at, id`, [owner]);
  return rows.rows.map(deviceKeyView);
}

/** Whether a device key is the person's own and still turned on. A new device conversation needs one. */
export async function activeDeviceKey(tx: Queryable, owner: string, id: string): Promise<boolean> {
  // Held until the new conversation is written, so turning the key off at the same moment waits for
  // it, and a key already off is never bound to a new conversation.
  const rows = await tx.query(`SELECT 1 FROM idk.device_keys WHERE owner_id = $1 AND id = $2 AND disabled_at IS NULL FOR SHARE`, [owner, id]);
  return rows.rows.length > 0;
}

export type KeyOutcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly status: number; readonly error: string };
const no = (status: number, error: string) => ({ ok: false as const, status, error });

/** The most challenges one person has open at once. */
export const OPEN_CHALLENGES = 5;

export class DeviceKeys {
  readonly #rp: { origin: string; rpId: string };

  constructor(private readonly db: Database, serviceOrigin: string, private readonly now: () => number, private readonly newId: () => string) {
    this.#rp = { origin: serviceOrigin, rpId: new URL(serviceOrigin).hostname };
  }

  async challenge(person: PersonContext, purpose: 'register' | 'assert'): Promise<Challenge> {
    const owner = person.principal.id;
    const id = this.newId();
    const bytes = randomBytes(32);
    const now = this.now();
    return this.db.transaction(scopeOf(person), async (tx) => {
      // Old challenges go: each is good once, for five minutes.
      await tx.query(`DELETE FROM idk.device_challenges WHERE owner_id = $1 AND (expires_at < $2 OR used_at IS NOT NULL)`,
        [owner, new Date(now).toISOString()]);
      // A few open at once is enough for a ceremony in each of a person's tabs. Asking again and
      // again keeps only the newest, rather than a row for every request.
      await tx.query(
        `DELETE FROM idk.device_challenges WHERE owner_id = $1 AND id IN (
           SELECT id FROM idk.device_challenges WHERE owner_id = $1 ORDER BY expires_at DESC, id DESC OFFSET $2)`,
        [owner, OPEN_CHALLENGES - 1]);
      await tx.query(`INSERT INTO idk.device_challenges (owner_id, id, challenge, purpose, expires_at) VALUES ($1, $2, $3, $4, $5)`,
        [owner, id, bytes, purpose, new Date(now + CHALLENGE_TTL_MS).toISOString()]);
      const keys = await tx.query<{ id: string; credential_id: Uint8Array }>(
        `SELECT id, credential_id FROM idk.device_keys WHERE owner_id = $1 AND disabled_at IS NULL ORDER BY created_at, id`, [owner]);
      return {
        challengeId: id,
        challenge: base64url.encode(bytes),
        rpId: this.#rp.rpId,
        user: {
          id: base64url.encode(createHash('sha256').update(`idk-device:${owner}`).digest()),
          name: `idk · ${person.firstName}`,
          displayName: person.displayName,
        },
        credentials: keys.rows.map((row) => ({ id: base64url.encode(row.credential_id), deviceKeyId: row.id })),
      };
    });
  }

  async register(person: PersonContext, body: RegisterBody): Promise<KeyOutcome<DeviceKey>> {
    const owner = person.principal.id;
    const now = new Date(this.now()).toISOString();
    return this.db.transaction(scopeOf(person), async (tx) => {
      const challenge = await this.#consume(tx, owner, body.challengeId, 'register', now);
      if (challenge === null) return no(409, 'challenge_expired');
      // One registration at a time per person: each holds its own challenge, so two at once could
      // each see room under the maximum and both be added.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('idk.device-keys:' || $1, 0))`, [owner]);
      const active = await tx.query<{ n: string }>(`SELECT count(*) AS n FROM idk.device_keys WHERE owner_id = $1 AND disabled_at IS NULL`, [owner]);
      if (Number(active.rows[0]?.n ?? 0) >= DEVICE_KEYS_MAX) return no(409, 'too_many_keys');
      let registered;
      try {
        registered = verifyRegistration({
          clientDataJSON: base64url.decode(body.clientDataJSON),
          attestationObject: base64url.decode(body.attestationObject),
        }, this.#expected(challenge));
      } catch (error) {
        if (error instanceof WebAuthnRefused) return no(422, `passkey_${error.code}`);
        throw error;
      }
      if (!registered.credentialId.equals(base64url.decode(body.credentialId))) return no(422, 'passkey_mismatch');
      const id = this.newId();
      // A credential id is unique across everyone. One already registered (by this person, or, if a
      // client replays another's, by anyone) is refused as a conflict, never as an error. The row it
      // collides with stays invisible to this person.
      const inserted = await tx.query<KeyRow>(
        `INSERT INTO idk.device_keys (owner_id, id, credential_id, public_key, algorithm, sign_count, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (credential_id) DO NOTHING
         RETURNING id, credential_id, public_key, sign_count, created_at, last_used_at, disabled_at`,
        [owner, id, registered.credentialId, registered.publicKey, registered.algorithm, registered.signCount, now]);
      if (inserted.rows.length === 0) return no(409, 'already_registered');
      await tx.query(
        `INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id)
         VALUES ($1::timestamptz, 'person', $2, 'privacy.device-key.add', 'device_key', $3)`, [now, owner, id]);
      const row = inserted.rows[0];
      if (row === undefined) throw new Error('The device key was not stored.');
      return { ok: true as const, value: deviceKeyView(row) };
    });
  }

  /** Checks that a passkey the person holds answered idk's challenge. Returns which device key it is. */
  async assert(person: PersonContext, body: AssertBody): Promise<KeyOutcome<{ deviceKeyId: string }>> {
    const owner = person.principal.id;
    const now = new Date(this.now()).toISOString();
    return this.db.transaction(scopeOf(person), async (tx) => {
      const challenge = await this.#consume(tx, owner, body.challengeId, 'assert', now);
      if (challenge === null) return no(409, 'challenge_expired');
      const found = await tx.query<KeyRow>(
        `SELECT id, credential_id, public_key, sign_count, created_at, last_used_at, disabled_at FROM idk.device_keys
         WHERE owner_id = $1 AND credential_id = $2 AND disabled_at IS NULL FOR UPDATE`, [owner, base64url.decode(body.credentialId)]);
      const key = found.rows[0];
      if (key === undefined) return no(404, 'not_found');
      let checked;
      try {
        checked = verifyAssertion({
          clientDataJSON: base64url.decode(body.clientDataJSON),
          authenticatorData: base64url.decode(body.authenticatorData),
          signature: base64url.decode(body.signature),
        }, { publicKey: Buffer.from(key.public_key), signCount: Number(key.sign_count) }, this.#expected(challenge));
      } catch (error) {
        if (error instanceof WebAuthnRefused) return no(422, `passkey_${error.code}`);
        throw error;
      }
      await tx.query(`UPDATE idk.device_keys SET sign_count = $3, last_used_at = $4 WHERE owner_id = $1 AND id = $2`,
        [owner, key.id, checked.signCount, now]);
      return { ok: true as const, value: { deviceKeyId: key.id } };
    });
  }

  /**
   * Turns a passkey off for idk. Disabled, never deleted: conversations sealed with it stay listed,
   * locked. idk cannot unlock them; the person can still delete them.
   */
  async disable(person: PersonContext, id: string): Promise<boolean> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return false;
    const owner = person.principal.id;
    const now = new Date(this.now()).toISOString();
    return this.db.transaction(scopeOf(person), async (tx) => {
      const done = await tx.query(`UPDATE idk.device_keys SET disabled_at = coalesce(disabled_at, $3) WHERE owner_id = $1 AND id = $2`,
        [owner, id, now]);
      if (done.rowCount === 0) return false;
      await tx.query(
        `INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id)
         VALUES ($1::timestamptz, 'person', $2, 'privacy.device-key.disable', 'device_key', $3)`, [now, owner, id]);
      return true;
    });
  }

  #expected(challenge: Uint8Array): Expected {
    return { challenge, origin: this.#rp.origin, rpId: this.#rp.rpId };
  }

  async #consume(tx: Queryable, owner: string, id: string, purpose: 'register' | 'assert', now: string): Promise<Uint8Array | null> {
    const used = await tx.query<{ challenge: Uint8Array }>(
      `UPDATE idk.device_challenges SET used_at = $4
       WHERE owner_id = $1 AND id = $2 AND purpose = $3 AND used_at IS NULL AND expires_at > $4 RETURNING challenge`,
      [owner, id, purpose, now]);
    return used.rows[0]?.challenge ?? null;
  }
}
