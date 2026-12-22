// The knowledge read routes and the publisher, against in-process Postgres with the real roles and
// row policies. Synthetic people, sources and articles only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { A, knowledgeHarness, paragraph, steward, type Harness } from './idk-knowledge-fixture.js';

let h: Harness;
beforeAll(async () => {
  h = await knowledgeHarness();
}, 60_000);
afterAll(async () => h.db.close());

const count = async (sql: string, params: unknown[] = []) => Number((await h.db.admin<{ n: number }>(sql, params))[0]?.n);

describe('a failure inside a route', () => {
  it('answers 500 unavailable as JSON, and nothing of the error leaves the service', async () => {
    const original = h.db.transaction.bind(h.db);
    h.db.transaction = (() => Promise.reject(new Error('relation "idk.synthetic_internal" does not exist'))) as typeof h.db.transaction;
    let response: Response;
    try {
      response = await h.call('ana', '/v1/knowledge/tree');
    } finally {
      h.db.transaction = original;
    }
    expect(response.status).toBe(500);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ error: 'unavailable' });
    expect(text).not.toContain('synthetic_internal');
  });
});

describe('signed out', () => {
  it('answers 401 signed_out and nothing else on every knowledge and personal route', async () => {
    const routes: [string, string][] = [
      ['GET', '/v1/knowledge/tree'], ['GET', '/v1/knowledge/index'], ['GET', '/v1/knowledge/search?q=weekend'],
      ['GET', '/v1/knowledge/articles/weekend-email'], ['GET', '/v1/knowledge/articles/weekend-email/sections/when-it-is-due'],
      ['GET', '/v1/knowledge/paths'], ['GET', '/v1/knowledge/paths/x'], ['GET', '/v1/knowledge/changes'],
      ['GET', '/v1/knowledge/assets/synthetic-screenshot'], ['PUT', `/v1/me/stars/${A.email}`], ['DELETE', `/v1/me/stars/${A.email}`],
      ['PUT', `/v1/me/helpfulness/${A.email}`], ['PUT', `/v1/me/ticks/${A.email}/email-brief`], ['POST', '/v1/me/reading'],
      ['DELETE', '/v1/me/reading'], ['GET', '/v1/me/knowledge'], ['GET', '/v1/me/preferences'], ['PATCH', '/v1/me/preferences'],
      ['POST', '/v1/knowledge/contributions'], ['POST', `/v1/knowledge/articles/${A.email}/endorse`],
      ['DELETE', `/v1/knowledge/articles/${A.email}/endorse`], ['GET', '/v1/knowledge/escalations'],
      ['POST', '/v1/knowledge/escalations/x/decide'],
    ];
    for (const [method, path] of routes) {
      const response = await h.json(null, path, { method, ...(method === 'GET' || method === 'DELETE' ? {} : { body: {} }) });
      expect({ path, ...response }).toEqual({ path, status: 401, body: { error: 'signed_out' } });
    }
  });

  it('refuses an unsafe method from another origin, or with no origin, before anything else', async () => {
    expect((await h.call('ana', `/v1/me/stars/${A.email}`, { method: 'PUT', origin: null })).status).toBe(403);
    expect((await h.call('ana', `/v1/me/stars/${A.email}`, { method: 'PUT', origin: 'https://evil.example.test' })).status).toBe(403);
  });
});

describe('the tree and the index', () => {
  it('counts only what the reader may read, and leaves out empty and unreadable nodes', async () => {
    const ana = await h.json<{ categories: { id: string; count: number; children: { id: string; count: number }[] }[]; total: number }>('ana', '/v1/knowledge/tree');
    expect(ana.body.total).toBe(2);
    expect(ana.body.categories.map((c) => [c.id, c.count])).toEqual([['work-with-tech', 2]]);
    expect(ana.body.categories[0]?.children.map((c) => [c.id, c.count])).toEqual([['requests', 2]]);
    expect(JSON.stringify(ana.body)).not.toMatch(/people-matters|payroll|empty-section/);
    const ben = await h.json<{ categories: { id: string; count: number }[]; total: number }>('ben', '/v1/knowledge/tree');
    expect(ben.body.categories.map((c) => [c.id, c.count])).toEqual([['work-with-tech', 3], ['people-matters', 1]]);
    const nobody = await h.json('nobody', '/v1/knowledge/tree');
    expect(nobody.body).toEqual({ categories: [], total: 0 });
  });

  it('answers a node the reader cannot read exactly like one that does not exist', async () => {
    const unreadable = await h.json('ana', '/v1/knowledge/index?node=payroll');
    const empty = await h.json('ana', '/v1/knowledge/index?node=empty-section');
    const missing = await h.json('ana', '/v1/knowledge/index?node=no-such-node');
    expect(unreadable).toEqual({ status: 404, body: { error: 'not_found' } });
    expect(empty).toEqual(unreadable);
    expect(missing).toEqual(unreadable);
    expect((await h.json('ben', '/v1/knowledge/index?node=payroll')).status).toBe(200);
  });

  it('takes a node by its own id before an alias that names another node', async () => {
    await h.db.admin(`INSERT INTO idk.taxonomy_aliases (alias, node_id) VALUES ('requests', 'work-with-tech')`);
    try {
      const own = await h.json<{ node: string }>('ana', '/v1/knowledge/index?node=requests');
      expect(own.body.node).toBe('requests');
    } finally {
      await h.db.admin(`DELETE FROM idk.taxonomy_aliases WHERE alias = 'requests'`);
    }
  });

  it('resolves a node alias and filters by kind and campus within what the reader may read', async () => {
    const byAlias = await h.json<{ node: string; articles: { slug: string }[] }>('ana', '/v1/knowledge/index?node=tech');
    expect(byAlias.body.node).toBe('work-with-tech');
    expect(byAlias.body.articles.map((a) => a.slug)).toEqual(['how-requests-work', 'weekend-email']);
    const sops = await h.json<{ articles: { slug: string }[] }>('ben', '/v1/knowledge/index?kind=sop');
    expect(sops.body.articles.map((a) => a.slug)).toEqual(['weekend-email']);
    const central = await h.json<{ articles: { slug: string }[] }>('ana', '/v1/knowledge/index?campus=central');
    expect(central.body.articles.map((a) => a.slug)).toEqual(['weekend-email']);
    const north = await h.json<{ articles: { slug: string }[] }>('ana', '/v1/knowledge/index?campus=MNL');
    expect(north.body.articles.map((a) => a.slug)).toEqual(['how-requests-work', 'weekend-email']);
    expect((await h.json('ana', '/v1/knowledge/index?kind=custom')).body).toEqual({ articles: [] });
  });
});

describe('search', () => {
  it('never returns, counts or snippets a revision the reader may not read', async () => {
    const ana = await h.json<{ hits: unknown[] }>('ana', '/v1/knowledge/search?q=zanzibar');
    expect(ana).toEqual({ status: 200, body: { hits: [] } });
    const ben = await h.json<{ hits: { article: { slug: string } }[] }>('ben', '/v1/knowledge/search?q=zanzibar');
    expect(ben.body.hits.map((x) => x.article.slug).sort()).toEqual(['leader-notes', 'payroll-dates']);
  });

  it('marks matches with the inline bold mark only, and searches only the published text', async () => {
    const hit = await h.json<{ hits: { article: { slug: string }; snippet: string }[] }>('ana', '/v1/knowledge/search?q=marmalade');
    expect(hit.body.hits).toHaveLength(1);
    expect(hit.body.hits[0]?.snippet).toMatch(/\*\*marmalade\*\*/);
    expect(hit.body.hits[0]?.snippet).not.toMatch(/</);
    // An unpublished article's words are not searchable, even for a reader of its tier.
    await h.db.admin(`INSERT INTO idk.revisions (article_id, id, title, schema_version, blocks, author_kind, author_id, created_at,
      change, search_text, search_document) VALUES ($1, gen_random_uuid(), 'Draft', 1, '[]', 'worker', 'w', now(), 'contribution',
      'quokka', to_tsvector('english', 'quokka'))`, [A.spare]);
    expect((await h.json<{ hits: unknown[] }>('ben', '/v1/knowledge/search?q=quokka')).body.hits).toEqual([]);
  });

  it('refuses an over-long query and an out-of-range limit', async () => {
    expect((await h.json('ana', `/v1/knowledge/search?q=${'a'.repeat(301)}`)).status).toBe(400);
    expect((await h.json('ana', '/v1/knowledge/search?q=x&limit=500')).status).toBe(400);
  });
});

describe('reading an article', () => {
  it('projects the contract shape, with the AI line flag for an article B3 wrote and published', async () => {
    const { status, body } = await h.json<Record<string, unknown>>('ana', '/v1/knowledge/articles/weekend-email');
    expect(status).toBe(200);
    expect(body).toMatchObject({
      id: A.email, slug: 'weekend-email', canonicalSlug: 'weekend-email', title: 'The weekend email', kind: 'sop',
      topic: 'requests', sub: 'email-requests', visibility: 'signed-in', writtenBy: 'b3', publishedBy: 'b3', version: 1,
      aiAuthored: true, stamp: null, watch: null, unshown: 0, answer: 'Send the brief by Tuesday noon.',
      sources: [{ title: 'The synthetic request SOP', kind: 'Decision record' }],
      // No check on record yet: null, never a match.
      check: null,
      mine: { starred: false, useful: null, ticks: {} },
    });
    expect(body.anchors).toEqual([
      { id: 'when-it-is-due', level: 2, text: 'When it is due' }, { id: 'who-to-ask', level: 2, text: 'Who to ask' },
    ]);
    expect((body.history as { action: string }[]).map((x) => x.action)).toEqual(['published']);
  });

  it('answers an article the reader may not read exactly like one that does not exist', async () => {
    const hidden = await h.json('ana', '/v1/knowledge/articles/payroll-dates');
    const byId = await h.json('ana', `/v1/knowledge/articles/${A.staff}`);
    const missing = await h.json('ana', '/v1/knowledge/articles/no-such-article');
    const unpublished = await h.json('ben', '/v1/knowledge/articles/spare-article');
    for (const r of [hidden, byId, missing, unpublished]) expect(r).toEqual({ status: 404, body: { error: 'not_found' } });
  });

  it('resolves an old slug to the canonical one', async () => {
    const { body } = await h.json<{ slug: string; canonicalSlug: string }>('ana', '/v1/knowledge/articles/sunday-email');
    expect(body.canonicalSlug).toBe('weekend-email');
  });

  it('checks every block again on the way out, and leaves out only the one that fails', async () => {
    const revision = await h.current(A.guide);
    await h.db.admin(`UPDATE idk.revisions SET blocks = blocks || '[{"t":"p","text":"<script>x</script>"},{"t":"constructor"}]'::jsonb
      WHERE article_id = $1 AND id = $2`, [A.guide, revision]);
    const { body } = await h.json<{ blocks: unknown[]; unshown: number }>('ana', '/v1/knowledge/articles/how-requests-work');
    expect(body.unshown).toBe(2);
    expect(body.blocks).toEqual([paragraph('Requests start in a conversation. Mention marmalade once.')]);
  });

  it('hides a picture the reader may not see, even inside an article they may read', async () => {
    const revision = await h.current(A.leaders);
    await h.db.admin(`UPDATE idk.revisions SET blocks = blocks || '[{"t":"figure","asset":"synthetic-staff-picture","alt":"A staff picture"}]'::jsonb
      WHERE article_id = $1 AND id = $2`, [A.leaders, revision]);
    const olu = await h.json<{ unshown: number }>('olu', '/v1/knowledge/articles/leader-notes');
    const ben = await h.json<{ unshown: number }>('ben', '/v1/knowledge/articles/leader-notes');
    expect([olu.body.unshown, ben.body.unshown]).toEqual([1, 1]);
    await h.publish(A.staff, [paragraph('Payroll closes on the twentieth. Zanzibar is the code word.'),
      { t: 'figure', asset: 'synthetic-staff-picture', alt: 'A staff picture' }], { title: 'Payroll dates' });
    expect((await h.json<{ unshown: number }>('ben', '/v1/knowledge/articles/payroll-dates')).body.unshown).toBe(0);
  });
});

describe('the publisher', () => {
  it('publishes against the version it read, and a stale write is refused with nothing written', async () => {
    const base = await h.current(A.email);
    const before = await count('SELECT count(*)::int AS n FROM idk.revisions');
    const audits = await count('SELECT count(*)::int AS n FROM idk.audit_log');
    await h.publish(A.email, [
      { t: 'answer', text: 'Send the brief by **Tuesday noon**.[^1]' },
      { t: 'h2', text: 'When it goes out' },
      paragraph('The weekend email goes out on Friday now.'),
      { t: 'checklist', id: 'email-brief', items: ['Write the copy.', 'Pick a picture.', 'Ask for a test send.'] },
      { t: 'h2', text: 'Who to ask' },
      paragraph('Ask the communications team.'),
    ], { title: 'The weekend email', summary: 'How the weekend email request works.' });
    const stale = await h.publisher.publish({
      actor: steward, articleId: A.email, baseRevisionId: base, title: 'Older idea', summary: '', blocks: [paragraph('Thursday.')],
      change: 'updated', note: '', sources: [],
    });
    expect(stale).toMatchObject({ ok: false, reason: 'stale' });
    expect(await count('SELECT count(*)::int AS n FROM idk.revisions')).toBe(before + 1);
    expect(await count('SELECT count(*)::int AS n FROM idk.audit_log')).toBe(audits + 1);
    expect(await count('SELECT count(*)::int AS n FROM idk.publication_audit WHERE article_id = $1', [A.email])).toBe(2);
  });

  it('keeps an old section link working after the heading is reworded', async () => {
    const moved = await h.json('ana', '/v1/knowledge/articles/sunday-email/sections/when-it-is-due');
    expect(moved).toEqual({ status: 200, body: { canonicalSlug: 'weekend-email', anchor: 'when-it-goes-out' } });
    const same = await h.json('ana', '/v1/knowledge/articles/weekend-email/sections/who-to-ask');
    expect(same.body).toEqual({ canonicalSlug: 'weekend-email', anchor: 'who-to-ask' });
    expect((await h.json('ana', '/v1/knowledge/articles/weekend-email/sections/never-was')).status).toBe(404);
    expect((await h.json('ana', '/v1/knowledge/articles/payroll-dates/sections/anything')).status).toBe(404);
  });

  it('validates every publication, whoever asks, and an invalid one writes nothing', async () => {
    const before = await count('SELECT count(*)::int AS n FROM idk.revisions');
    for (const blocks of [
      [{ t: 'p', text: '<b>markup</b>' }],
      [{ t: 'figure', asset: 'https://example.test/x.png', alt: 'x' }],
      [{ t: 'figure', asset: 'synthetic-staff-picture', alt: 'A picture more restricted than the article' }],
      [{ t: 'constructor' }],
      [paragraph('Cites a source it does not have.[^2]')],
      [{ t: 'links', items: [{ label: 'x', href: 'javascript:alert(1)' }] }],
    ]) {
      const outcome = await h.publisher.publish({
        actor: steward, articleId: A.email, baseRevisionId: await h.current(A.email), title: 'T', summary: '', blocks,
        change: 'updated', note: '', sources: [{ sourceId: 'synthetic-sop', sourceVersion: '1', evidenceId: 'e' }],
      });
      expect(outcome).toMatchObject({ ok: false, reason: 'invalid' });
    }
    const markupTitle = await h.publisher.publish({
      actor: steward, articleId: A.email, baseRevisionId: await h.current(A.email), title: '<i>T</i>', summary: '',
      blocks: [paragraph('Fine.')], change: 'updated', note: '', sources: [],
    });
    expect(markupTitle).toMatchObject({ ok: false, reason: 'invalid' });
    expect(await count('SELECT count(*)::int AS n FROM idk.revisions')).toBe(before);
  });

  it('keeps a picture’s own audience after it is placed in an article, so widening the article cannot widen the picture', async () => {
    const picture = { t: 'figure', asset: 'synthetic-staff-picture', alt: 'A staff picture' };
    await h.publish(A.staff, [paragraph('Payroll closes on the twentieth.'), picture], { title: 'Payroll dates' });
    const widened = await h.publisher.publish({
      actor: steward, articleId: A.staff, baseRevisionId: await h.current(A.staff), title: 'Payroll dates', summary: '',
      blocks: [paragraph('Payroll closes on the twentieth.'), picture], change: 'updated', note: '', sources: [],
      settings: { audiences: ['signed-in', 'leaders', 'staff'], campuses: ['MNL', 'BNE', 'SEL'], kind: 'policy', state: 'active' },
    });
    expect(widened).toMatchObject({ ok: false, reason: 'invalid' });
    // Without the picture, the same change goes through.
    const withoutPicture = await h.publisher.publish({
      actor: steward, articleId: A.staff, baseRevisionId: await h.current(A.staff), title: 'Payroll dates', summary: '',
      blocks: [paragraph('Payroll closes on the twentieth.')], change: 'updated', note: '', sources: [],
      settings: { audiences: ['signed-in', 'leaders', 'staff'], campuses: ['MNL', 'BNE', 'SEL'], kind: 'policy', state: 'active' },
    });
    expect(withoutPicture).toMatchObject({ ok: true });
    // Back to staff only, as the later tests expect.
    const restored = await h.publisher.publish({
      actor: steward, articleId: A.staff, baseRevisionId: await h.current(A.staff), title: 'Payroll dates', summary: '',
      blocks: [paragraph('Payroll closes on the twentieth.'), picture], change: 'updated', note: '', sources: [],
      settings: { audiences: ['staff'], campuses: ['MNL', 'BNE', 'SEL'], kind: 'policy', state: 'active' },
    });
    expect(restored).toMatchObject({ ok: true });
  });

  it('will not republish a source to readers it may not reach, and refuses unknown sources', async () => {
    const outcome = await h.publisher.publish({
      actor: steward, articleId: A.guide, baseRevisionId: await h.current(A.guide), title: 'How requests work', summary: '',
      blocks: [paragraph('From a restricted source.[^1]')], change: 'updated', note: '',
      sources: [{ sourceId: 'synthetic-staff-source', sourceVersion: '1', evidenceId: 'e' }],
    });
    expect(outcome).toMatchObject({ ok: false, reason: 'invalid' });
    expect((outcome as { detail: readonly string[] }).detail.join(' ')).toMatch(/does not allow republishing/);
    const unknown = await h.publisher.publish({
      actor: steward, articleId: A.guide, baseRevisionId: await h.current(A.guide), title: 'X', summary: '',
      blocks: [paragraph('x')], change: 'updated', note: '', sources: [{ sourceId: 'nope', sourceVersion: '1', evidenceId: 'e' }],
    });
    expect(unknown).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('does not take a person through the port, and refuses a missing article', async () => {
    const person = await h.publisher.publish({
      actor: { kind: 'person', id: 'person:synthetic-ben' }, articleId: A.email, baseRevisionId: await h.current(A.email),
      title: 'T', summary: '', blocks: [paragraph('x')], change: 'updated', note: '', sources: [],
    });
    expect(person).toMatchObject({ ok: false, reason: 'forbidden' });
    const missing = await h.publisher.publish({
      actor: steward, articleId: '00000000-0000-4000-8000-0000000000ff', baseRevisionId: null, title: 'T', summary: '',
      blocks: [paragraph('x')], change: 'published', note: '', sources: [],
    });
    expect(missing).toMatchObject({ ok: false, reason: 'not-found' });
  });

  it('stops publishing new text when the kill switch is engaged', async () => {
    await h.db.admin(`INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at) VALUES ('knowledge-publish', true, 'synthetic', 'test', now())`);
    const outcome = await h.publisher.publish({
      actor: steward, articleId: A.guide, baseRevisionId: await h.current(A.guide), title: 'X', summary: '',
      blocks: [paragraph('x')], change: 'updated', note: '', sources: [],
    });
    expect(outcome).toMatchObject({ ok: false, reason: 'switched-off' });
    await h.db.admin(`UPDATE idk.kill_switches SET engaged = false WHERE name = 'knowledge-publish'`);
  });

  it('checks the steward switch again in the transaction that writes, for every bot write', async () => {
    // Engaged after the control plane's own check: the publisher still refuses, and nothing is written.
    await h.db.admin(`INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at) VALUES ('steward', true, 'synthetic', 'test', now())
      ON CONFLICT (name) DO UPDATE SET engaged = true`);
    const before = await count('SELECT count(*)::int AS n FROM idk.revisions');
    const base = await h.current(A.guide);
    const retire = h.publisher.deprecate;
    if (retire === undefined) throw new Error('The publisher retires articles.');
    const outcomes = [
      await h.publisher.publish({ actor: steward, articleId: A.guide, baseRevisionId: base, title: 'X', summary: '',
        blocks: [paragraph('x')], change: 'updated', note: '', sources: [] }),
      await h.publisher.rollback({ actor: steward, articleId: A.guide, expectedRevisionId: base, reason: 'x' }),
      await retire.call(h.publisher, { worker: steward, articleId: A.guide, expectedRevisionId: base, replacementId: null, reason: 'x' }),
    ];
    await h.db.admin(`UPDATE idk.kill_switches SET engaged = false WHERE name = 'steward'`);
    for (const outcome of outcomes) expect(outcome).toMatchObject({ ok: false, reason: 'switched-off' });
    expect(await count('SELECT count(*)::int AS n FROM idk.revisions')).toBe(before);
    expect((await h.db.admin<{ state: string }>('SELECT state FROM idk.articles WHERE id = $1', [A.guide]))[0]?.state).toBe('active');
  });

  it('rolls back as a new version carrying the earlier text and a reason; history keeps every version', async () => {
    const current = await h.current(A.email);
    const stale = await h.publisher.rollback({ actor: steward, articleId: A.email, expectedRevisionId: A.guide, reason: 'Wrong day.' });
    expect(stale).toMatchObject({ ok: false, reason: 'stale' });
    // With publishing switched off, a mistake can still be taken back to text that was published.
    await h.db.admin(`UPDATE idk.kill_switches SET engaged = true WHERE name = 'knowledge-publish'`);
    const outcome = await h.publisher.rollback({ actor: steward, articleId: A.email, expectedRevisionId: current, reason: 'The Friday change was wrong.' });
    await h.db.admin(`UPDATE idk.kill_switches SET engaged = false WHERE name = 'knowledge-publish'`);
    expect(outcome).toMatchObject({ ok: true, version: 3 });
    const { body } = await h.json<{ version: number; blocks: { t: string; text?: string }[]; history: { version: number; action: string; note: string }[] }>(
      'ana', '/v1/knowledge/articles/weekend-email');
    expect(body.version).toBe(3);
    expect(body.blocks.some((b) => b.text === 'The weekend email goes out on Thursday. Bring the copy early.')).toBe(true);
    expect(body.history.filter((x) => x.action !== 'checked').map((x) => [x.version, x.action])).toEqual([[1, 'published'], [2, 'updated'], [3, 'rolled-back']]);
    expect(body.history.at(-1)?.note).toBe('The Friday change was wrong.');
    const nothing = await h.publisher.rollback({ actor: steward, articleId: A.guide, expectedRevisionId: await h.current(A.guide), reason: 'x' });
    expect(nothing).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('refuses a replacement that does not exist, as not found rather than an outage', async () => {
    const missing = await h.publisher.deprecate({ worker: steward, articleId: A.guide, expectedRevisionId: await h.current(A.guide),
      replacementId: '00000000-0000-4000-8000-00000000dead', reason: 'x' });
    expect(missing).toMatchObject({ ok: false, reason: 'not-found' });
  });

  it('keeps the related link when the replaced variant becomes Inactive', async () => {
    const stale = await h.publisher.deprecate({ worker: steward, articleId: A.guide, expectedRevisionId: A.email, replacementId: A.email, reason: 'x' });
    expect(stale).toMatchObject({ ok: false, reason: 'stale' });
    const done = await h.publisher.deprecate({ worker: steward, articleId: A.guide, expectedRevisionId: await h.current(A.guide), replacementId: A.email, reason: 'Merged.' });
    expect(done.ok).toBe(true);
    const index = await h.json<{ articles: { slug: string }[] }>('ana', '/v1/knowledge/index');
    expect(index.body.articles.map((a) => a.slug)).toEqual(['weekend-email']);
    const old = await h.json<{ state: string; replacedBy: string }>('ana', '/v1/knowledge/articles/how-requests-work');
    expect(old).toEqual({ status: 404, body: { error: 'not_found' } });
    expect(await h.db.admin('SELECT related_id FROM idk.article_related WHERE article_id = $1', [A.guide])).toEqual([{ related_id: A.email }]);
    const again = await h.publisher.publish({
      actor: steward, articleId: A.guide, baseRevisionId: await h.current(A.guide), title: 'X', summary: '',
      blocks: [paragraph('x')], change: 'updated', note: '', sources: [],
    });
    expect(again).toMatchObject({ ok: true });
    expect((await h.json('ana', '/v1/knowledge/articles/how-requests-work')).status).toBe(404);
  });
});

describe('reading paths and the record of changes', () => {
  it('lists only readable items, and drops a path left with fewer than two', async () => {
    await h.db.admin(`INSERT INTO idk.reading_paths (id, title, position) VALUES ('for-leaders', 'For leaders', 1), ('mixed', 'Mixed', 2)`);
    await h.db.admin(`INSERT INTO idk.reading_path_items (path_id, ordinal, article_id) VALUES
      ('for-leaders', 1, $1), ('for-leaders', 2, $2), ('mixed', 1, $1), ('mixed', 2, $3)`, [A.email, A.leaders, A.staff]);
    const ana = await h.json<{ paths: unknown[] }>('ana', '/v1/knowledge/paths');
    expect(ana.body.paths).toEqual([]);
    expect((await h.json('ana', '/v1/knowledge/paths/for-leaders')).status).toBe(404);
    const olu = await h.json<{ paths: { id: string; articles: { slug: string }[] }[] }>('olu', '/v1/knowledge/paths');
    expect(olu.body.paths.map((p) => [p.id, p.articles.map((a) => a.slug)])).toEqual([['for-leaders', ['weekend-email', 'leader-notes']]]);
    const ben = await h.json<{ paths: { id: string }[] }>('ben', '/v1/knowledge/paths');
    expect(ben.body.paths.map((p) => p.id)).toEqual(['for-leaders', 'mixed']);
  });

  it('records changes only to articles the reader may read, and names writers and B3, never readers', async () => {
    await h.db.admin(`INSERT INTO idk.helpfulness (owner_id, article_id, version, value, note, answered_at)
      VALUES ('person:synthetic-ana', $1, 3, 'not', 'a synthetic reader note', now())`, [A.email]);
    const { body } = await h.json<{ entries: { article: { slug: string }; by: string }[] }>('ana', '/v1/knowledge/changes');
    expect(new Set(body.entries.map((e) => e.article.slug))).toEqual(new Set(['weekend-email']));
    expect(JSON.stringify(body)).not.toMatch(/synthetic-ana|reader note/);
    const page = await h.json<{ entries: unknown[]; next: string | null }>('ben', `/v1/knowledge/changes?before=${encodeURIComponent('2026-12-01T09:00:03.500Z')}`);
    expect(page.body.entries.length).toBeGreaterThan(0);
    expect((await h.json('ana', '/v1/knowledge/changes?before=not-a-date')).status).toBe(400);
  });
});

describe('paging what changed', () => {
  it('never ends a page between changes of the same instant, so paging misses none', async () => {
    const instant = '2027-01-01T00:00:00.000Z';
    await h.db.admin(`INSERT INTO idk.publication_audit (id, article_id, revision_id, generation, action, actor_kind, actor_id, occurred_at)
      SELECT gen_random_uuid(), pa.article_id, pa.revision_id,
             (SELECT max(generation) FROM idk.publication_audit WHERE article_id = $1) + g, 'publish', pa.actor_kind, pa.actor_id,
             $2::timestamptz
        FROM (SELECT * FROM idk.publication_audit WHERE article_id = $1 LIMIT 1) pa, generate_series(1, 60) g`, [A.email, instant]);
    type Page = { entries: { at: string }[]; next: string | null };
    const first = await h.json<Page>('ben', '/v1/knowledge/changes');
    expect(first.body.entries.filter((e) => e.at === instant)).toHaveLength(60);
    expect(first.body.next).toBe(instant);
    const second = await h.json<Page>('ben', `/v1/knowledge/changes?before=${encodeURIComponent(instant)}`);
    expect(second.body.entries.some((e) => e.at === instant)).toBe(false);
    expect(second.body.entries.length).toBeGreaterThan(0);
  });
});
