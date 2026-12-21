import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import type { KnowledgeAccess } from '../src/domain/idk/access-v2.js';
import { search, typedPrefix } from '../src/service/idk/knowledge/read.js';

// An article with campus guidance is searched by its title and summary only. Its title must rank as
// a title, above an article that only mentions the word in its body.
let db: PgliteDatabase;
const campus = '20000000-0000-0000-0000-000000000001';
const body = '20000000-0000-0000-0000-000000000002';
const staff: KnowledgeAccess = { pairs: ['MNL:staff'], signedInAll: false, bot: false, editCampuses: [] };

beforeAll(async () => {
  db = await PgliteDatabase.create();
  await db.admin(`INSERT INTO idk.articles (id, family_id, slug, category, section, audiences, campuses, state)
    VALUES ($1, $1, 'synthetic-parking', 'synthetic', 'synthetic', '{staff}', '{MNL}', 'active'),
           ($2, $2, 'synthetic-roster', 'synthetic', 'synthetic', '{staff}', '{MNL}', 'active')`, [campus, body]);
  await db.admin(`INSERT INTO idk.revisions
    (article_id, id, title, summary, change, schema_version, blocks, author_kind, author_id, version, created_at, audiences, campuses,
      search_text, search_document)
    SELECT a.id, gen_random_uuid(), v.title, v.summary, 'published', 1, v.blocks::jsonb, 'worker', 'worker:test', 1, now(),
      a.audiences, a.campuses, v.text,
      setweight(to_tsvector('english', v.title), 'A') || setweight(to_tsvector('english', v.summary), 'B') ||
      setweight(to_tsvector('english', v.text), 'C')
    FROM idk.articles a JOIN (VALUES
      ($1::uuid, 'Synthetic parking', 'Where to leave a car on a Sunday.',
        '[{"t":"campus","standard":"Synthetic standard","campuses":[{"name":"Manila","text":"Level two."}]}]', ''),
      ($2::uuid, 'Synthetic roster', 'How a team roster is kept.', '[]',
        'Rosters list who serves. Parking volunteers are on it too, and so is parking for the team.')
    ) AS v(id, title, summary, blocks, text) ON v.id = a.id`, [campus, body]);
  await db.admin(`UPDATE idk.articles a SET published_revision_id = r.id, current_version = 1 FROM idk.revisions r WHERE r.article_id = a.id`);
});
afterAll(() => db.close());

describe('search ranking', () => {
  it('ranks a campus-guidance article by its title like any other article', async () => {
    const actorId = 'person:preview:654';
    await db.transaction({ role: 'app', actorId, audiences: ['staff'], knowledge: staff }, async (tx) => {
      const hits = await search(tx, 'parking', {}, 5);
      expect(hits.map((h) => h.article.slug)).toEqual(['synthetic-parking', 'synthetic-roster']);
    });
  });

  it('matches the last word as the start of a word while it is being typed, in the search box only', async () => {
    const actorId = 'person:preview:654';
    await db.transaction({ role: 'app', actorId, audiences: ['staff'], knowledge: staff }, async (tx) => {
      expect(await search(tx, 'rost', {}, 5)).toEqual([]);
      expect((await search(tx, 'rost', {}, 5, true, 'typed')).map((h) => h.article.slug)).toEqual(['synthetic-roster']);
      expect((await search(tx, 'team ros', {}, 5, true, 'typed')).map((h) => h.article.slug)).toEqual(['synthetic-roster']);
      expect(await search(tx, 'hymn ros', {}, 5, true, 'typed')).toEqual([]);
      // "or" offers a choice: either word finds the article.
      expect((await search(tx, 'hymn or roster', {}, 5, true, 'typed')).map((h) => h.article.slug)).toEqual(['synthetic-roster']);
    });
  });
});

describe('the word still being typed', () => {
  it('is the last plain word, and never search syntax', () => {
    expect(typedPrefix('team ros')).toEqual({ rest: 'team ', prefix: 'ros' });
    expect(typedPrefix('requ')).toEqual({ rest: '', prefix: 'requ' });
    expect(typedPrefix('team -ros')).toBeNull();
    expect(typedPrefix('"team ros')).toBeNull();
    expect(typedPrefix('team ')).toBeNull();
    expect(typedPrefix('hymn or ros')).toBeNull();
    expect(typedPrefix('hymn OR ros')).toBeNull();
    expect(typedPrefix('orange ros')).toEqual({ rest: 'orange ', prefix: 'ros' });
  });
});
