import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import type { KnowledgeAccess } from '../src/domain/idk/access-v2.js';
import { readArticle, readableAsset, search, tree } from '../src/service/idk/knowledge/read.js';

let db: PgliteDatabase;
const family = '10000000-0000-0000-0000-000000000000';
const first = '10000000-0000-0000-0000-000000000001';
const second = '10000000-0000-0000-0000-000000000002';
const staff: KnowledgeAccess = { pairs: ['MNL:staff'], signedInAll: false, bot: false, editCampuses: [] };
const admin: KnowledgeAccess = { ...staff, pairs: ['MNL:staff', 'BNE:admins'] };

beforeAll(async () => {
  db = await PgliteDatabase.create();
  await db.admin(`INSERT INTO idk.articles (id, family_id, slug, audience, category, section, audiences, campuses, state)
    VALUES ($1, $3, 'visible-example', 'staff', 'synthetic', 'synthetic', '{staff}', '{MNL}', 'outdated'),
           ($2, $3, 'hidden-example', 'staff', 'synthetic', 'synthetic', '{admins}', '{BNE}', 'active')`, [first, second, family]);
  await db.admin(`INSERT INTO idk.revisions
    (article_id, id, title, summary, change, schema_version, blocks, author_kind, author_id, version, created_at, audiences, campuses,
      search_text, search_document, agent_path, agent_commit)
    SELECT id, gen_random_uuid(), 'Synthetic common title', 'Synthetic summary', 'published', 1,
      CASE WHEN id = $1::uuid THEN '[{"t":"campus","standard":"Synthetic standard","campuses":[{"name":"Brisbane","text":"confidential quokka"}]}]'::jsonb
        ELSE '[]'::jsonb END,
      'worker', 'worker:test', 1, now(), audiences, campuses, 'confidential quokka',
      to_tsvector('english','Synthetic common title confidential quokka'),
      CASE WHEN id = $2::uuid THEN 'skills/sample/SKILL.md' END,
      CASE WHEN id = $2::uuid THEN repeat('a',40) END
    FROM idk.articles WHERE family_id = $3`, [first, second, family]);
  await db.admin(`UPDATE idk.articles a SET published_revision_id = r.id, current_version = 1 FROM idk.revisions r WHERE r.article_id = a.id`);
  await db.admin(`INSERT INTO idk.assets
    (id, kind, media_type, size_bytes, sha256, object_key, audience, created_by_kind, created_by_id, created_at, state, article_id)
    VALUES ('synthetic-hidden-image','image','image/png',1,repeat('b',64),'hidden.png','staff','worker','worker:test',now(),'approved',$1)`, [second]);
}, 30_000);
afterAll(() => db.close());

describe('View for variants', () => {
  it('groups only visible variants and admits Outdated articles', async () => {
    const actorId = 'person:preview:321';
    await db.transaction({ role: 'app', actorId, audiences: ['staff'], knowledge: staff }, async (tx) => {
      const view = await readArticle(tx, { actorId, audiences: ['staff'], knowledge: staff }, 'visible-example', []);
      expect(view?.state).toBe('outdated');
      expect(view?.variants.map((variant) => variant.slug)).toEqual(['visible-example']);
      expect(view?.blocks).toEqual([{ t: 'campus', standard: 'Synthetic standard', campuses: [] }]);
      expect(await readableAsset(tx, 'synthetic-hidden-image')).toBeNull();
      expect(await search(tx, 'quokka', {}, 5)).toEqual([]);
      expect(await readArticle(tx, { actorId, audiences: ['staff'], knowledge: staff }, 'hidden-example', [])).toBeNull();
    });
    await db.transaction({ role: 'app', actorId, audiences: ['staff', 'admins'], knowledge: admin }, async (tx) => {
      const reader = { actorId, audiences: ['staff', 'admins'], knowledge: admin };
      const hits = await search(tx, 'synthetic', {}, 5);
      expect(hits).toHaveLength(1);
      const variants = hits[0]?.variants ?? [];
      expect(variants).toHaveLength(2);
      expect(new Set(variants.map((variant) => variant.kbNumber)).size).toBe(2);
      expect(await tree(tx, reader)).toMatchObject({ total: 1 });
      const number = variants.find((variant) => variant.slug === 'hidden-example')?.kbNumber;
      const view = await readArticle(tx, reader, `KB-${number}`, []);
      expect(view?.agentVersion).toMatchObject({ repo: 'favorchurch/favor-skills', path: 'skills/sample/SKILL.md' });
    });
  });
});
