import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { syntheticView } from '../src/testing/idk-view.js';
import { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import type { ActorScope } from '../src/ports/idk/database.js';

// Synthetic people only. Proves the database refuses what the service must never do, even if a
// service bug tried: an owner writing knowledge outside an open escalation, and a reader seeing
// an unpublished proposal.
const owner: ActorScope = { role: 'app', actorId: 'person:preview:1', audiences: ['signed-in'], knowledge: syntheticView(['signed-in']) };
const reader: ActorScope = { role: 'app', actorId: 'person:preview:2', audiences: ['signed-in'], knowledge: syntheticView(['signed-in']) };
const ART = '00000000-0000-4000-8000-0000000000a1';
const PUB = '00000000-0000-4000-8000-0000000000b1';
const PROP = '00000000-0000-4000-8000-0000000000b2';
const ESC = '00000000-0000-4000-8000-0000000000f1';
let db: PgliteDatabase;

const insertRevision = (id: string) => (tx: { query: (t: string, p?: readonly unknown[]) => Promise<unknown> }) => tx.query(
  `INSERT INTO idk.revisions (article_id, id, title, schema_version, blocks, author_kind, author_id, created_at, version, change, campuses, audiences)
   VALUES ($1, $2, 'synthetic', 1, '[]', 'person', 'person:preview:1', now(), 9, 'updated', '{MNL,BNE,SEL}', '{signed-in,leaders,staff}')`, [ART, id]);

beforeAll(async () => {
  db = await PgliteDatabase.create();
  await db.admin(`INSERT INTO idk.taxonomy_nodes (id, kind, name) VALUES ('ops', 'category', 'Ops')`);
  await db.admin(`INSERT INTO idk.taxonomy_nodes (id, kind, parent_id, name, owner_person_id) VALUES ('ops-sec', 'section', 'ops', 'Sec', 'person:preview:1')`);
  await db.admin(`INSERT INTO idk.articles (id, slug, category, section, node_id, audiences, campuses) VALUES ($1, 'synthetic-a', 'ops', 'ops-sec', 'ops-sec', idk.expand_audience('signed-in'), ARRAY['MNL','BNE','SEL'])`, [ART]);
  await db.admin(`INSERT INTO idk.revisions (article_id, id, title, schema_version, blocks, author_kind, author_id, created_at, version, change, campuses, audiences)
    VALUES ($1, $2, 'published', 1, '[]', 'worker', 'b3', now(), 1, 'published', '{MNL,BNE,SEL}', '{signed-in,leaders,staff}'),
           ($1, $3, 'proposal', 1, '[]', 'worker', 'b3', now(), 1, 'contribution', '{MNL,BNE,SEL}', '{signed-in,leaders,staff}')`, [ART, PUB, PROP]);
  await db.admin(`UPDATE idk.articles SET published_revision_id = $2 WHERE id = $1`, [ART, PUB]);
});
afterAll(async () => db.close());

describe('owner and proposal policies', () => {
  it('refuses an owner publishing when no escalation is open', async () => {
    await expect(db.transaction(owner, insertRevision('00000000-0000-4000-8000-0000000000c1'))).rejects.toThrow(/row-level security/);
  });

  it('gives the owner View of a worker proposal and still requires scoped Edit', async () => {
    await db.admin(`INSERT INTO idk.escalations (id, article_id, node_id, reason, summary, why, proposal_revision_id, raised_at, campuses, audiences)
      VALUES ($1, $2, 'ops-sec', 'conflict', 's', 'w', $3, now(), '{MNL,BNE,SEL}', '{signed-in,leaders,staff}')`, [ESC, ART, PROP]);
    const seenByOwner = await db.transaction(owner, (tx) => tx.query('SELECT id FROM idk.revisions WHERE id = $1', [PROP]));
    const seenByReader = await db.transaction(reader, (tx) => tx.query('SELECT id FROM idk.revisions WHERE id = $1', [PROP]));
    expect(seenByOwner.rowCount).toBe(1);
    expect(seenByReader.rowCount).toBe(0);
    await expect(db.transaction(owner, insertRevision('00000000-0000-4000-8000-0000000000c2'))).rejects.toThrow(/row-level security/);
    await db.transaction({ ...owner, knowledge: syntheticView(['signed-in'], true) },
      insertRevision('00000000-0000-4000-8000-0000000000c4'));
    await expect(db.transaction(reader, insertRevision('00000000-0000-4000-8000-0000000000c3'))).rejects.toThrow(/row-level security/);
  });
});
