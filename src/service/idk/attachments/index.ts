import { createHash } from 'node:crypto';
import { supportedUploadTypes, uploadLimitBytes } from '../../../domain/idk/attachments.js';
import type { Database, Queryable } from '../../../ports/idk/database.js';
import type { ObjectStore, UploadScanner } from '../../../ports/idk/object-store.js';
import type { PersonContext } from '../../../ports/idk/request-context.js';

/**
 * Files a person adds to a conversation (ADR 0018: kept 30 days, then really deleted). Supersedes
 * Sol's `src/service/idk/attachments.ts` and `attachment-purge.ts`, which stay only for their
 * port-level tests.
 *
 * The 30 days start when the file is stored (its row is created), not when it is read. Expiry is
 * enforced at every use: download, reading it for the model, attaching it to a request, filing it,
 * retrying a turn, and in the purge job, which deletes the object and every derivative and records
 * that the deletion was verified.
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
}

export const ATTACHMENT_COLUMNS = `id, owner_id, conversation_id, object_key, media_type, size_bytes, created_at, expires_at,
  state, cleanup_verified_at, delete_requested_at, name, kind, message_id`;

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
  | { readonly ok: false; readonly error: 'not_found' | 'too_large' | 'type_not_allowed' | 'invalid' };

export type UploadResult = { readonly ok: true } | { readonly ok: false; readonly error: 'not_found' | 'expired' | 'size_mismatch' | 'rejected' | 'already_uploaded' };

export class AttachmentService {
  constructor(
    private readonly db: Database,
    private readonly objects: ObjectStore,
    private readonly scanner: UploadScanner,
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
      const conversation = await tx.query(
        `SELECT 1 FROM idk.conversations WHERE owner_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [person.principal.id, input.conversationId]);
      if (conversation.rows.length === 0) return { ok: false as const, error: 'not_found' as const };
      const row = await tx.query<{ expires_at: Date }>(
        `INSERT INTO idk.attachments (id, owner_id, conversation_id, object_key, media_type, size_bytes, created_at,
           expires_at, state, name, kind)
         VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $7::timestamptz + interval '720 hours', 'pending', $8, $9)
         RETURNING expires_at`,
        [id, person.principal.id, input.conversationId, `attachments/${this.newId()}`, input.type, input.size, createdAt,
          name, input.type.startsWith('image/') ? 'image' : 'file']);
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
    const clean = bytesMatchType(bytes, row.media_type) &&
      (await this.scanner.scan({ bytes, declaredType: row.media_type })) === 'clean';
    if (!clean) {
      await this.db.transaction(this.#scope(person), (tx) => tx.query(
        `UPDATE idk.attachments SET state = 'rejected' WHERE id = $1 AND owner_id = $2 AND state = 'pending'`, [id, person.principal.id]));
      return { ok: false, error: 'rejected' };
    }
    await this.objects.put(row.object_key, bytes, row.media_type);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const updated = await this.db.transaction(this.#scope(person), (tx) => tx.query(
      `UPDATE idk.attachments SET state = 'ready', sha256 = $3
       WHERE id = $1 AND owner_id = $2 AND state = 'pending' AND delete_requested_at IS NULL AND expires_at > $4`,
      [id, person.principal.id, sha256, new Date(this.now()).toISOString()]));
    if (updated.rowCount === 0) {
      // Removed or expired meanwhile: the bytes must not outlive the row's say-so.
      await this.objects.remove(row.object_key).catch(() => undefined);
      return { ok: false, error: 'not_found' };
    }
    return { ok: true };
  }

  /** The bytes, only while the file is the person's own, ready and inside its 30 days. */
  async download(person: PersonContext, id: string): Promise<{ bytes: Uint8Array; type: string; name: string } | null> {
    const row = await this.#owned(person, id);
    if (row === null || !attachmentUsable(row, this.now())) return null;
    const bytes = await this.objects.get(row.object_key);
    // Checked again after the read: a file that expired during it is not handed over.
    if (bytes === null || !attachmentUsable(row, this.now())) return null;
    return { bytes, type: row.media_type, name: row.name };
  }

  /** Remove now. The row is kept as inventory until the object's absence is verified. */
  async remove(person: PersonContext, id: string): Promise<boolean> {
    const at = new Date(this.now()).toISOString();
    const row = await this.db.transaction(this.#scope(person), async (tx) => {
      const marked = await tx.query<AttachmentRow>(
        `UPDATE idk.attachments SET delete_requested_at = coalesce(delete_requested_at, $3)
         WHERE id = $1 AND owner_id = $2 AND cleanup_verified_at IS NULL RETURNING ${ATTACHMENT_COLUMNS}`,
        [id, person.principal.id, at]);
      if (marked.rows[0] !== undefined) await dropFromOpenDrafts(tx, [id], 'removed');
      return marked.rows[0] ?? null;
    });
    if (row === null) return false;
    await finishRemoval(this.db, this.objects, { role: 'app', actorId: person.principal.id, audiences: person.audiences }, row, this.now());
    return true;
  }

  async #owned(person: PersonContext, id: string): Promise<AttachmentRow | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    return this.db.transaction(this.#scope(person), async (tx) => {
      const rows = await tx.query<AttachmentRow>(
        `SELECT ${ATTACHMENT_COLUMNS} FROM idk.attachments WHERE id = $1 AND owner_id = $2`, [id, person.principal.id]);
      return rows.rows[0] ?? null;
    });
  }
}

/**
 * Take files off every unfiled draft that holds them, bump its revision and void its confirmation,
 * and say why on the draft. A draft that is being filed or was filed is not touched here: filing
 * rechecks expiry itself at the moment it sends.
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
     WHERE attachment_ids && $1::uuid[] AND state NOT IN ('submitting', 'submitted')`,
    [ids, JSON.stringify({ message, action: 'none' })]);
  return updated.rowCount;
}

export async function finishRemoval(
  db: Database, objects: ObjectStore, scope: Parameters<Database['transaction']>[0], row: AttachmentRow, now: number,
): Promise<boolean> {
  const keys = await db.transaction(scope, async (tx) => {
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
  const at = new Date(now).toISOString();
  const due = await db.transaction(system, async (tx) => {
    const rows = await tx.query<AttachmentRow>(
      `SELECT ${ATTACHMENT_COLUMNS} FROM idk.attachments
       WHERE cleanup_verified_at IS NULL AND (expires_at <= $1 OR delete_requested_at IS NOT NULL)
       ORDER BY expires_at LIMIT $2 FOR UPDATE SKIP LOCKED`, [at, limit]);
    const expired = rows.rows.filter((row) => attachmentExpired(row, now)).map((row) => row.id);
    await dropFromOpenDrafts(tx, expired, 'expired');
    return rows.rows;
  });
  let verified = 0;
  let retry = 0;
  for (const row of due) {
    if (await finishRemoval(db, objects, system, row, now)) verified += 1;
    else retry += 1;
  }
  return { verified, retry };
}
