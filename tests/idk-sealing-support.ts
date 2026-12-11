// Test support for sealed private content (migration 0013). Keys are random per run and never
// leave the process; nothing here is a real key, person or message.
import { randomBytes } from 'node:crypto';
import { AesGcmEnvelopeCipher } from '../src/adapters/crypto/aes-gcm-envelope.js';
import type { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import type { MessageDetail } from '../src/service/idk/ask/conversations.js';
import { at, Sealer } from '../src/service/idk/sealing.js';

export const TEST_KEY_ID = 'test-2026a';

/** A fresh 32-byte key, generated for this run only. */
export const freshKey = (): Uint8Array => new Uint8Array(randomBytes(32));

export function testCipher(options: { keys?: Record<string, Uint8Array>; active?: string; environment?: string } = {}): AesGcmEnvelopeCipher {
  const keys = options.keys ?? { [TEST_KEY_ID]: freshKey() };
  return new AesGcmEnvelopeCipher({
    environment: options.environment ?? 'test',
    activeKeyId: options.active ?? Object.keys(keys)[0] ?? TEST_KEY_ID,
    keys: new Map(Object.entries(keys)),
  });
}

export const testSealer = (): Sealer => new Sealer(testCipher());

/** A conversation written the way the service writes one: its title sealed. */
export async function sealedConversation(
  db: PgliteDatabase, sealer: Sealer, owner: string, id: string, title: string, updatedAt: string,
): Promise<void> {
  await db.admin(`INSERT INTO idk.conversations (owner_id, id, title_enc, key_id, updated_at) VALUES ($1, $2, $3, $4, $5::timestamptz)`,
    [owner, id, await sealer.text(title, at.conversationTitle(owner, id)), sealer.keyId, updatedAt]);
}

/** A message written the way the service writes one: its body and detail sealed. */
export async function sealedMessage(db: PgliteDatabase, sealer: Sealer, message: {
  owner: string; conversation: string; id: string; role: 'person' | 'assistant'; body: string; sentAt: string;
  detail?: MessageDetail; status?: string; provenance?: string;
}): Promise<void> {
  const { owner, conversation, id } = message;
  await db.admin(`INSERT INTO idk.messages (owner_id, conversation_id, id, role, body_enc, detail_enc, key_id, sent_at, status,
      assistant_provenance) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9, $10)`,
  [owner, conversation, id, message.role, await sealer.text(message.body, at.messageBody(owner, conversation, id)),
    await sealer.json(message.detail ?? {}, at.messageDetail(owner, conversation, id)), sealer.keyId, message.sentAt,
    message.status ?? 'complete', message.provenance ?? 'unclassified']);
}

/** A file's row written the way the service writes one: its name sealed. */
export async function sealedAttachmentName(sealer: Sealer, owner: string, id: string, name: string): Promise<Buffer> {
  return sealer.text(name, at.attachmentName(owner, id));
}

/** A question's payload, opened the way the service opens it. Null when nothing is kept. */
export async function openedPayload<T>(db: PgliteDatabase, sealer: Sealer, caseId: string): Promise<T | null> {
  const [row] = await db.admin<{ payload_enc: Uint8Array | null; owner_id: string | null }>(
    `SELECT c.payload_enc, r.owner_id FROM idk.gap_cases c JOIN idk.gap_receipts r ON r.id = c.receipt_id WHERE c.id = $1`, [caseId]);
  if (row?.payload_enc == null || row.owner_id === null) return null;
  return sealer.openJson<T>(row.payload_enc, at.casePayload(row.owner_id, caseId));
}

/** A conversation's messages, opened the way the service opens them, oldest first. */
export async function openedMessages(db: PgliteDatabase, sealer: Sealer, owner: string, conversation: string) {
  const rows = await db.admin<{ id: string; body_enc: Uint8Array; detail_enc: Uint8Array }>(
    'SELECT id, body_enc, detail_enc FROM idk.messages WHERE owner_id = $1 AND conversation_id = $2 ORDER BY sent_at, id',
    [owner, conversation]);
  const out: { body: string; detail: MessageDetail }[] = [];
  for (const row of rows) {
    out.push({
      body: await sealer.openText(row.body_enc, at.messageBody(owner, conversation, row.id)),
      detail: await sealer.openJson<MessageDetail>(row.detail_enc, at.messageDetail(owner, conversation, row.id)),
    });
  }
  return out;
}

/**
 * What a database administrator sees: every row of every table in the `idk` schema, as the
 * superuser reads it, as text. Bytea comes out as hex, so ciphertext never matches a needle.
 */
export async function everythingAnAdministratorSees(db: PgliteDatabase): Promise<string> {
  const tables = await db.admin<{ name: string }>(`SELECT tablename AS name FROM pg_tables WHERE schemaname = 'idk' ORDER BY 1`);
  const dumps: string[] = [];
  for (const { name } of tables) {
    const rows = await db.admin<{ row: string }>(`SELECT to_jsonb(t)::text AS row FROM idk.${name} t`);
    for (const { row } of rows) dumps.push(`${name}: ${row}`);
  }
  return dumps.join('\n');
}
