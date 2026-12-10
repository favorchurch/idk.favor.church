import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import type { ActorScope } from '../src/ports/idk/database.js';

// Synthetic people and articles only.
const ana: ActorScope = { role: 'app', actorId: 'person:synthetic-ana', audiences: ['signed-in'] };
const ben: ActorScope = { role: 'app', actorId: 'person:synthetic-ben', audiences: ['signed-in', 'leaders', 'staff'] };
const bananabot: ActorScope = { role: 'worker', actorId: 'worker:synthetic-steward', audiences: [] };
const A1 = '00000000-0000-4000-8000-000000000001';
const A2 = '00000000-0000-4000-8000-000000000002';
const C1 = '00000000-0000-4000-8000-0000000000c1';
const C2 = '00000000-0000-4000-8000-0000000000c2';

let db: PgliteDatabase;

beforeAll(async () => {
  db = await PgliteDatabase.create();
  await db.admin(`INSERT INTO idk.taxonomy_nodes (id, kind, name) VALUES ('tech', 'category', 'Tech')`);
  await db.admin(`INSERT INTO idk.articles (id, slug, audience, category, section, node_id)
    VALUES ($1, 'open-guide', 'signed-in', 'tech', 'tech', 'tech'), ($2, 'staff-guide', 'staff', 'tech', 'tech', 'tech')`, [A1, A2]);
  await db.admin(`INSERT INTO idk.conversations (owner_id, id, title, updated_at) VALUES
    ('person:synthetic-ana', $1, 'Ana asks', now()), ('person:synthetic-ben', $2, 'Ben asks', now())`, [C1, C2]);
  await db.admin(`INSERT INTO idk.messages (owner_id, conversation_id, id, role, body, sent_at)
    VALUES ('person:synthetic-ana', $1, gen_random_uuid(), 'person', 'synthetic question', now())`, [C1]);
  await db.admin(`INSERT INTO idk.helpfulness (owner_id, article_id, version, value, note, answered_at)
    VALUES ('person:synthetic-ana', $1, 1, 'not', 'synthetic note', now()), ('person:synthetic-ben', $1, 1, 'useful', null, now())`, [A1]);
});
afterAll(async () => db.close());

describe('the gold schema, under the runtime roles', () => {
  it('shows a person only their own conversations', async () => {
    const rows = await db.transaction(ana, (tx) => tx.query<{ title: string }>('SELECT title FROM idk.conversations'));
    expect(rows.rows.map((r) => r.title)).toEqual(['Ana asks']);
  });

  it('refuses to write a row as someone else', async () => {
    await expect(db.transaction(ana, (tx) => tx.query(
      `INSERT INTO idk.conversations (owner_id, id, title, updated_at) VALUES ('person:synthetic-ben', gen_random_uuid(), 'x', now())`,
    ))).rejects.toThrow(/row-level security/);
  });

  it('lists only articles in the audiences set for the transaction, and counts after that', async () => {
    const forAna = await db.transaction(ana, (tx) => tx.query<{ n: string }>('SELECT count(*) AS n FROM idk.articles'));
    const forBen = await db.transaction(ben, (tx) => tx.query<{ n: string }>('SELECT count(*) AS n FROM idk.articles'));
    expect(Number(forAna.rows[0]?.n)).toBe(1);
    expect(Number(forBen.rows[0]?.n)).toBe(2);
  });

  it('gives a transaction with no audiences nothing', async () => {
    const none = await db.transaction({ ...ana, audiences: [] }, (tx) => tx.query('SELECT id FROM idk.articles'));
    expect(none.rowCount).toBe(0);
  });

  it('keeps Bananabot out of conversations and messages entirely', async () => {
    await expect(db.transaction(bananabot, (tx) => tx.query('SELECT body FROM idk.messages'))).rejects.toThrow(/permission denied/);
    await expect(db.transaction(bananabot, (tx) => tx.query('SELECT title FROM idk.conversations'))).rejects.toThrow(/permission denied/);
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
        destination, created_at, updated_at) VALUES ($1, 'person:synthetic-ana', $2, 'submitting', 'issue', '1', '{}', now(), now())`, [draft, C1]);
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
        question, digest, updated_at) VALUES ($1, 'person:synthetic-ana', $2, now(), 'summary',
        'You shared a summary you approved, and no files.', 'synthetic question', repeat('c', 64), now())`, [receipt, C1]);
      await tx.query(`INSERT INTO idk.gap_cases (id, receipt_id, payload, created_at, updated_at)
        VALUES ($1, $2, '{"summary":"synthetic"}', now(), now())`, [kase, receipt]);
    });
    await expect(db.transaction(ana, (tx) => tx.query(
      `UPDATE idk.gap_cases SET status = 'withdrawn' WHERE id = $1`, [kase]))).rejects.toThrow(/check constraint/);
    await db.transaction(ana, async (tx) => {
      await tx.query(`UPDATE idk.gap_cases SET status = 'withdrawn', payload = NULL, cleared_at = now() WHERE id = $1`, [kase]);
      await tx.query(`UPDATE idk.gap_receipts SET status = 'withdrawn' WHERE id = $1`, [receipt]);
    });
    const seen = await db.transaction(bananabot, (tx) => tx.query('SELECT id FROM idk.gap_receipts WHERE id = $1', [receipt]));
    expect(seen.rowCount).toBe(0);
    const mine = await db.transaction(ana, (tx) => tx.query<{ question: string }>('SELECT question FROM idk.gap_receipts WHERE id = $1', [receipt]));
    expect(mine.rows[0]?.question).toBe('synthetic question');
  });

  it('refuses an attachment whose expiry is not thirty days after it was stored', async () => {
    await expect(db.transaction(ana, (tx) => tx.query(`INSERT INTO idk.attachments (id, owner_id, conversation_id, object_key,
      media_type, size_bytes, created_at, expires_at, state) VALUES (gen_random_uuid(), 'person:synthetic-ana', $1, 'k',
      'image/png', 10, now(), now() + interval '31 days', 'ready')`, [C1]))).rejects.toThrow(/check constraint/);
  });
});

describe('the PGlite binding', () => {
  it('counts rows a SELECT returned, so a hidden-row assertion cannot pass by accident', async () => {
    const seen = await db.transaction(ana, (tx) => tx.query('SELECT title FROM idk.conversations'));
    expect(seen.rowCount).toBe(1);
    const updated = await db.transaction(ana, (tx) => tx.query(`UPDATE idk.conversations SET title = title`));
    expect(updated.rowCount).toBe(1);
  });
});
