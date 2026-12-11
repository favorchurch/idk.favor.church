import { EncryptionRefusedError, type Envelope, type FieldBinding, type FieldCipher } from '../../ports/idk/encryption.js';

/**
 * Private content at rest (privacy audit option B, migration 0013). Every private column is
 * written as ciphertext through this module and read back through it; the database never sees the
 * plaintext, and a database administrator who reads, copies or moves a value gets nothing the
 * application will open.
 *
 * A sealed column holds one envelope: a two-byte header length, the header (the value's own data
 * key, wrapped by the environment key) and the body (nonce, tag, ciphertext). The row's `key_id`
 * names the oldest environment key any of its envelopes may still need, so the rewrap job can find
 * it. Attachment bytes are the exception: their body is the stored object and only their header is
 * in the row (`attachments.bytes_header`), so dropping the header shreds every copy of the file.
 *
 * Each value is bound to its table, column, owner and record. Where a record lives inside a parent
 * (a message in a conversation, an answer on a question), the parent is part of the record id, so
 * a value moved to another parent does not open either.
 */

/** A value that cannot be opened here: tampered, moved, sealed elsewhere, or its key is gone. */
export class Withheld extends Error {
  constructor(readonly reason: string) {
    super(`A sealed value was withheld (${reason}).`);
    this.name = 'Withheld';
  }
}

const HEADER_LENGTH_BYTES = 2;

export function packEnvelope(envelope: Envelope): Buffer {
  const length = Buffer.alloc(HEADER_LENGTH_BYTES);
  length.writeUInt16BE(envelope.header.byteLength);
  return Buffer.concat([length, envelope.header, envelope.body]);
}

export function unpackEnvelope(stored: Uint8Array): Envelope {
  const bytes = Buffer.from(stored.buffer, stored.byteOffset, stored.byteLength);
  if (bytes.length < HEADER_LENGTH_BYTES) throw new Withheld('malformed');
  const headerLength = bytes.readUInt16BE(0);
  const bodyAt = HEADER_LENGTH_BYTES + headerLength;
  if (headerLength === 0 || bytes.length <= bodyAt) throw new Withheld('malformed');
  return { header: bytes.subarray(HEADER_LENGTH_BYTES, bodyAt), body: bytes.subarray(bodyAt) };
}

const isBytes = (value: unknown): value is Uint8Array => value instanceof Uint8Array;

/** Where each private value belongs. One place, so the writers, readers and the rewrap job agree. */
export const at = {
  conversationTitle: (ownerId: string, id: string): FieldBinding =>
    ({ table: 'conversations', column: 'title', ownerId, recordId: id }),
  messageBody: (ownerId: string, conversationId: string, id: string): FieldBinding =>
    ({ table: 'messages', column: 'body', ownerId, recordId: `${conversationId}/${id}` }),
  messageDetail: (ownerId: string, conversationId: string, id: string): FieldBinding =>
    ({ table: 'messages', column: 'detail', ownerId, recordId: `${conversationId}/${id}` }),
  attachmentName: (ownerId: string, id: string): FieldBinding =>
    ({ table: 'attachments', column: 'name', ownerId, recordId: id }),
  attachmentBytes: (ownerId: string, id: string): FieldBinding =>
    ({ table: 'attachments', column: 'bytes', ownerId, recordId: id }),
  draft: (column: 'title' | 'fields' | 'unknowns', ownerId: string, id: string): FieldBinding =>
    ({ table: 'request_drafts', column, ownerId, recordId: id }),
  receipt: (column: 'question' | 'shared_files', ownerId: string, id: string): FieldBinding =>
    ({ table: 'gap_receipts', column, ownerId, recordId: id }),
  /** A question's payload belongs to the person who sent it (the receipt's owner). */
  casePayload: (askerId: string, id: string): FieldBinding =>
    ({ table: 'gap_cases', column: 'payload', ownerId: askerId, recordId: id }),
  /** The model API key the operator stored. Bound to its environment: it opens nowhere else. */
  modelCredential: (environment: string): FieldBinding =>
    ({ table: 'model_credential', column: 'api_key', ownerId: 'service:model', recordId: environment }),
  adminCredential: (environment: string): FieldBinding =>
    ({ table: 'admin_credential', column: 'api_key', ownerId: 'service:admin-analytics', recordId: environment }),
  /** An operator's answer belongs to the operator who wrote it, on that one question. */
  answerBody: (contributorId: string, caseId: string, id: string): FieldBinding =>
    ({ table: 'gap_answers', column: 'body', ownerId: contributorId, recordId: `${caseId}/${id}` }),
} as const;

/**
 * Seals and opens private values for the service. Every refusal becomes {@link Withheld}: callers
 * leave the row out (or answer as if it did not exist) and never show a partial value.
 */
export class Sealer {
  constructor(readonly cipher: FieldCipher) {}

  /** The key id new rows record in `key_id`. */
  get keyId(): string {
    return this.cipher.activeKeyId;
  }

  async text(value: string, binding: FieldBinding): Promise<Buffer> {
    return packEnvelope(await this.cipher.seal(new TextEncoder().encode(value), binding));
  }

  async json(value: unknown, binding: FieldBinding): Promise<Buffer> {
    return this.text(JSON.stringify(value), binding);
  }

  async openText(stored: unknown, binding: FieldBinding): Promise<string> {
    if (!isBytes(stored)) throw new Withheld('missing');
    const plaintext = await this.#open(unpackEnvelope(stored), binding);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(plaintext);
    } catch {
      throw new Withheld('malformed');
    }
  }

  async openJson<T>(stored: unknown, binding: FieldBinding): Promise<T> {
    const text = await this.openText(stored, binding);
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Withheld('malformed');
    }
  }

  /** Attachment bytes: the body is the object to store, the header stays in the row. */
  async bytes(value: Uint8Array, binding: FieldBinding): Promise<{ header: Buffer; body: Buffer }> {
    const envelope = await this.cipher.seal(value, binding);
    return { header: Buffer.from(envelope.header), body: Buffer.from(envelope.body) };
  }

  async openBytes(header: unknown, body: Uint8Array, binding: FieldBinding): Promise<Uint8Array> {
    if (!isBytes(header)) throw new Withheld('shredded');
    return this.#open({ header, body }, binding);
  }

  async #open(envelope: Envelope, binding: FieldBinding): Promise<Uint8Array> {
    try {
      return await this.cipher.open(envelope, binding);
    } catch (error) {
      if (error instanceof EncryptionRefusedError) throw new Withheld(error.refusal);
      throw error;
    }
  }
}

/** The value, or null when it is withheld. Any other failure still throws. */
export async function unlessWithheld<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Withheld) return null;
    throw error;
  }
}
