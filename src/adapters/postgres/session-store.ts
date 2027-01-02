import { createHash } from 'node:crypto';
import type { ActorScope, Database, Queryable } from '../../ports/idk/database.js';
import type { FieldBinding, FieldCipher } from '../../ports/idk/encryption.js';
import {
  assertValidChange,
  assertValidTtlSeconds,
  StateStoreUnavailableError,
  type ConditionalChange,
  type StateStore,
  type StateStoreWriteOptions,
} from '../../ports/state-store.js';

/**
 * idk's person sessions and pending sign-ins, in Postgres (`idk.sessions`, migration 0017), so idk
 * needs no Redis. Ask Rock keeps its own Upstash store.
 *
 * - Keys are stored as their SHA-256 (hex). The identity lane already puts only a hash of the
 *   session id in the key, so the row holds a hash of a hash.
 * - Values are sealed with the environment's key, bound to the environment and the key hash, so
 *   the database never holds a Rock person id, a name or a PKCE verifier in clear, and a value
 *   copied to another row does not open. A value that does not open counts as absent.
 * - Everything goes through migration 0017's functions, on the interactive login, which may touch
 *   one exact key hash at a time and can never list or scan sessions. The transaction carries a
 *   fixed actor that is not a person id, because nobody is known yet when a session is read.
 * - Every entry expires, within a day unless the store was built with a longer limit: this is a
 *   store for sign-in state, not a general one. A write without a ttl, or with a longer one, is refused.
 * - `applyIfUnchanged` (and so `setIfAbsent`) locks every key it names for the rest of its
 *   transaction, reads, compares and writes in that one transaction. Every other write takes the
 *   same lock, so of any number of concurrent writers exactly one wins, as with Redis.
 */
export const SESSION_STORE_ACTOR = 'idk:session-store';
export const MAX_SESSION_STORE_TTL_SECONDS = 24 * 60 * 60;
/** For connected assistants only (migration 0030), which stay connected between uses. */
export const MAX_LINK_STORE_TTL_SECONDS = 90 * 24 * 60 * 60;

const SCOPE: ActorScope = { role: 'app', actorId: SESSION_STORE_ACTOR, audiences: [] };

export interface PostgresSessionStoreOptions {
  readonly db: Database;
  /** The environment's key for private content (`IDK_DATA_KEYS`). */
  readonly cipher: FieldCipher;
  /** Every row names it and every lookup filters on it. */
  readonly environment: 'preview' | 'production';
  readonly now?: () => number;
  /** A day unless given: `MAX_LINK_STORE_TTL_SECONDS` for the store that holds connected assistants. */
  readonly maxTtlSeconds?: number;
}

interface Row {
  key_hash: string;
  value_header: Uint8Array;
  value_body: Uint8Array;
}

const hashOf = (key: string): string => createHash('sha256').update(key, 'utf8').digest('hex');
const iso = (ms: number): string => new Date(ms).toISOString();

function requireTtl(ttlSeconds: number | undefined, max: number): number {
  assertValidTtlSeconds(ttlSeconds);
  if (ttlSeconds === undefined || ttlSeconds > max) {
    throw new RangeError(`Every session entry expires, within ${String(max)} seconds.`);
  }
  return ttlSeconds;
}

interface Sealed {
  readonly header: Uint8Array;
  readonly body: Uint8Array;
}

export class PostgresSessionStore implements StateStore {
  readonly #db: Database;
  readonly #cipher: FieldCipher;
  readonly #environment: 'preview' | 'production';
  readonly #now: () => number;
  readonly #maxTtl: number;

  constructor(options: PostgresSessionStoreOptions) {
    this.#db = options.db;
    this.#cipher = options.cipher;
    this.#environment = options.environment;
    this.#now = options.now ?? Date.now;
    this.#maxTtl = options.maxTtlSeconds ?? MAX_SESSION_STORE_TTL_SECONDS;
  }

  async get(key: string): Promise<string | null> {
    const hash = hashOf(key);
    const values = await this.#run((tx) => this.#read(tx, [hash]));
    return values.get(hash) ?? null;
  }

  async set(key: string, value: string, options?: StateStoreWriteOptions): Promise<void> {
    const ttl = requireTtl(options?.ttlSeconds, this.#maxTtl);
    const hash = hashOf(key);
    const sealed = await this.#seal(hash, value);
    await this.#run((tx) => this.#put(tx, hash, sealed, ttl));
  }

  setIfAbsent(key: string, value: string, options?: StateStoreWriteOptions): Promise<boolean> {
    return this.applyIfUnchanged({
      expect: [{ key, value: null }],
      write: [{ key, value, ...(options?.ttlSeconds === undefined ? {} : { ttlSeconds: options.ttlSeconds }) }],
    });
  }

  async delete(key: string): Promise<void> {
    const hash = hashOf(key);
    await this.#run((tx) => tx.query('SELECT idk.session_remove($1, $2)', [this.#environment, hash]));
  }

  async applyIfUnchanged(change: ConditionalChange): Promise<boolean> {
    assertValidChange(change);
    // Refused before anything is sealed or read, as the other stores refuse a bad expiry.
    const writes: { hash: string; ttl: number; value: string | null }[] = change.write.map((w) => ({
      hash: hashOf(w.key),
      value: w.value,
      ttl: w.value === null ? 0 : requireTtl(w.ttlSeconds, this.#maxTtl),
    }));
    const sealed = await Promise.all(writes.map(async (w) => (w.value === null ? null : this.#seal(w.hash, w.value))));
    const expected = change.expect.map((e) => ({ hash: hashOf(e.key), value: e.value }));
    const keys = [...new Set([...expected.map((e) => e.hash), ...writes.map((w) => w.hash)])];
    return this.#run(async (tx) => {
      await tx.query('SELECT idk.session_lock($1, $2::text[])', [this.#environment, keys]);
      const current = expected.length === 0 ? new Map<string, string>() : await this.#read(tx, [...new Set(expected.map((e) => e.hash))]);
      for (const e of expected) {
        if ((current.get(e.hash) ?? null) !== e.value) return false;
      }
      for (const [index, w] of writes.entries()) {
        const value = sealed[index];
        if (value === null || value === undefined) {
          await tx.query('SELECT idk.session_remove($1, $2)', [this.#environment, w.hash]);
        } else {
          await this.#put(tx, w.hash, value, w.ttl);
        }
      }
      return true;
    });
  }

  #binding(hash: string): FieldBinding {
    return { table: 'sessions', column: 'value', ownerId: this.#environment, recordId: hash };
  }

  async #seal(hash: string, value: string): Promise<Sealed> {
    const envelope = await this.#cipher.seal(new TextEncoder().encode(value), this.#binding(hash));
    return { header: envelope.header, body: envelope.body };
  }

  /** The live values for these hashes that open. A value that does not open is left out (absent). */
  async #read(tx: Queryable, hashes: readonly string[]): Promise<Map<string, string>> {
    const rows = await tx.query<Row>(
      'SELECT key_hash, value_header, value_body FROM idk.session_read($1, $2::text[], $3::timestamptz)',
      [this.#environment, hashes, iso(this.#now())]);
    const values = new Map<string, string>();
    for (const row of rows.rows) {
      try {
        const plain = await this.#cipher.open(
          { header: new Uint8Array(row.value_header), body: new Uint8Array(row.value_body) }, this.#binding(row.key_hash));
        values.set(row.key_hash, new TextDecoder('utf-8', { fatal: true }).decode(plain));
      } catch {
        // Tampered, moved, sealed elsewhere, or its key is gone: as if it were not there.
      }
    }
    return values;
  }

  async #put(tx: Queryable, hash: string, sealed: Sealed, ttlSeconds: number): Promise<void> {
    const now = this.#now();
    await tx.query('SELECT idk.session_put($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz)', [
      this.#environment, hash, sealed.header, sealed.body, this.#cipher.activeKeyId, iso(now), iso(now + ttlSeconds * 1000),
    ]);
  }

  async #run<T>(work: (tx: Queryable) => Promise<T>): Promise<T> {
    try {
      return await this.#db.transaction(SCOPE, work);
    } catch (error) {
      throw new StateStoreUnavailableError(`The session store could not be used${error instanceof Error ? ` (${error.name})` : ''}.`,
        { cause: error });
    }
  }
}
