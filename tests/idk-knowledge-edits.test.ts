import { afterAll, beforeAll, expect, it } from 'vitest';
import { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import type { KnowledgeAccess } from '../src/domain/idk/access-v2.js';
import { applyScope } from '../src/ports/idk/database.js';
import { PostgresKnowledgePublisher, publishInTx, rollbackInTx } from '../src/service/idk/knowledge/publisher.js';

const variant = '20000000-0000-0000-0000-000000000001';
const worker = { kind: 'worker', id: 'worker:synthetic' } as const;
const actor = { kind: 'person', id: 'person:preview:4321' } as const;
const access: KnowledgeAccess = { pairs: ['MNL:staff'], editCampuses: ['MNL'], bot: false, signedInAll: false };
const settings = { audiences: ['staff'], campuses: ['MNL'], kind: 'setup notes', state: 'active' } as const;
const text = { title: 'Synthetic title', summary: 'Synthetic summary', note: 'Reason for change', sources: [],
  blocks: [{ t: 'p', text: 'A synthetic paragraph.' }] };
let db: PgliteDatabase;
beforeAll(async () => { db = await PgliteDatabase.create(); }, 30_000);
afterAll(() => db.close());

it('creates a variant and publishes and rolls back directly inside scoped Edit', async () => {
  const workerPublisher = new PostgresKnowledgePublisher({ db, now: () => Date.now(), linkHosts: [] });
  const first = await workerPublisher.publish({
    ...text, actor: worker, articleId: variant, baseRevisionId: null, change: 'published', settings,
    create: { slug: 'scoped-edit-example' },
  });
  if (!first.ok) throw new Error(JSON.stringify(first));
  const txn = { role: 'app', actorId: actor.id, audiences: ['staff'], knowledge: access } as const;
  const update = { ...text, actor, author: actor, articleId: variant, baseRevisionId: first.revisionId,
    change: 'updated', writtenByAi: false, access } as const;
  await db.transaction(txn, async (tx) => {
    const denied = await publishInTx(tx, { ...update, settings: { ...settings, campuses: ['MNL', 'BNE'] } }, Date.now(), []);
    expect(denied).toMatchObject({ ok: false, reason: 'forbidden' });
  });
  const moved = await db.transaction(txn, (tx) => publishInTx(tx, {
    ...update, settings: { ...settings, state: 'outdated', authorship: 'human' }, title: 'A direct edit',
  }, Date.now(), []));
  if (!moved.ok) throw new Error(JSON.stringify(moved));
  await expect(db.transaction(txn, async (tx) => {
    await applyScope(tx, { ...txn, knowledge: { ...access, editCampuses: ['MNL', 'BNE'] } });
    await tx.query("UPDATE idk.articles SET campuses = '{MNL,BNE}' WHERE id = $1", [variant]);
  })).rejects.toThrow('outside Edit scope');
  const restored = await db.transaction(txn, (tx) => rollbackInTx(tx, {
    actor, articleId: variant, expectedRevisionId: moved.revisionId, access, reason: 'Restore the first version.',
  }, Date.now(), []));
  expect(restored).toMatchObject({ ok: true, version: 3 });
  expect(await db.admin('SELECT state, kind FROM idk.articles WHERE id = $1', [variant])).toEqual([{ state: 'active', kind: 'setup notes' }]);
});
