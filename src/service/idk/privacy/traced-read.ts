import { z } from 'zod';
import type { AccessLogEntry } from '../../../contract/idk.js';
import type { ActorScope, Database, Queryable } from '../../../ports/idk/database.js';
import type { PersonContext } from '../../../ports/idk/request-context.js';
import { MESSAGE_COLUMNS, openMessage, type StoredMessage } from '../ask/conversations.js';
import { at, unlessWithheld, type Sealer } from '../sealing.js';

/**
 * The one way anyone at Favor opens a person's conversation (founder decision 2026-12-10): an
 * operator, a written reason, and a trace the person can see, written BEFORE anything is opened.
 *
 * Order, and why:
 *   1. In one transaction, as the operator (idk_worker with the operator's person id as actor):
 *      append to `idk.privacy_access_log`. The database writes the matching `idk.audit_log` row
 *      (`privacy.admin-read`, with the reason and the actor) in the same statement. Migration
 *      0018's row policies let this actor select the conversation's ciphertext only in a
 *      transaction that has written that trace: no trace, no rows.
 *   2. Select the ciphertext, settle the outcome, commit.
 *   3. Only then decrypt, in memory, and answer. Nothing is cached.
 * So the trace is durable before any plaintext exists. A device-protected conversation has nothing
 * here to decrypt: the attempt is still traced, as "locked to their devices".
 *
 * The person's own requests, and the person's own model turns, open their content as before, as
 * the person. Nothing else in the service decrypts a person's conversation.
 *
 * Honest limit: someone holding the environment key (IDK_DATA_KEYS) AND direct database access can
 * decrypt standard content outside this path. This trace binds the application, not them.
 */

/** Traced reads one operator may make in 24 hours. Each is a deliberate, reasoned act. */
export const TRACED_READS_PER_DAY = 20;

export const ReasonBodySchema = z.object({ reason: z.string().trim().min(10).max(500) }).strict();

const PERSON_ID = /^person:[A-Za-z0-9:._@-]{1,200}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TracedConversation {
  readonly ownerId: string;
  readonly id: string;
  readonly title: string;
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly deleted: boolean;
  readonly messages: readonly { readonly id: string; readonly from: 'you' | 'idk'; readonly text: string; readonly sentAt: string; readonly status: string }[];
  readonly files: readonly { readonly id: string; readonly name: string; readonly mediaType: string; readonly size: number; readonly state: string }[];
  /** Parts that would not open (tampered, moved, or under a key that is gone). Never shown in part. */
  readonly withheld: number;
}

export type TracedRead =
  | { readonly kind: 'read'; readonly accessId: string; readonly conversation: TracedConversation }
  | { readonly kind: 'device_locked'; readonly accessId: string }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'too_many' };

const iso = (value: Date | string) => (value instanceof Date ? value : new Date(value)).toISOString();

function operatorScope(operator: PersonContext): ActorScope {
  return { role: 'worker', actorId: operator.principal.id, audiences: [] };
}

interface StoredRow {
  owner_id: string;
  id: string;
  title_enc: Uint8Array | null;
  protection: 'standard' | 'device';
  started_at: Date | string;
  updated_at: Date | string;
  deleted_at: Date | string | null;
}

interface StoredFile {
  id: string;
  name_enc: Uint8Array | null;
  media_type: string;
  size_bytes: string | number;
  state: string;
}

/**
 * Open one person's conversation for an operator. The caller has already checked `operate`. A
 * malformed address is not a conversation and is not traced; anything else is, even when it turns
 * out not to exist.
 */
export async function tracedConversationRead(
  deps: { readonly db: Database; readonly sealer: Sealer; readonly now: () => number },
  operator: PersonContext, ownerId: string, conversationId: string, reason: string,
): Promise<TracedRead> {
  if (!PERSON_ID.test(ownerId) || !UUID.test(conversationId)) return { kind: 'not_found' };
  const now = deps.now();
  const read = await deps.db.transaction(operatorScope(operator), async (tx) => {
    // One operator's traced reads are counted one at a time, so concurrent requests cannot pass the limit together.
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('idk.traced-read:' || $1, 0))`, [operator.principal.id]);
    const recent = await tx.query<{ n: string }>(
      `SELECT count(*) AS n FROM idk.privacy_access_log WHERE actor_id = $1 AND occurred_at > $2`,
      [operator.principal.id, new Date(now - 24 * 3_600_000).toISOString()]);
    if (Number(recent.rows[0]?.n ?? 0) >= TRACED_READS_PER_DAY) return { kind: 'too_many' as const };

    // 1. The trace, first. The audit row is written by the database with it.
    const traced = await tx.query<{ id: string }>(
      `INSERT INTO idk.privacy_access_log (owner_id, conversation_id, actor_id, reason, occurred_at)
       VALUES ($1, $2, $3, $4, $5) RETURNING id::text AS id`,
      [ownerId, conversationId, operator.principal.id, reason, new Date(now).toISOString()]);
    const accessId = traced.rows[0]?.id ?? '';
    const settle = (outcome: AccessLogEntry['outcome']) =>
      tx.query(`UPDATE idk.privacy_access_log SET outcome = $2 WHERE id = $1::bigint`, [accessId, outcome]);

    // 2. Only now can the ciphertext be selected (0018's row policies).
    const found = await tx.query<StoredRow>(
      `SELECT owner_id, id, title_enc, protection, started_at, updated_at, deleted_at FROM idk.conversations WHERE owner_id = $1 AND id = $2`,
      [ownerId, conversationId]);
    const row = found.rows[0];
    if (row === undefined) {
      await settle('not-found');
      return { kind: 'not_found' as const };
    }
    if (row.protection === 'device') {
      await settle('device-locked');
      return { kind: 'device_locked' as const, accessId };
    }
    const messages = await tx.query<StoredMessage>(
      `SELECT ${MESSAGE_COLUMNS} FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 ORDER BY sent_at, id`, [ownerId, conversationId]);
    const files = await tx.query<StoredFile>(
      `SELECT id, name_enc, media_type, size_bytes, state FROM idk.attachments WHERE owner_id = $1 AND conversation_id = $2 ORDER BY created_at, id`,
      [ownerId, conversationId]);
    await settle('read');
    return { kind: 'stored' as const, accessId, row, messages: messages.rows, files: files.rows };
  });
  if (read.kind !== 'stored') return read;

  // 3. Committed: the trace exists. Decrypt in memory, for this answer only.
  const { row, accessId } = read;
  let withheld = 0;
  const title = row.title_enc === null ? '' : await unlessWithheld(() => deps.sealer.openText(row.title_enc, at.conversationTitle(ownerId, row.id)));
  if (title === null) withheld += 1;
  const messages: TracedConversation['messages'][number][] = [];
  for (const stored of read.messages) {
    const message = await openMessage(deps.sealer, ownerId, stored);
    if (message === null) {
      withheld += 1;
      continue;
    }
    messages.push({ id: message.id, from: message.role === 'person' ? 'you' : 'idk', text: message.body, sentAt: iso(message.sent_at), status: message.status });
  }
  const files: TracedConversation['files'][number][] = [];
  for (const file of read.files) {
    // A removed file's name is deleted, not withheld: there is nothing to show and nothing hidden.
    if (file.name_enc === null) continue;
    const name = await unlessWithheld(() => deps.sealer.openText(file.name_enc, at.attachmentName(ownerId, file.id)));
    if (name === null) {
      withheld += 1;
      continue;
    }
    files.push({ id: file.id, name, mediaType: file.media_type, size: Number(file.size_bytes), state: file.state });
  }
  return {
    kind: 'read',
    accessId,
    conversation: {
      ownerId, id: row.id, title: title ?? '', startedAt: iso(row.started_at), updatedAt: iso(row.updated_at),
      deleted: row.deleted_at !== null, messages, files, withheld,
    },
  };
}

/** The person's own access log, newest first: who at Favor opened what, when and why. Never who by name. */
export async function accessLogOf(tx: Queryable, owner: string): Promise<AccessLogEntry[]> {
  const rows = await tx.query<{ id: string; conversation_id: string; occurred_at: Date | string; reason: string; outcome: AccessLogEntry['outcome'] }>(
    `SELECT id::text AS id, conversation_id, occurred_at, reason, outcome FROM idk.privacy_access_log
     WHERE owner_id = $1 ORDER BY occurred_at DESC, id DESC LIMIT 200`, [owner]);
  return rows.rows.map((r) => ({ id: r.id, conversationId: r.conversation_id, at: iso(r.occurred_at), reason: r.reason, outcome: r.outcome }));
}
