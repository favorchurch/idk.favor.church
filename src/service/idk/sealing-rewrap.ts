import { EncryptionRefusedError, type FieldBinding, type FieldCipher } from '../../ports/idk/encryption.js';
import type { ActorScope, Database } from '../../ports/idk/database.js';
import { at, packEnvelope, unpackEnvelope, Withheld } from './sealing.js';

/**
 * `data.rewrap`: moves sealed rows onto the active environment key (privacy audit, rotation). A
 * bounded batch, run as `system` from the internal cron route. It unwraps each value's data key
 * with the key that wrapped it and wraps it again with the active one. Content is never decrypted
 * and bodies are never rewritten: an attachment's stored object is not touched at all.
 *
 * A row is moved whole: every envelope in it is rewrapped and its `key_id` set to the active key
 * in one statement, or the row is left as it was and counted as failed. A failure means a value
 * whose key is no longer configured, or one that was tampered with or moved. Either needs a person:
 * an old key must not be retired while any row still names it (see the runbook).
 *
 * Only rows naming a key this environment holds are touched. Preview and production can share one
 * database, and each environment's rows are the other's to move: trying them here would fail every
 * time and, counted against the scan limit, starve the rows that are ours. Key ids must therefore
 * differ between environments (`preview-2026a`, `production-2026a`).
 */

type Row = Record<string, unknown>;

interface SealedTable {
  readonly table: string;
  /** Columns that identify the row, in order. */
  readonly key: readonly string[];
  /** Extra columns the bindings need, as select expressions. */
  readonly extra?: string;
  readonly join?: string;
  /** Columns holding a packed envelope (header and body). */
  readonly packed: Readonly<Record<string, (row: Row) => FieldBinding>>;
  /** Columns holding a header only; the body lives elsewhere (the object store). */
  readonly headers?: Readonly<Record<string, (row: Row) => FieldBinding>>;
}

const s = (row: Row, name: string): string => String(row[name] ?? '');

export const SEALED_TABLES: readonly SealedTable[] = [
  {
    table: 'conversations', key: ['owner_id', 'id'],
    packed: { title_enc: (r) => at.conversationTitle(s(r, 'owner_id'), s(r, 'id')) },
  },
  {
    table: 'messages', key: ['owner_id', 'conversation_id', 'id'],
    packed: {
      body_enc: (r) => at.messageBody(s(r, 'owner_id'), s(r, 'conversation_id'), s(r, 'id')),
      detail_enc: (r) => at.messageDetail(s(r, 'owner_id'), s(r, 'conversation_id'), s(r, 'id')),
    },
  },
  {
    table: 'attachments', key: ['id'], extra: 't.owner_id',
    packed: { name_enc: (r) => at.attachmentName(s(r, 'owner_id'), s(r, 'id')) },
    headers: { bytes_header: (r) => at.attachmentBytes(s(r, 'owner_id'), s(r, 'id')) },
  },
  {
    table: 'request_drafts', key: ['id'], extra: 't.owner_id',
    packed: {
      title_enc: (r) => at.draft('title', s(r, 'owner_id'), s(r, 'id')),
      fields_enc: (r) => at.draft('fields', s(r, 'owner_id'), s(r, 'id')),
      unknowns_enc: (r) => at.draft('unknowns', s(r, 'owner_id'), s(r, 'id')),
    },
  },
  {
    table: 'gap_receipts', key: ['id'], extra: 't.owner_id',
    packed: {
      question_enc: (r) => at.receipt('question', s(r, 'owner_id'), s(r, 'id')),
      shared_files_enc: (r) => at.receipt('shared_files', s(r, 'owner_id'), s(r, 'id')),
    },
  },
  {
    table: 'gap_cases', key: ['id'], extra: 'r.owner_id AS asker_id',
    join: 'LEFT JOIN idk.gap_receipts r ON r.id = t.receipt_id',
    packed: { payload_enc: (r) => at.casePayload(s(r, 'asker_id'), s(r, 'id')) },
  },
  {
    table: 'gap_answers', key: ['id'], extra: 't.contributor_id, t.case_id',
    packed: { body_enc: (r) => at.answerBody(s(r, 'contributor_id'), s(r, 'case_id'), s(r, 'id')) },
  },
  {
    // The operator's stored model key (migration 0019). Moved like everything else, never opened.
    table: 'model_credential', key: ['environment'],
    packed: { api_key_enc: (r) => at.modelCredential(s(r, 'environment')) },
  },
  {
    table: 'admin_credential', key: ['environment'],
    packed: { api_key_enc: (r) => at.adminCredential(s(r, 'environment')) },
  },
];

export interface RewrapSummary {
  readonly activeKeyId: string;
  readonly rewrapped: number;
  readonly failed: number;
  /**
   * Rows still naming an older key this cipher holds, by table. Zero everywhere before one of those
   * keys is retired.
   */
  readonly remaining: Readonly<Record<string, number>>;
  /**
   * Rows naming a key this cipher does not hold, by table. Left alone: on a database shared with
   * another environment they are that environment's; otherwise a key was retired before its rows
   * moved, and they no longer open.
   */
  readonly elsewhere: Readonly<Record<string, number>>;
}

const SYSTEM: ActorScope = { role: 'system', actorId: null, audiences: [] };

async function rewrapRow(cipher: FieldCipher, spec: SealedTable, row: Row): Promise<Row> {
  const active = cipher.activeKeyId;
  const changed: Row = {};
  for (const [column, bind] of Object.entries(spec.packed)) {
    const stored = row[column];
    if (!(stored instanceof Uint8Array)) continue;
    const envelope = unpackEnvelope(stored);
    if (cipher.keyIdOf(envelope.header) === active) continue;
    changed[column] = packEnvelope({ header: await cipher.rewrap(envelope.header, bind(row)), body: envelope.body });
  }
  for (const [column, bind] of Object.entries(spec.headers ?? {})) {
    const header = row[column];
    if (!(header instanceof Uint8Array) || cipher.keyIdOf(header) === active) continue;
    changed[column] = Buffer.from(await cipher.rewrap(header, bind(row)));
  }
  return changed;
}

/**
 * Rewrap up to `limit` rows onto the active key. Each table is read in key order from where the
 * last page ended, so a row that failed, or that another run holds locked, is passed over once and
 * never counted twice. Paging by position instead let two runs at once skip good rows and count
 * the same failure twice. The scan stops after `limit` rows have moved or `scanLimit` rows have
 * been tried.
 */
export async function rewrapBatch(
  db: Database, cipher: FieldCipher, options: { readonly limit?: number; readonly scanLimit?: number } = {},
): Promise<RewrapSummary> {
  const limit = options.limit ?? 200;
  const scanLimit = options.scanLimit ?? limit * 5;
  const active = cipher.activeKeyId;
  const held = [...cipher.keyIds];
  let rewrapped = 0;
  let failed = 0;
  let scanned = 0;
  for (const spec of SEALED_TABLES) {
    let after: readonly unknown[] | null = null;
    for (;;) {
      if (rewrapped >= limit || scanned >= scanLimit) break;
      const page = Math.min(50, limit - rewrapped);
      const columns = [...Object.keys(spec.packed), ...Object.keys(spec.headers ?? {})];
      const from: readonly unknown[] | null = after;
      const moved: { seen: number; ok: number; bad: number; last: unknown[] | null } = await db.transaction(SYSTEM, async (tx) => {
        const keys = spec.key.map((k) => `t.${k}`);
        const past: string = from === null ? '' : `AND (${keys.join(', ')}) > (${spec.key.map((_, i) => `$${String(i + 4)}`).join(', ')})`;
        const rows = await tx.query<Row>(
          `SELECT ${[...keys, ...(spec.extra === undefined ? [] : [spec.extra]), ...columns.map((c) => `t.${c}`)].join(', ')}
           FROM idk.${spec.table} t ${spec.join ?? ''}
           WHERE t.key_id <> $1 AND t.key_id = ANY($3::text[]) ${past}
           ORDER BY ${keys.join(', ')}
           LIMIT $2 FOR UPDATE OF t SKIP LOCKED`, [active, page, held, ...(from ?? [])]);
        let ok = 0;
        let bad = 0;
        for (const row of rows.rows) {
          let changed: Row;
          try {
            changed = await rewrapRow(cipher, spec, row);
          } catch (error) {
            if (error instanceof EncryptionRefusedError || error instanceof Withheld) {
              bad += 1;
              continue;
            }
            throw error;
          }
          const sets = Object.keys(changed).map((column, index) => `${column} = $${String(index + 2)}`);
          const keyAt = spec.key.map((k, index) => `${k} = $${String(sets.length + index + 2)}`);
          await tx.query(
            `UPDATE idk.${spec.table} SET ${[...sets, 'key_id = $1'].join(', ')} WHERE ${keyAt.join(' AND ')}`,
            [active, ...Object.values(changed), ...spec.key.map((k) => row[k])]);
          ok += 1;
        }
        const last = rows.rows.at(-1);
        return { seen: rows.rows.length, ok, bad, last: last === undefined ? null : spec.key.map((k) => last[k]) };
      });
      rewrapped += moved.ok;
      failed += moved.bad;
      scanned += moved.seen;
      after = moved.last ?? after;
      if (moved.seen < page) break;
    }
  }
  const remaining: Record<string, number> = {};
  const elsewhere: Record<string, number> = {};
  await db.transaction(SYSTEM, async (tx) => {
    for (const spec of SEALED_TABLES) {
      const count = await tx.query<{ ours: number | string; others: number | string }>(
        `SELECT count(*) FILTER (WHERE key_id <> $1 AND key_id = ANY($2::text[])) AS ours,
                count(*) FILTER (WHERE key_id <> ALL($2::text[])) AS others
         FROM idk.${spec.table} WHERE key_id IS NOT NULL`, [active, held]);
      remaining[spec.table] = Number(count.rows[0]?.ours ?? 0);
      elsewhere[spec.table] = Number(count.rows[0]?.others ?? 0);
    }
  });
  return { activeKeyId: active, rewrapped, failed, remaining, elsewhere };
}
