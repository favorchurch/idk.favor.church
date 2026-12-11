import { syntheticView } from '../src/testing/idk-view.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import type { ActorScope } from '../src/ports/idk/database.js';

// Synthetic people and articles only.
const ana: ActorScope = { role: 'app', actorId: 'person:synthetic-ana', audiences: ['signed-in'], knowledge: syntheticView(['signed-in']) };
const ben: ActorScope = { role: 'app', actorId: 'person:synthetic-ben', audiences: ['signed-in', 'leaders', 'staff'], knowledge: syntheticView(['signed-in', 'leaders', 'staff']) };
const bananabot: ActorScope = { role: 'worker', actorId: 'worker:synthetic-steward', audiences: [] };
const A1 = '00000000-0000-4000-8000-000000000001';
const A2 = '00000000-0000-4000-8000-000000000002';
const C1 = '00000000-0000-4000-8000-0000000000c1';
const C2 = '00000000-0000-4000-8000-0000000000c2';
// These cases test roles and row policies, which never open a value. Private columns hold an
// opaque stand-in for ciphertext (migration 0013 refuses plaintext in them).
const SEALED = `'\\x01'::bytea`;
const KEY = `'test-2026a'`;

let db: PgliteDatabase;

beforeAll(async () => {
  db = await PgliteDatabase.create();
  await db.admin(`INSERT INTO idk.taxonomy_nodes (id, kind, name) VALUES ('tech', 'category', 'Tech')`);
  await db.admin(`INSERT INTO idk.articles (id, slug, category, section, node_id, audiences, campuses) VALUES ($1, 'open-guide', 'tech', 'tech', 'tech', idk.expand_audience('signed-in'), ARRAY['MNL','BNE','SEL']), ($2, 'staff-guide', 'tech', 'tech', 'tech', idk.expand_audience('staff'), ARRAY['MNL','BNE','SEL'])`, [A1, A2]);
  await db.admin(`INSERT INTO idk.conversations (owner_id, id, title_enc, key_id, updated_at) VALUES
    ('person:synthetic-ana', $1, ${SEALED}, ${KEY}, now()), ('person:synthetic-ben', $2, ${SEALED}, ${KEY}, now())`, [C1, C2]);
  await db.admin(`INSERT INTO idk.messages (owner_id, conversation_id, id, role, body_enc, detail_enc, key_id, sent_at)
    VALUES ('person:synthetic-ana', $1, gen_random_uuid(), 'person', ${SEALED}, ${SEALED}, ${KEY}, now())`, [C1]);
  await db.admin(`INSERT INTO idk.helpfulness (owner_id, article_id, version, value, note, answered_at)
    VALUES ('person:synthetic-ana', $1, 1, 'not', 'synthetic note', now()), ('person:synthetic-ben', $1, 1, 'useful', null, now())`, [A1]);
});
afterAll(async () => db.close());

describe('the gold schema, under the runtime roles', () => {
  it('shows a person only their own conversations', async () => {
    const rows = await db.transaction(ana, (tx) => tx.query<{ id: string }>('SELECT id FROM idk.conversations'));
    expect(rows.rows.map((r) => r.id)).toEqual([C1]);
  });

  it('refuses to write a row as someone else', async () => {
    await expect(db.transaction(ana, (tx) => tx.query(
      `INSERT INTO idk.conversations (owner_id, id, title_enc, key_id, updated_at)
       VALUES ('person:synthetic-ben', gen_random_uuid(), ${SEALED}, ${KEY}, now())`,
    ))).rejects.toThrow(/row-level security/);
  });

  it('lists only articles in the audiences set for the transaction, and counts after that', async () => {
    const forAna = await db.transaction(ana, (tx) => tx.query<{ n: string }>('SELECT count(*) AS n FROM idk.articles'));
    const forBen = await db.transaction(ben, (tx) => tx.query<{ n: string }>('SELECT count(*) AS n FROM idk.articles'));
    expect(Number(forAna.rows[0]?.n)).toBe(1);
    expect(Number(forBen.rows[0]?.n)).toBe(2);
  });

  it('gives a transaction with no View scope nothing', async () => {
    const none = await db.transaction({ ...ana, audiences: [], knowledge: syntheticView([]) }, (tx) => tx.query('SELECT id FROM idk.articles'));
    expect(none.rowCount).toBe(0);
  });

  it('keeps Bananabot out of conversations and messages entirely', async () => {
    // Migration 0018 lets the operator path (idk_worker acting as a person) read a conversation in
    // the transaction that traced it. Bananabot is not a person: it sees no row, and it cannot
    // write the trace that would let it see one.
    const messages = await db.transaction(bananabot, (tx) => tx.query('SELECT body_enc FROM idk.messages'));
    const conversations = await db.transaction(bananabot, (tx) => tx.query('SELECT title_enc FROM idk.conversations'));
    expect(messages.rowCount + conversations.rowCount).toBe(0);
    await expect(db.transaction(bananabot, (tx) => tx.query(
      `INSERT INTO idk.privacy_access_log (owner_id, conversation_id, actor_id, reason, occurred_at)
       VALUES ('person:synthetic-ana', $1, 'worker:synthetic-steward', 'A synthetic reason for reading', now())`, [C1],
    ))).rejects.toThrow(/row-level security|violates check constraint/);
    await expect(db.transaction(bananabot, async (tx) => {
      await tx.query(`INSERT INTO idk.privacy_access_log (owner_id, conversation_id, actor_id, reason, occurred_at)
        VALUES ('person:synthetic-ana', $1, 'person:synthetic-ben', 'A synthetic reason for reading', now())`, [C1]);
    })).rejects.toThrow(/row-level security/);
  });

  it('gives Bananabot helpfulness counts and notes, never who', async () => {
    const counts = await db.transaction(bananabot, (tx) => tx.query<{ useful: string; not_useful: string }>(
      'SELECT useful, not_useful FROM idk.helpfulness_counts WHERE article_id = $1', [A1]));
    expect(counts.rows[0]).toMatchObject({ useful: 1, not_useful: 1 });
    await expect(db.transaction(bananabot, (tx) => tx.query('SELECT owner_id FROM idk.helpfulness'))).rejects.toThrow(/permission denied/);
    const notes = await db.transaction(bananabot, (tx) => tx.query<Record<string, unknown>>('SELECT * FROM idk.helpfulness_notes'));
    expect(Object.keys(notes.rows[0] ?? {})).not.toContain('owner_id');
  });

  it('allows one live filing per draft, and blocks a second while one is uncertain', async () => {
    const draft = '00000000-0000-4000-8000-0000000000d1';
    await db.transaction(ana, async (tx) => {
      await tx.query(`INSERT INTO idk.request_drafts (id, owner_id, conversation_id, state, template_id, template_version,
        title_enc, fields_enc, unknowns_enc, key_id, destination, created_at, updated_at)
        VALUES ($1, 'person:synthetic-ana', $2, 'submitting', 'issue', '1', ${SEALED}, ${SEALED}, ${SEALED}, ${KEY}, '{}', now(), now())`,
      [draft, C1]);
      await tx.query(`INSERT INTO idk.filing_attempts (id, draft_id, owner_id, revision, fingerprint, idempotency_key, state,
        destination, acting_as, started_at) VALUES (gen_random_uuid(), $1, 'person:synthetic-ana', 1, repeat('a', 64), 'k1', 'uncertain', '{}', 'Ana', now())`, [draft]);
    });
    await expect(db.transaction(ana, (tx) => tx.query(`INSERT INTO idk.filing_attempts (id, draft_id, owner_id, revision,
      fingerprint, idempotency_key, state, destination, acting_as, started_at) VALUES (gen_random_uuid(), $1,
      'person:synthetic-ana', 2, repeat('b', 64), 'k2', 'pending', '{}', 'Ana', now())`, [draft]))).rejects.toThrow(/one_live_filing/);
  });

  it('empties Bananabot\'s record when a question is withdrawn, and the asker keeps a receipt', async () => {
    const receipt = '00000000-0000-4000-8000-0000000000e1';
    const kase = '00000000-0000-4000-8000-0000000000e2';
    await db.transaction(ana, async (tx) => {
      await tx.query(`INSERT INTO idk.gap_receipts (id, owner_id, conversation_id, sent_at, shared, shared_description,
        question_enc, shared_files_enc, key_id, digest, updated_at) VALUES ($1, 'person:synthetic-ana', $2, now(), 'summary',
        'You shared a summary you approved, and no files.', ${SEALED}, ${SEALED}, ${KEY}, repeat('c', 64), now())`, [receipt, C1]);
      await tx.query(`INSERT INTO idk.gap_cases (id, receipt_id, payload_enc, key_id, created_at, updated_at)
        VALUES ($1, $2, ${SEALED}, ${KEY}, now(), now())`, [kase, receipt]);
    });
    await expect(db.transaction(ana, (tx) => tx.query(
      `UPDATE idk.gap_cases SET status = 'withdrawn' WHERE id = $1`, [kase]))).rejects.toThrow(/check constraint/);
    await db.transaction(ana, async (tx) => {
      await tx.query(`UPDATE idk.gap_cases SET status = 'withdrawn', payload_enc = NULL, cleared_at = now() WHERE id = $1`, [kase]);
      await tx.query(`UPDATE idk.gap_receipts SET status = 'withdrawn' WHERE id = $1`, [receipt]);
    });
    const seen = await db.transaction(bananabot, (tx) => tx.query('SELECT id FROM idk.gap_receipts WHERE id = $1', [receipt]));
    expect(seen.rowCount).toBe(0);
    const mine = await db.transaction(ana, (tx) => tx.query<{ question_enc: Uint8Array }>(
      'SELECT question_enc FROM idk.gap_receipts WHERE id = $1', [receipt]));
    expect(mine.rows[0]?.question_enc).toBeInstanceOf(Uint8Array);
  });

  it('refuses plaintext in every private column while sealing is required, from any role', async () => {
    const plaintext: [string, string][] = [
      [`UPDATE idk.conversations SET title = 'synthetic title' WHERE id = '${C1}'`, 'conversations.title'],
      [`UPDATE idk.messages SET body = 'synthetic text' WHERE conversation_id = '${C1}'`, 'messages.body'],
      [`UPDATE idk.messages SET detail = '{}' WHERE conversation_id = '${C1}'`, 'messages.detail'],
    ];
    for (const [sql, column] of plaintext) {
      await expect(db.transaction(ana, (tx) => tx.query(sql))).rejects.toThrow(new RegExp(`${column.replace('.', '\\.')} must be sealed`));
      // The table owner and a superuser are refused too: the guard is not a grant.
      await expect(db.admin(sql)).rejects.toThrow(/must be sealed/);
    }
    // A row carrying ciphertext must say which key wrapped it.
    await expect(db.admin(`UPDATE idk.conversations SET key_id = NULL WHERE id = '${C1}'`)).rejects.toThrow(/conversation_sealed_keyed/);
    // The policy row is read by the guard as its owner; no runtime role can read or change it.
    await expect(db.transaction(ana, (tx) => tx.query('UPDATE idk.sealing_policy SET required = false'))).rejects.toThrow(/permission denied/);
    await expect(db.transaction(bananabot, (tx) => tx.query('SELECT * FROM idk.sealing_policy'))).rejects.toThrow(/permission denied/);
  });

  it('refuses an attachment whose expiry is not thirty days after it was stored', async () => {
    await expect(db.transaction(ana, (tx) => tx.query(`INSERT INTO idk.attachments (id, owner_id, conversation_id, object_key,
      media_type, size_bytes, created_at, expires_at, state) VALUES (gen_random_uuid(), 'person:synthetic-ana', $1, 'k',
      'image/png', 10, now(), now() + interval '31 days', 'ready')`, [C1]))).rejects.toThrow(/check constraint/);
  });
});

describe('the PGlite binding', () => {
  it('counts rows a SELECT returned, so a hidden-row assertion cannot pass by accident', async () => {
    const seen = await db.transaction(ana, (tx) => tx.query('SELECT title_enc FROM idk.conversations'));
    expect(seen.rowCount).toBe(1);
    const updated = await db.transaction(ana, (tx) => tx.query(`UPDATE idk.conversations SET title_enc = title_enc`));
    expect(updated.rowCount).toBe(1);
  });
});

describe('TLS to Supabase', () => {
  it('pins the same public root CA in the runtime and the migration runner, and strips sslmode', async () => {
    const { readFileSync } = await import('node:fs');
    const { SUPABASE_ROOT_CA_2021 } = await import('../src/adapters/postgres/supabase-ca.js');
    const { withoutSslParameters } = await import('../src/adapters/postgres/pg-database.js');
    const file = readFileSync(new URL('../db/certs/supabase-prod-ca-2021.crt', import.meta.url), 'utf8');
    expect(SUPABASE_ROOT_CA_2021.trim()).toBe(file.trim());
    expect(withoutSslParameters('postgres://u:p@h.example.test:6543/postgres?sslmode=require&application_name=x'))
      .toBe('postgres://u:p@h.example.test:6543/postgres?application_name=x');
  });
});
