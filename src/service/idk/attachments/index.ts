import { createHash } from 'node:crypto';
import { supportedUploadTypes, uploadLimitBytes } from '../../../domain/idk/attachments.js';
import type { Database, Queryable } from '../../../ports/idk/database.js';
import type { ObjectStore, UploadScanner } from '../../../ports/idk/object-store.js';
import type { PersonContext } from '../../../ports/idk/request-context.js';
import { at, unlessWithheld, type Sealer } from '../sealing.js';

/**
 * Files a person adds to a conversation (ADR 0018: kept 30 days, then really deleted). Supersedes
 * Sol's `src/service/idk/attachments.ts` and `attachment-purge.ts`, which stay only for their
 * port-level tests.
 *
 * The 30 days start when the file is stored (its row is created), not when it is read. Expiry is
 * enforced at every use: download, reading it for the model, attaching it to a request, filing it,
 * retrying a turn, and in the purge job, which deletes the object and every derivative and records
 * that the deletion was verified.
 *
 * Names and bytes are sealed (migration 0013). The object store only ever holds ciphertext; the
 * row holds the file's wrapped key (`bytes_header`). Removal and the 30-day purge destroy that key
 * first, so every copy of the object, in the store, a cache or a backup, is unreadable from then on
 * even before (or if never) the object itself is confirmed gone.
 */

export const KEPT_FOR_MS = 30 * 24 * 60 * 60 * 1000;

export interface AttachmentRow {
  readonly id: string;
  readonly owner_id: string;
  readonly conversation_id: string;
  readonly object_key: string;
  readonly media_type: string;
  readonly size_bytes: number | string;
  readonly created_at: Date;
  readonly expires_at: Date;
  readonly state: 'pending' | 'quarantined' | 'ready' | 'rejected' | 'purged';
  readonly cleanup_verified_at: Date | null;
  readonly delete_requested_at: Date | null;
  readonly name: string;
  readonly kind: 'image' | 'file';
  readonly message_id: string | null;
  /** The file's wrapped data key. Null once shredded. */
  readonly bytes_header: Uint8Array | null;
}

/** A file as stored: its name is sealed. */
export type StoredAttachment = Omit<AttachmentRow, 'name'> & { readonly name_enc: Uint8Array | null };

export const ATTACHMENT_COLUMNS = `id, owner_id, conversation_id, object_key, media_type, size_bytes, created_at, expires_at,
  state, cleanup_verified_at, delete_requested_at, name_enc, kind, message_id, bytes_header`;

/** The files whose names open. One that does not is withheld: left out, never shown or sent. */
export async function openAttachments(sealer: Sealer, rows: readonly StoredAttachment[]): Promise<AttachmentRow[]> {
  const opened: AttachmentRow[] = [];
  for (const row of rows) {
    const { name_enc: sealed, ...rest } = row;
    const name = await unlessWithheld(() => sealer.openText(sealed, at.attachmentName(row.owner_id, row.id)));
    if (name !== null) opened.push({ ...rest, name });
  }
  return opened;
}

/** Read files with `SELECT ${ATTACHMENT_COLUMNS}`, opened. */
export async function selectAttachments(
  tx: Queryable, sealer: Sealer, sql: string, params: readonly unknown[],
): Promise<AttachmentRow[]> {
  return openAttachments(sealer, (await tx.query<StoredAttachment>(sql, params)).rows);
}

/**
 * The file's bytes from the store, opened. Null if the object is gone, its key was shredded, or
 * the object does not open under this file's binding (moved, swapped or tampered).
 */
export async function readAttachmentBytes(sealer: Sealer, objects: ObjectStore, row: AttachmentRow): Promise<Uint8Array | null> {
  if (row.bytes_header === null) return null;
  const body = await objects.get(row.object_key);
  if (body === null) return null;
  return unlessWithheld(() => sealer.openBytes(row.bytes_header, body, at.attachmentBytes(row.owner_id, row.id)));
}

const time = (value: Date | string) => (value instanceof Date ? value.getTime() : Date.parse(value));

/** Usable now: scanned and stored, not removed, and inside its 30 days. Checked on the server at every use. */
export function attachmentUsable(row: AttachmentRow, now: number): boolean {
  return row.state === 'ready' && row.delete_requested_at === null && row.cleanup_verified_at === null &&
    now >= time(row.created_at) && now < time(row.expires_at);
}

export function attachmentExpired(row: AttachmentRow, now: number): boolean {
  return now >= time(row.expires_at);
}

/** The person's view of a file (contract `Attachment`). Never a key or an address. */
export function attachmentView(row: AttachmentRow, now: number) {
  const expired = attachmentExpired(row, now) || row.state === 'purged';
  const status = expired ? 'expired'
    : row.state === 'ready' ? 'ready'
      : row.state === 'pending' ? 'uploading'
        : row.state === 'quarantined' ? 'processing' : 'error';
  return {
    id: row.id,
    name: row.name,
    size: Number(row.size_bytes),
    kind: row.kind,
    type: row.media_type,
    status,
    keptUntil: new Date(time(row.expires_at)).toISOString(),
    progress: status === 'uploading' ? 0 : 1,
    ...(status === 'error' ? { error: 'This file could not be used.' } : {}),
  } as const;
}

/** True when the bytes start the way the declared type's files start. The name and the header are not trusted. */
export function bytesMatchType(bytes: Uint8Array, type: string): boolean {
  const starts = (...sig: number[]) => sig.every((byte, index) => bytes[index] === byte);
  switch (type) {
    case 'image/png': return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case 'image/jpeg': return starts(0xff, 0xd8, 0xff);
    case 'image/webp': return starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
    case 'application/pdf': return starts(0x25, 0x50, 0x44, 0x46, 0x2d);
    case 'text/plain': {
      if (bytes.includes(0)) return false;
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        return true;
      } catch {
        return false;
      }
    }
    default: return false;
  }
}

export type ReserveResult =
  | { readonly ok: true; readonly id: string; readonly uploadUrl: string; readonly keptUntil: string }
  | { readonly ok: false; readonly error: 'not_found' | 'too_large' | 'type_not_allowed' | 'invalid' | 'device_protected' };

export type UploadResult = { readonly ok: true } | { readonly ok: false; readonly error: 'not_found' | 'expired' | 'size_mismatch' | 'rejected' | 'already_uploaded' };

export class AttachmentService {
  constructor(
    private readonly db: Database,
    private readonly objects: ObjectStore,
    private readonly scanner: UploadScanner,
    private readonly sealer: Sealer,
    private readonly now: () => number,
    private readonly newId: () => string,
  ) {}

  #scope(person: PersonContext) {
    return { role: 'app' as const, actorId: person.principal.id, audiences: person.audiences };
  }

  /** Reserve a file. Its 30 days start now, set once, in the row. */
  async reserve(person: PersonContext, input: { conversationId: string; name: string; type: string; size: number }): Promise<ReserveResult> {
    const name = input.name.trim();
    if (name === '' || name.length > 255 || !Number.isSafeInteger(input.size) || input.size <= 0) return { ok: false, error: 'invalid' };
    if (input.size > uploadLimitBytes) return { ok: false, error: 'too_large' };
    if (!supportedUploadTypes.has(input.type)) return { ok: false, error: 'type_not_allowed' };
    const id = this.newId();
    const createdAt = new Date(this.now()).toISOString();
    return this.db.transaction(this.#scope(person), async (tx) => {
      const conversation = await tx.query<{ protection: string }>(
        // Shared lock: a delete of this conversation in flight waits, or this finds it gone.
        `SELECT protection FROM idk.conversations WHERE owner_id = $1 AND id = $2 AND deleted_at IS NULL FOR SHARE`,
        [person.principal.id, input.conversationId]);
      if (conversation.rows.length === 0) return { ok: false as const, error: 'not_found' as const };
      // A file would be sealed by the server, so a device-protected conversation takes none (0018).
      if (conversation.rows[0]?.protection === 'device') return { ok: false as const, error: 'device_protected' as const };
      const row = await tx.query<{ expires_at: Date }>(
        `INSERT INTO idk.attachments (id, owner_id, conversation_id, object_key, media_type, size_bytes, created_at,
           expires_at, state, name_enc, key_id, kind)
         VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $7::timestamptz + interval '720 hours', 'pending', $8, $9, $10)
         RETURNING expires_at`,
        [id, person.principal.id, input.conversationId, `attachments/${this.newId()}`, input.type, input.size, createdAt,
          await this.sealer.text(name, at.attachmentName(person.principal.id, id)), this.sealer.keyId,
          input.type.startsWith('image/') ? 'image' : 'file']);
      const keptUntil = new Date(time(row.rows[0]?.expires_at ?? createdAt)).toISOString();
      return { ok: true as const, id, uploadUrl: `/v1/attachments/${id}/content`, keptUntil };
    });
  }

  async upload(person: PersonContext, id: string, bytes: Uint8Array): Promise<UploadResult> {
    const row = await this.#owned(person, id);
    if (row === null || row.delete_requested_at !== null) return { ok: false, error: 'not_found' };
    if (row.state !== 'pending') return { ok: false, error: 'already_uploaded' };
    if (attachmentExpired(row, this.now())) return { ok: false, error: 'expired' };
    if (bytes.byteLength !== Number(row.size_bytes) || bytes.byteLength > uploadLimitBytes) return { ok: false, error: 'size_mismatch' };
    // Claim the file before anything is stored: of two uploads at once (a browser retry), only one
    // writes the object. Without this, the loser's clean-up removed the winner's bytes, or its later
    // write replaced them under the winner's header, and the file read as ready but unreadable.
    const claimed = await this.db.transaction(this.#scope(person), (tx) => tx.query(
      `UPDATE idk.attachments SET state = 'quarantined'
       WHERE id = $1 AND owner_id = $2 AND state = 'pending' AND delete_requested_at IS NULL AND expires_at > $3`,
      [id, person.principal.id, new Date(this.now()).toISOString()]));
    if (claimed.rowCount === 0) return { ok: false, error: 'already_uploaded' };
    const release = () => this.db.transaction(this.#scope(person), (tx) => tx.query(
      `UPDATE idk.attachments SET state = 'pending' WHERE id = $1 AND owner_id = $2 AND state = 'quarantined'`, [id, person.principal.id]));
    try {
      const clean = bytesMatchType(bytes, row.media_type) &&
        (await this.scanner.scan({ bytes, declaredType: row.media_type })) === 'clean';
      if (!clean) {
        await this.db.transaction(this.#scope(person), (tx) => tx.query(
          `UPDATE idk.attachments SET state = 'rejected' WHERE id = $1 AND owner_id = $2 AND state = 'quarantined'`, [id, person.principal.id]));
        return { ok: false, error: 'rejected' };
      }
      // Only ciphertext leaves this process. The digest is of what is stored, not of the file.
      const sealed = await this.sealer.bytes(bytes, at.attachmentBytes(person.principal.id, id));
      await this.objects.put(row.object_key, sealed.body, 'application/octet-stream');
      const sha256 = createHash('sha256').update(sealed.body).digest('hex');
      const updated = await this.db.transaction(this.#scope(person), (tx) => tx.query(
        `UPDATE idk.attachments SET state = 'ready', sha256 = $3, bytes_header = $5
         WHERE id = $1 AND owner_id = $2 AND state = 'quarantined' AND delete_requested_at IS NULL AND expires_at > $4`,
        [id, person.principal.id, sha256, new Date(this.now()).toISOString(), sealed.header]));
      if (updated.rowCount === 0) {
        // Removed or expired meanwhile: the bytes must not outlive the row's say-so. Only this upload
        // wrote them, because only this upload holds the claim. A removal that already recorded the
        // file as gone ran before these bytes existed, so if they can't be removed now the record is
        // taken back, and the purge job removes them on its next run.
        let gone: boolean;
        try {
          await this.objects.remove(row.object_key);
          gone = await this.objects.absenceVerified(row.object_key);
        } catch {
          gone = false;
        }
        if (!gone) {
          await this.db.transaction(this.#scope(person), (tx) => tx.query(
            // Not purged after all; never readable again (only a ready file is), and due for the purge job.
            `UPDATE idk.attachments SET state = 'rejected', cleanup_verified_at = NULL WHERE id = $1 AND owner_id = $2`, [id, person.principal.id]))
            .catch(() => undefined);
        }
        return { ok: false, error: 'not_found' };
      }
      return { ok: true };
    } catch (error) {
      // A failure part way (scanner, sealer or object store) leaves the file free to upload again.
      await release().catch(() => undefined);
      throw error;
    }
  }

  /** The bytes, only while the file is the person's own, ready and inside its 30 days. */
  async download(person: PersonContext, id: string): Promise<{ bytes: Uint8Array; type: string; name: string } | null> {
    const row = await this.#owned(person, id);
    if (row === null || !attachmentUsable(row, this.now())) return null;
    const bytes = await readAttachmentBytes(this.sealer, this.objects, row);
    // Checked again after the read: a file that expired during it is not handed over.
    if (bytes === null || !attachmentUsable(row, this.now())) return null;
    return { bytes, type: row.media_type, name: row.name };
  }

  /** Remove now. The row is kept as inventory until the object's absence is verified. */
  async remove(person: PersonContext, id: string): Promise<boolean> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return false;
    const removedAt = new Date(this.now()).toISOString();
    const row = await this.db.transaction(this.#scope(person), async (tx) => {
      const marked = await tx.query<{ id: string; object_key: string }>(
        `UPDATE idk.attachments SET delete_requested_at = coalesce(delete_requested_at, $3)
         WHERE id = $1 AND owner_id = $2 AND cleanup_verified_at IS NULL RETURNING id, object_key`,
        [id, person.principal.id, removedAt]);
      if (marked.rows[0] !== undefined) await dropFromOpenDrafts(tx, [id], 'removed');
      return marked.rows[0] ?? null;
    });
    if (row === null) return false;
    await finishRemoval(this.db, this.objects, { role: 'app', actorId: person.principal.id, audiences: person.audiences }, row, this.now());
    return true;
  }

  async #owned(person: PersonContext, id: string): Promise<AttachmentRow | null> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
    return this.db.transaction(this.#scope(person), async (tx) => {
      const rows = await selectAttachments(tx, this.sealer,
        `SELECT ${ATTACHMENT_COLUMNS} FROM idk.attachments WHERE id = $1 AND owner_id = $2`, [id, person.principal.id]);
      return rows[0] ?? null;
    });
  }
}

/**
 * Take files off every unfiled draft that holds them, bump its revision and void its confirmation,
 * and say why on the draft. A draft that is being filed, was filed, or may have been filed is not
 * touched here: filing rechecks expiry itself at the moment it sends.
 */
export async function dropFromOpenDrafts(tx: Queryable, ids: readonly string[], why: 'expired' | 'removed'): Promise<number> {
  if (ids.length === 0) return 0;
  const message = why === 'expired'
    ? 'A file on this request passed its 30 days and was removed. It will not be sent. Review the request again.'
    : 'A file on this request was removed. Review the request again.';
  const updated = await tx.query(
    `UPDATE idk.request_drafts SET
       attachment_ids = ARRAY(SELECT unnest(attachment_ids) EXCEPT SELECT unnest($1::uuid[])),
       revision = revision + 1, confirmed_revision = NULL, confirmed_fingerprint = NULL, confirmed_at = NULL,
       problem = $2::jsonb, updated_at = now()
     WHERE attachment_ids && $1::uuid[] AND state NOT IN ('submitting', 'submitted')
       -- A filing that may have reached Basecamp keeps its request as sent, so its receipt and its
       -- "check status" note stay true to what was filed.
       AND (problem IS NULL OR problem->>'action' IS DISTINCT FROM 'check_status')`,
    [ids, JSON.stringify({ message, action: 'none' })]);
  return updated.rowCount;
}

/**
 * A file the person removed (or whose conversation they deleted) loses its sealed name with its
 * key. A file that only reached its 30 days keeps its name, so the person still sees which file
 * expired.
 */
const FORGET_REMOVED_NAME = 'name_enc = CASE WHEN delete_requested_at IS NOT NULL THEN NULL ELSE name_enc END';

/**
 * Destroy the file's key, then delete the object and every derivative, then record the verified
 * cleanup. The key goes first and at once: from here on no copy of the bytes can be opened.
 */
export async function finishRemoval(
  db: Database, objects: ObjectStore, scope: Parameters<Database['transaction']>[0],
  row: { readonly id: string; readonly object_key: string }, now: number,
): Promise<boolean> {
  const keys = await db.transaction(scope, async (tx) => {
    await tx.query(`UPDATE idk.attachments SET bytes_header = NULL, ${FORGET_REMOVED_NAME}
      WHERE id = $1 AND (bytes_header IS NOT NULL OR (delete_requested_at IS NOT NULL AND name_enc IS NOT NULL))`, [row.id]);
    const derived = await tx.query<{ object_key: string }>(
      `SELECT object_key FROM idk.attachment_objects WHERE attachment_id = $1`, [row.id]);
    return [row.object_key, ...derived.rows.map((entry) => entry.object_key)];
  });
  let absent = true;
  for (const key of keys) {
    try {
      await objects.remove(key);
      if (!(await objects.absenceVerified(key))) absent = false;
    } catch {
      absent = false;
    }
  }
  if (!absent) return false; // The purge job tries again with the same keys.
  await db.transaction(scope, async (tx) => {
    await tx.query(`DELETE FROM idk.attachment_objects WHERE attachment_id = $1`, [row.id]);
    await tx.query(
      `UPDATE idk.attachments SET state = 'purged', cleanup_verified_at = $2 WHERE id = $1 AND cleanup_verified_at IS NULL`,
      [row.id, new Date(now).toISOString()]);
  });
  return true;
}

/**
 * The retention job (ADR 0018). Runs as `system`, never from a request. Takes a bounded batch of
 * files that are past their 30 days or that a person removed, takes expired ones off unfiled
 * drafts, deletes each object and every derivative, and records `cleanup_verified_at` only once the
 * store confirms nothing remains. Anything not verified is left for the next run, with the same keys.
 */
export async function purgeExpiredAttachments(
  db: Database, objects: ObjectStore, now: number, limit = 50,
): Promise<{ verified: number; retry: number }> {
  const system = { role: 'system' as const, actorId: null, audiences: [] };
  const dueAt = new Date(now).toISOString();
  const due = await db.transaction(system, async (tx) => {
    // Crypto-shredding: at 30 days the key goes, for every file that is due, not only the ones this
    // run has time to delete. Taking off a key is one cheap update, and a file past its 30 days must
    // not stay readable because others are ahead of it in the queue.
    const shredded = await tx.query<{ id: string; expires_at: Date }>(
      `UPDATE idk.attachments SET bytes_header = NULL, ${FORGET_REMOVED_NAME}
       WHERE cleanup_verified_at IS NULL AND (expires_at <= $1 OR delete_requested_at IS NOT NULL)
         AND (bytes_header IS NOT NULL OR (delete_requested_at IS NOT NULL AND name_enc IS NOT NULL))
       RETURNING id, expires_at`, [dueAt]);
    await dropFromOpenDrafts(tx, shredded.rows.filter((row) => now >= time(row.expires_at)).map((row) => row.id), 'expired');
    // A file whose deletion the store keeps failing would come first every day in date order and,
    // fifty of them, hold up every other file for good. A random pick gets through all of them.
    const rows = await tx.query<{ id: string; object_key: string; expires_at: Date }>(
      `SELECT id, object_key, expires_at FROM idk.attachments
       WHERE cleanup_verified_at IS NULL AND (expires_at <= $1 OR delete_requested_at IS NOT NULL)
       ORDER BY random() LIMIT $2 FOR UPDATE SKIP LOCKED`, [dueAt, limit]);
    return rows.rows;
  });
  let verified = 0;
  let retry = 0;
  for (const row of due) {
    // One file the database or the store fails on is tried again next run; the rest still go.
    const done = await finishRemoval(db, objects, system, row, now).catch(() => false);
    if (done) verified += 1;
    else retry += 1;
  }
  return { verified, retry };
}
