/**
 * Application-level encryption of private fields and attachment bytes (privacy audit,
 * internal design notes, option B). The service seals every private column
 * through this port (`src/service/idk/sealing.ts`, migration 0013); the database holds ciphertext
 * only. The environment key comes from `IDK_DATA_KEYS`, never from the database.
 *
 * Every value is sealed under its own random data key. The data key is wrapped by an environment
 * key (a key-encryption key) that lives outside the database, named by a key id so it can rotate.
 * Both layers are authenticated and bound to where the value belongs: the environment, the table,
 * the column, the owner and the record. A value moved to another row, another owner or another
 * environment does not open.
 *
 * An envelope has two parts so the caller can store them apart. The header holds the wrapped data
 * key and is small; the body holds the ciphertext. For a column both go in the row. For an
 * attachment the header stays in Postgres and the body goes to the object store, so deleting the
 * row's header makes every copy of the body (cache, store, backup) unreadable.
 */
export interface FieldBinding {
  /** The table, without schema: `messages`, `conversations`, `attachments`. */
  readonly table: string;
  /** The column the value belongs to: `body`, `title`, `bytes`. */
  readonly column: string;
  /** The person who owns the record. Changing a row's owner makes its value unreadable. */
  readonly ownerId: string;
  /** The record's own id. */
  readonly recordId: string;
}

export interface Envelope {
  /** Version, environment, key id and the wrapped data key. */
  readonly header: Uint8Array;
  /** Nonce, authentication tag and ciphertext. Unchanged by a rewrap. */
  readonly body: Uint8Array;
}

export interface FieldCipher {
  /** The environment this cipher's keys belong to. Values sealed elsewhere are refused. */
  readonly environment: string;
  /** The key id new values are wrapped with. Rotation rewraps everything else to it. */
  readonly activeKeyId: string;
  /**
   * Every key id this cipher holds, the active one included. Rotation only touches rows naming one
   * of these: on a database shared with another environment, that environment's rows are not ours.
   */
  readonly keyIds: readonly string[];
  /** Seal under a fresh data key wrapped by the active environment key. */
  seal(plaintext: Uint8Array, binding: FieldBinding): Promise<Envelope>;
  /** The plaintext, or an {@link EncryptionRefusedError}. Never a partial or unauthenticated result. */
  open(envelope: Envelope, binding: FieldBinding): Promise<Uint8Array>;
  /**
   * A new header for the same body, wrapped by the active key. Rotation rewraps headers only;
   * bodies, including attachment objects, are never rewritten.
   */
  rewrap(header: Uint8Array, binding: FieldBinding): Promise<Uint8Array>;
  /** The key id a header was wrapped with, so a rotation job can find what still needs rewrapping. */
  keyIdOf(header: Uint8Array): string;
}

/**
 * Why a value was not opened. `unauthentic` covers tampering and a value presented with the wrong
 * binding: authenticated encryption cannot tell those apart, and must not try.
 */
export type EncryptionRefusal = 'unauthentic' | 'unknown-key' | 'wrong-environment' | 'malformed';

export class EncryptionRefusedError extends Error {
  constructor(readonly refusal: EncryptionRefusal) {
    super(`Encrypted value refused: ${refusal}.`);
    this.name = 'EncryptionRefusedError';
  }
}
