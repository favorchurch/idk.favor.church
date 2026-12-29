import { afterAll, beforeAll, expect, it } from 'vitest';
import { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import type { KnowledgeAccess } from '../src/domain/idk/access-v2.js';
import { contribute } from '../src/service/idk/knowledge/personal.js';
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
beforeAll(async () => { db = await PgliteDatabase.create(); });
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
  // Retiring is B3's: an editor is told so, instead of the write failing on the database's own rule.
  const retired = await db.transaction(txn, (tx) => publishInTx(tx, { ...update, settings: { ...settings, state: 'inactive' } }, Date.now(), []));
  expect(retired).toMatchObject({ ok: false, reason: 'forbidden' });
  expect(await db.admin('SELECT state FROM idk.articles WHERE id = $1', [variant])).toEqual([{ state: 'active' }]);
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

it('rolls back one version only, never past a version the editor cannot see', async () => {
  const workerPublisher = new PostgresKnowledgePublisher({ db, now: () => Date.now(), linkHosts: [] });
  const articleId = '20000000-0000-4000-8000-000000000009';
  const v1 = await workerPublisher.publish({
    ...text, actor: worker, articleId, baseRevisionId: null, change: 'published', settings, create: { slug: 'rollback-one-step-example' },
  });
  if (!v1.ok) throw new Error(JSON.stringify(v1));
  // Version 2 is for another campus, outside this editor's View; version 3 is back in it.
  const v2 = await workerPublisher.publish({
    ...text, title: 'Synthetic second version', actor: worker, articleId, baseRevisionId: v1.revisionId, change: 'updated', settings: { ...settings, campuses: ['BNE'] },
  });
  if (!v2.ok) throw new Error(JSON.stringify(v2));
  const v3 = await workerPublisher.publish({
    ...text, title: 'Synthetic third version', actor: worker, articleId, baseRevisionId: v2.revisionId, change: 'updated', settings,
  });
  if (!v3.ok) throw new Error(JSON.stringify(v3));
  const txn = { role: 'app', actorId: actor.id, audiences: ['staff'], knowledge: access } as const;
  const rolled = await db.transaction(txn, (tx) => rollbackInTx(tx, {
    actor, articleId, expectedRevisionId: v3.revisionId, access, reason: 'Synthetic rollback.',
  }, Date.now(), []));
  expect(rolled).toMatchObject({ ok: false });
  expect(await db.admin('SELECT current_version FROM idk.articles WHERE id = $1', [articleId])).toEqual([{ current_version: 3 }]);
});

it('holds private suggestions for Bananabot and rate-limits each proposer', async () => {
  const workerPublisher = new PostgresKnowledgePublisher({ db, now: () => Date.now(), linkHosts: [] });
  const articleId = '20000000-0000-4000-8000-000000000002';
  const first = await workerPublisher.publish({
    ...text, actor: worker, articleId, baseRevisionId: null, change: 'published', settings,
    create: { slug: 'scope-suggestion-example' },
  });
  if (!first.ok) throw new Error(JSON.stringify(first));
  const knowledge = { ...access, editCampuses: [] };
  const reader = { actorId: actor.id, audiences: ['staff'], knowledge };
  const txn = { role: 'app', actorId: actor.id, audiences: ['staff'], knowledge } as const;
  const suggestion = { ...text, articleId, baseRevisionId: first.revisionId, title: 'A private suggestion' };
  const send = (body: Record<string, unknown>) =>
    db.transaction(txn, (tx) => contribute(tx, reader, actor, body, Date.now(), []));
  expect(await send({ ...suggestion, audiences: ['admins'] })).toMatchObject({ ok: false, error: 'forbidden' });
  const initial = await send(suggestion);
  if (!initial.ok) throw new Error(JSON.stringify(initial));
  for (let n = 1; n < 10; n++) expect(await send(suggestion)).toMatchObject({ ok: true });
  expect(await send(suggestion)).toMatchObject({ ok: false, error: 'rate_limit' });
  expect(await db.transaction({ ...txn, actorId: 'person:preview:123' },
    (tx) => tx.query("SELECT id FROM idk.revisions WHERE change = 'contribution'"))).toMatchObject({ rows: [] });
  expect(await workerPublisher.publishContribution(worker, initial.value.id)).toMatchObject({ ok: true, version: 2 });
});

it('refuses a source listed twice, which would move later citations onto the wrong source', async () => {
  const publisher = new PostgresKnowledgePublisher({ db, now: () => Date.now(), linkHosts: [] });
  const twice = { sourceId: 'synthetic-source', sourceVersion: '1', evidenceId: 'synthetic-evidence' };
  const refused = await publisher.publish({
    ...text, sources: [twice, twice], actor: worker, articleId: '20000000-0000-0000-0000-000000000009', baseRevisionId: null,
    change: 'published', settings, create: { slug: 'twice-cited-example' },
  });
  expect(refused.ok).toBe(false);
  expect(JSON.stringify(refused)).toMatch(/listed once/);
});

it('refuses a new article whose slug is another article’s old address, or shaped like an id', async () => {
  const publisher = new PostgresKnowledgePublisher({ db, now: () => Date.now(), linkHosts: [] });
  const first = '20000000-0000-0000-0000-000000000011';
  const made = await publisher.publish({ ...text, actor: worker, articleId: first, baseRevisionId: null, change: 'published', settings,
    create: { slug: 'synthetic-current-address' } });
  if (!made.ok) throw new Error(JSON.stringify(made));
  await db.admin(`INSERT INTO idk.article_slug_aliases (slug, article_id) VALUES ('synthetic-old-address', $1)`, [first]);
  const taken = await publisher.publish({ ...text, actor: worker, articleId: '20000000-0000-0000-0000-000000000012', baseRevisionId: null,
    change: 'published', settings, create: { slug: 'synthetic-old-address' } });
  expect(taken).toMatchObject({ ok: false, reason: 'invalid' });
  const idShaped = await publisher.publish({ ...text, actor: worker, articleId: '20000000-0000-0000-0000-000000000013', baseRevisionId: null,
    change: 'published', settings, create: { slug: '30000000-0000-0000-0000-000000000001' } });
  expect(idShaped).toMatchObject({ ok: false, reason: 'invalid' });
  expect(await db.admin(`SELECT id FROM idk.articles WHERE id IN ('20000000-0000-0000-0000-000000000012', '20000000-0000-0000-0000-000000000013')`)).toEqual([]);
});
