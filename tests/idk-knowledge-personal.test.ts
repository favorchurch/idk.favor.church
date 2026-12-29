import { syntheticView } from '../src/testing/idk-view.js';
// A person's own knowledge state, contributions, stamps, escalations and saved grounded answers,
// against in-process Postgres with the real roles and row policies. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { savedAnswerVisibility } from '../src/service/idk/knowledge/saved-answers.js';
import { A, knowledgeHarness, paragraph, people, steward, type Harness } from './idk-knowledge-fixture.js';

let h: Harness;
beforeAll(async () => {
  h = await knowledgeHarness();
}, 60_000);
afterAll(async () => h.db.close());

const counts = async (articleId: string, version: number) =>
  (await h.db.transaction({ role: 'worker', actorId: steward.id, audiences: [] }, (tx) => tx.query<{ useful: number; not_useful: number }>(
    'SELECT useful::int AS useful, not_useful::int AS not_useful FROM idk.helpfulness_counts WHERE article_id = $1 AND version = $2',
    [articleId, version]))).rows[0] ?? { useful: 0, not_useful: 0 };

describe('stars', () => {
  it('stars a readable article, and answers an unreadable one like a missing one', async () => {
    expect((await h.call('ana', `/v1/me/stars/${A.email}`, { method: 'PUT' })).status).toBe(204);
    expect((await h.call('ana', `/v1/me/stars/${A.email}`, { method: 'PUT' })).status).toBe(204);
    expect(await h.json('ana', `/v1/me/stars/${A.staff}`, { method: 'PUT' })).toEqual({ status: 404, body: { error: 'not_found' } });
    expect(await h.json('ana', `/v1/me/stars/${A.spare}`, { method: 'PUT' })).toEqual({ status: 404, body: { error: 'not_found' } });
    const mine = await h.json<{ personal: { stars: string[] } }>('ana', '/v1/me/knowledge');
    expect(mine.body.personal.stars).toEqual(['weekend-email']);
    expect((await h.json<{ personal: { stars: string[] } }>('ben', '/v1/me/knowledge')).body.personal.stars).toEqual([]);
    expect((await h.call('ana', `/v1/me/stars/${A.email}`, { method: 'DELETE' })).status).toBe(204);
    expect((await h.json<{ personal: { stars: string[] } }>('ana', '/v1/me/knowledge')).body.personal.stars).toEqual([]);
  });

  it('takes a star off by the same slug it was put on by', async () => {
    expect((await h.call('ana', '/v1/me/stars/weekend-email', { method: 'PUT' })).status).toBe(204);
    expect((await h.json<{ personal: { stars: string[] } }>('ana', '/v1/me/knowledge')).body.personal.stars).toEqual(['weekend-email']);
    expect((await h.call('ana', '/v1/me/stars/weekend-email', { method: 'DELETE' })).status).toBe(204);
    expect((await h.json<{ personal: { stars: string[] } }>('ana', '/v1/me/knowledge')).body.personal.stars).toEqual([]);
  });

  it('drops an article from the corner without a trace once the person may no longer read it', async () => {
    expect((await h.call('olu', `/v1/me/stars/${A.leaders}`, { method: 'PUT' })).status).toBe(204);
    expect((await h.call('olu', '/v1/me/reading', { method: 'POST', body: { articleId: A.leaders, version: 1, section: null, progress: 0.5 } })).status).toBe(200);
    const before = await h.json<Record<string, unknown>>('olu', '/v1/me/knowledge');
    expect(JSON.stringify(before.body)).toMatch(/leader-notes/);
    h.auth.overrides.set('olu', { ...people.olu, audiences: ['signed-in'], knowledge: syntheticView(['signed-in']) });
    const after = await h.json<Record<string, unknown>>('olu', '/v1/me/knowledge');
    h.auth.overrides.delete('olu');
    expect(JSON.stringify(after.body)).not.toMatch(/leader-notes|Leader notes|a004/);
  });
});

describe('was this useful?', () => {
  it('keeps one answer per person per version, which can be changed or taken back, and B3 sees counts only', async () => {
    const put = (who: 'ana' | 'ben', body: unknown) => h.json(who, `/v1/me/helpfulness/${A.email}`, { method: 'PUT', body });
    expect((await put('ana', { version: 1, value: 'useful' })).status).toBe(204);
    expect((await put('ben', { version: 1, value: 'not', note: 'It does not say who signs off.' })).status).toBe(204);
    expect(await counts(A.email, 1)).toEqual({ useful: 1, not_useful: 1 });
    expect((await put('ana', { version: 1, value: 'not' })).status).toBe(204);
    expect(await counts(A.email, 1)).toEqual({ useful: 0, not_useful: 2 });
    expect((await put('ana', { version: 1, value: null })).status).toBe(204);
    expect(await counts(A.email, 1)).toEqual({ useful: 0, not_useful: 1 });
    expect((await put('ana', { version: 1, value: 'useful', note: 'A note on useful' })).status).toBe(400);
    expect((await put('ana', { version: 1, value: 'maybe' })).status).toBe(400);
    expect((await put('ana', { version: 7, value: 'useful' })).status).toBe(409);
  });

  it('opens the question again when the article changes: counts start again for the new version', async () => {
    await h.publish(A.email, [
      { t: 'answer', text: 'Send the brief by **Tuesday noon**.[^1]' },
      { t: 'h2', text: 'When it is due' },
      paragraph('The weekend email goes out on Thursday. Bring the copy early, please.'),
      { t: 'checklist', id: 'email-brief', items: ['Write the copy.', 'Pick a picture.', 'Ask for a test send.'] },
    ], { title: 'The weekend email', summary: 'How the weekend email request works.' });
    expect(await counts(A.email, 2)).toEqual({ useful: 0, not_useful: 0 });
    expect((await h.json('ben', `/v1/me/helpfulness/${A.email}`, { method: 'PUT', body: { version: 1, value: 'useful' } })).status).toBe(409);
    expect((await h.json('ben', `/v1/me/helpfulness/${A.email}`, { method: 'PUT', body: { version: 2, value: 'useful' } })).status).toBe(204);
    const article = await h.json<{ mine: { useful: string | null } }>('ben', '/v1/knowledge/articles/weekend-email');
    expect(article.body.mine.useful).toBe('useful');
    expect(await counts(A.email, 1)).toEqual({ useful: 0, not_useful: 1 });
  });
});

describe('ticks, reading history and preferences', () => {
  it('keeps checklist ticks per person, only for items the checklist has', async () => {
    const ok = await h.json<{ items: number[] }>('ana', `/v1/me/ticks/${A.email}/email-brief`, { method: 'PUT', body: { items: [2, 0, 0] } });
    expect(ok).toEqual({ status: 200, body: { items: [0, 2] } });
    // A tick kept from a longer version of the list is let go, and the rest are kept: refusing the
    // whole list would make every later tick on it spring back.
    expect(await h.json('ana', `/v1/me/ticks/${A.email}/email-brief`, { method: 'PUT', body: { items: [0, 2, 3] } }))
      .toEqual({ status: 200, body: { items: [0, 2] } });
    expect((await h.json('ana', `/v1/me/ticks/${A.email}/no-such-list`, { method: 'PUT', body: { items: [0] } })).status).toBe(404);
    expect((await h.json('ana', `/v1/me/ticks/${A.staff}/email-brief`, { method: 'PUT', body: { items: [0] } })).status).toBe(404);
    // Keyed by article, then checklist: two articles may share a checklist id.
    expect((await h.json<{ personal: { ticks: Record<string, Record<string, number[]>> } }>('ana', '/v1/me/knowledge')).body.personal.ticks)
      .toEqual({ 'weekend-email': { 'email-brief': [0, 2] } });
    expect((await h.json<{ personal: { ticks: Record<string, Record<string, number[]>> } }>('ben', '/v1/me/knowledge')).body.personal.ticks).toEqual({});
  });

  it('writes ticks and preferences one at a time per person, so two quick changes cannot clash', async () => {
    // PGlite has one connection, so a real race cannot happen here: check that the lock comes first.
    const seen: string[] = [];
    const original = h.db.transaction.bind(h.db);
    h.db.transaction = ((scope, work) => original(scope, (tx) => work({
      query: (text: string, values?: readonly unknown[]) => {
        seen.push(text);
        return tx.query(text, values);
      },
    } as typeof tx))) as typeof h.db.transaction;
    try {
      expect((await h.json('ana', `/v1/me/ticks/${A.email}/email-brief`, { method: 'PUT', body: { items: [1] } })).status).toBe(200);
      const tickLock = seen.findIndex((t) => t.includes('pg_advisory_xact_lock') && t.includes('idk.ticks:'));
      const tickDelete = seen.findIndex((t) => t.includes('DELETE FROM idk.checklist_ticks'));
      expect(tickLock).toBeGreaterThanOrEqual(0);
      expect(tickLock).toBeLessThan(tickDelete);
      seen.length = 0;
      expect((await h.json('ana', '/v1/me/preferences', { method: 'PATCH', body: { suggestions: true } })).status).toBe(200);
      const prefLock = seen.findIndex((t) => t.includes('pg_advisory_xact_lock') && t.includes('idk.preferences:'));
      const prefWrite = seen.findIndex((t) => t.includes('INSERT INTO idk.preferences'));
      expect(prefLock).toBeGreaterThanOrEqual(0);
      expect(prefLock).toBeLessThan(prefWrite);
      expect(seen.slice(0, prefLock).some((t) => /FROM idk\.preferences/.test(t))).toBe(false);
    } finally {
      h.db.transaction = original;
    }
  });

  it('remembers where the person stopped, records nothing while history is paused, and clears', async () => {
    const read = (progress: number) => h.json<{ recorded: boolean }>('ana', '/v1/me/reading',
      { method: 'POST', body: { articleId: A.email, version: 2, section: 'when-it-is-due', progress } });
    expect((await read(0.4)).body).toEqual({ recorded: true });
    expect((await h.json<{ personal: { reading: Record<string, { progress: number; section: string }> } }>('ana', '/v1/me/knowledge'))
      .body.personal.reading['weekend-email']).toMatchObject({ progress: 0.4, section: 'when-it-is-due', version: 2 });
    expect((await h.json('ana', '/v1/me/preferences', { method: 'PATCH', body: { historyPaused: true } })).status).toBe(200);
    expect((await read(0.9)).body).toEqual({ recorded: false });
    expect((await h.json<{ personal: { reading: Record<string, { progress: number }> } }>('ana', '/v1/me/knowledge'))
      .body.personal.reading['weekend-email']?.progress).toBe(0.4);
    expect((await h.call('ana', '/v1/me/reading', { method: 'DELETE' })).status).toBe(204);
    expect((await h.json<{ personal: { reading: object } }>('ana', '/v1/me/knowledge')).body.personal.reading).toEqual({});
    await h.json('ana', '/v1/me/preferences', { method: 'PATCH', body: { historyPaused: false } });
    expect((await h.json('ana', '/v1/me/reading', { method: 'POST', body: { articleId: A.staff, version: 1, section: null, progress: 0 } })).status).toBe(404);
    expect((await h.json('ana', '/v1/me/reading', { method: 'POST', body: { articleId: A.email, version: 1, section: null, progress: 2 } })).status).toBe(400);
  });

  it('starts with Rock usage off and no campus, and changes only what the person sends', async () => {
    const fresh = await h.json('ben', '/v1/me/preferences');
    expect(fresh.body).toMatchObject({ rockUsage: false, campus: null, historyPaused: false, suggestions: true, quickLinks: null });
    const set = await h.json('ben', '/v1/me/preferences', { method: 'PATCH', body: { campus: 'synthetic-north', rockUsage: true } });
    expect(set.body).toMatchObject({ rockUsage: true, campus: 'synthetic-north', suggestions: true });
    expect((await h.json('ben', '/v1/me/preferences', { method: 'PATCH', body: { isAdmin: true } })).status).toBe(400);
    expect((await h.json('ben', '/v1/me/preferences', { method: 'PATCH', body: { campus: '<b>x</b>' } })).status).toBe(400);
    // A suggestion set aside is added to the stored list, so two tabs each keep theirs, and the
    // list keeps the newest 500 rather than refusing the 501st.
    await h.json('ben', '/v1/me/preferences', { method: 'PATCH', body: { dismissed: Array.from({ length: 500 }, (_, i) => `old-${i}`) } });
    await h.json('ben', '/v1/me/preferences', { method: 'PATCH', body: { dismiss: 'from-tab-a' } });
    const both = await h.json<{ dismissed: string[] }>('ben', '/v1/me/preferences', { method: 'PATCH', body: { dismiss: 'from-tab-b' } });
    expect(both.status).toBe(200);
    expect(both.body.dismissed.slice(-2)).toEqual(['from-tab-a', 'from-tab-b']);
    expect(both.body.dismissed).toHaveLength(500);
    expect(both.body.dismissed).not.toContain('old-0');
    // The page offers campuses by the names articles carry, and those are what it sends.
    const named = await h.json('ben', '/v1/me/preferences', { method: 'PATCH', body: { campus: 'Manila' } });
    expect(named.status).toBe(200);
    expect(named.body).toMatchObject({ campus: 'Manila' });
    expect((await h.json('ana', '/v1/me/preferences')).body).toMatchObject({ rockUsage: false, campus: null });
  });

  it('refuses a body that is not JSON, or too large', async () => {
    const notJson = await h.service(new Request('https://idk.example.test/v1/me/preferences', {
      method: 'PATCH', headers: { 'x-test-person': 'ana', origin: 'https://idk.example.test', 'content-type': 'text/plain' }, body: 'campus=x',
    }));
    expect(notJson.status).toBe(415);
    const big = await h.json('ana', '/v1/me/preferences', { method: 'PATCH', body: { dismissed: Array(2000).fill('x'.repeat(20)) } });
    expect(big.status).toBe(413);
  });
});

describe('contributions', () => {
  const correction = async (overrides: Record<string, unknown> = {}) => h.json<Record<string, unknown>>('ana', '/v1/knowledge/contributions', {
    method: 'POST',
    body: {
      articleId: A.email, baseRevisionId: await h.current(A.email), title: 'The weekend email', summary: 'How the weekend email request works.',
      blocks: [{ t: 'answer', text: 'Send the brief by **Monday noon**.[^1]' }, paragraph('Corrected by a synthetic writer.')],
      note: 'The cut-off moved.', ...overrides,
    },
  });

  it('goes back to the writer with what to fix when it fails the same check as any publication', async () => {
    const bad = await correction({ blocks: [{ t: 'p', text: '<script>x</script>' }, { t: 'figure', asset: 'https://example.test/a.png', alt: 'a' }] });
    expect(bad.status).toBe(422);
    expect(bad.body.error).toBe('invalid');
    expect((bad.body.detail as string[]).join(' ')).toMatch(/Block 1 \(p\) contains markup.*Block 2 \(figure\) names a picture by address/);
    const stale = await correction({ baseRevisionId: '00000000-0000-4000-8000-0000000000ee' });
    expect(stale.status).toBe(409);
    expect((await h.json('nobody', '/v1/knowledge/contributions', { method: 'POST', body: {} })).status).toBe(400);
  });

  it('waits for B3, which publishes it written by the person and published by B3 and credited to the human writer', async () => {
    const sent = await correction();
    expect(sent.status).toBe(201);
    expect(sent.body).toMatchObject({ status: 'checking', from: 2 });
    // Unpublished words are the writer's own: another reader of the article cannot read them.
    const others = await h.db.transaction({ role: 'app', actorId: people.ben.principal.id, audiences: ['signed-in', 'leaders', 'staff'], knowledge: syntheticView(['signed-in', 'leaders', 'staff']) },
      (tx) => tx.query(`SELECT id FROM idk.revisions WHERE change = 'contribution'`));
    expect(others.rows.length).toBe(0);
    const own = await h.db.transaction({ role: 'app', actorId: people.ana.principal.id, audiences: ['signed-in'], knowledge: syntheticView(['signed-in']) },
      (tx) => tx.query(`SELECT id FROM idk.revisions WHERE change = 'contribution'`));
    expect(own.rows.length).toBe(1);
    expect((await h.json<{ hits: unknown[] }>('ben', '/v1/knowledge/search?q=synthetic+writer')).body.hits).toEqual([]);
    const outcome = await h.publisher.publishContribution(steward, String(sent.body.id));
    expect(outcome).toMatchObject({ ok: true, version: 3 });
    const article = await h.json<Record<string, unknown>>('ben', '/v1/knowledge/articles/weekend-email');
    expect(article.body).toMatchObject({ version: 3, writtenBy: 'person:synthetic-ana', publishedBy: 'b3', authorship: 'human', aiAuthored: false });
    const mine = await h.json<{ contributions: { status: string; outcome: string }[] }>('ana', '/v1/me/knowledge');
    expect(mine.body.contributions[0]).toMatchObject({ status: 'published', outcome: 'Published as version 3.' });
    expect((await h.json<{ contributions: unknown[] }>('ben', '/v1/me/knowledge')).body.contributions).toEqual([]);
  });

  it('is returned, not published, when the article moved on while B3 was checking it', async () => {
    const sent = await correction({ blocks: [paragraph('A second synthetic correction.')] });
    await h.publish(A.email, [paragraph('B3 updated it meanwhile.')], { title: 'The weekend email' });
    const outcome = await h.publisher.publishContribution(steward, String(sent.body.id));
    expect(outcome).toMatchObject({ ok: false, reason: 'stale' });
    const mine = await h.json<{ contributions: { id: string; status: string; outcome: string; blocks?: unknown[]; note?: string }[] }>('ana', '/v1/me/knowledge');
    // The writer gets back what they sent, so "fix it and send again" starts from their words, not the published text.
    expect(mine.body.contributions.find((c) => c.id === sent.body.id)).toMatchObject({
      status: 'returned', blocks: [paragraph('A second synthetic correction.')], summary: expect.any(String), note: expect.any(String),
    });
    // Corrections that are not returned stay as before: no text in the list.
    expect(mine.body.contributions.filter((c) => c.status !== 'returned').every((c) => c.blocks === undefined)).toBe(true);
    expect((await h.json<{ version: number }>('ana', '/v1/knowledge/articles/weekend-email')).body.version).toBe(4);
  });

  it('takes a correction to a long article, as large as a direct edit may be', async () => {
    // Within the 200-block limit, and over the 64 KiB this route used to read.
    const long = Array.from({ length: 180 }, (_, i) => paragraph(`Synthetic paragraph ${i}: ${'words that make the article long. '.repeat(13)}`));
    const sent = await h.json('ben', '/v1/knowledge/contributions', {
      method: 'POST',
      body: {
        articleId: A.email, baseRevisionId: await h.current(A.email), title: 'The weekend email', summary: 'How the weekend email request works.',
        blocks: [{ t: 'answer', text: 'Send the brief by **Monday noon**.[^1]' }, ...long], note: 'A long correction.',
      },
    });
    expect(sent.status).toBe(201);
  });

  it('takes the same correction sent twice as one, by the id the page made for it', async () => {
    const clientId = '00000000-0000-4000-8000-00000000c0de';
    const send = async () => h.json<{ id: string }>('ben', '/v1/knowledge/contributions', {
      method: 'POST',
      body: {
        articleId: A.email, baseRevisionId: await h.current(A.email), title: 'The weekend email', summary: 'How the weekend email request works.',
        blocks: [{ t: 'answer', text: 'Send the brief by **Monday noon**.[^1]' }, paragraph('Sent twice by a synthetic writer.')], note: 'Twice.', clientId,
      },
    });
    const [first, second] = await Promise.all([send(), send()]);
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(second.body.id).toBe(first.body.id);
    const mine = await h.json<{ contributions: { id: string }[] }>('ben', '/v1/me/knowledge');
    expect(mine.body.contributions.filter((c) => c.id === first.body.id)).toHaveLength(1);
    // Another writer using the same page id gets a correction of their own, not ben's.
    const taken = await h.json('ana', '/v1/knowledge/contributions', {
      method: 'POST',
      body: { articleId: A.email, baseRevisionId: await h.current(A.email), title: 'x', summary: 'y', blocks: [paragraph('z')], clientId },
    });
    expect(taken.body).not.toMatchObject({ id: first.body.id });
  });

  it('gives back the correction already taken when it is sent again after the article changed', async () => {
    const clientId = '00000000-0000-4000-8000-0000000c0de2';
    const opened = await h.current(A.email);
    const send = async () => h.json<{ id: string }>('ben', '/v1/knowledge/contributions', {
      method: 'POST',
      body: {
        articleId: A.email, baseRevisionId: opened, title: 'The weekend email', summary: 'How the weekend email request works.',
        blocks: [{ t: 'answer', text: 'Send the brief by **Monday noon**.[^1]' }, paragraph('Sent again after a lost answer.')], note: 'Again.', clientId,
      },
    });
    const first = await send();
    expect(first.status).toBe(201);
    await h.publish(A.email, [paragraph('B3 updated it before the retry.')], { title: 'The weekend email' });
    const again = await send();
    expect(again.status).toBe(201);
    expect(again.body.id).toBe(first.body.id);
  });
});

describe('endorsements', () => {
  it('refuses a person’s endorsement even when they own the section', async () => {
    const current = await h.current(A.email);
    const route = `/v1/knowledge/articles/${A.email}/endorse`;
    expect((await h.json('olu', route, { method: 'POST', body: { revisionId: current } })).status).toBe(403);
    expect((await h.json('olu', route, { method: 'DELETE' })).status).toBe(403);
  });
});

describe('escalations', () => {
  const ESC = '00000000-0000-4000-8000-0000000000e5';
  const PROPOSAL = '00000000-0000-4000-8000-0000000000e6';

  beforeAll(async () => {
    await h.db.admin(`INSERT INTO idk.revisions (article_id, id, title, schema_version, blocks, author_kind, author_id, created_at,
        version, summary, change, note, base_revision_id, authorship, campuses, audiences)
      VALUES ($1, $2, 'Leader notes', 1, $3::jsonb, 'worker', $4, now(), 1, 'For leaders.', 'contribution', 'Sources disagree.', $5, 'partially-ai', '{MNL,BNE,SEL}', '{leaders,staff}')`,
    [A.leaders, PROPOSAL, JSON.stringify([paragraph('A proposal B3 would not publish alone.')]), steward.id, await h.current(A.leaders)]);
    await h.db.admin(`INSERT INTO idk.escalations (id, article_id, node_id, reason, summary, why, raised_at, proposal_revision_id, campuses, audiences)
      VALUES ($1, $2, 'requests', 'conflict', 'Change the planning note.', 'Two synthetic sources disagree.', now(), $3, '{MNL,BNE,SEL}', '{leaders,staff}')`,
    [ESC, A.leaders, PROPOSAL]);
    await h.db.admin(`UPDATE idk.articles SET watch_state = 'escalated', watch_reason = 'A person is deciding.' WHERE id = $1`, [A.leaders]);
  });

  it('shows only to the owner of the section; for anyone else the address does not exist', async () => {
    const list = await h.json<{ escalations: { id: string; proposal: { writtenBy: string } }[] }>('olu', '/v1/knowledge/escalations');
    expect(list.body.escalations.map((e) => e.id)).toEqual([ESC]);
    expect(list.body.escalations[0]?.proposal.writtenBy).toBe('b3');
    expect(await h.json('ana', '/v1/knowledge/escalations')).toEqual({ status: 404, body: { error: 'not_found' } });
    h.auth.overrides.set('ben', { ...people.ben, capabilities: new Set([...people.ben.capabilities, 'decide-escalation']) });
    expect((await h.json<{ escalations: unknown[] }>('ben', '/v1/knowledge/escalations')).body.escalations).toEqual([]);
    expect((await h.json('ben', `/v1/knowledge/escalations/${ESC}/decide`, { method: 'POST', body: { choice: 'keep', sawRevisionId: await h.current(A.leaders) } })).status).toBe(404);
    h.auth.overrides.delete('ben');
    // The proposal's words are not readable by another reader of the article.
    const others = await h.db.transaction({ role: 'app', actorId: people.ben.principal.id, audiences: ['signed-in', 'leaders', 'staff'], knowledge: syntheticView(['signed-in', 'leaders', 'staff']) },
      (tx) => tx.query('SELECT id FROM idk.revisions WHERE id = $1', [PROPOSAL]));
    expect(others.rows.length).toBe(0);
    const owner = await h.db.transaction({ role: 'app', actorId: people.olu.principal.id, audiences: ['signed-in', 'leaders'], knowledge: syntheticView(['signed-in', 'leaders']) },
      (tx) => tx.query('SELECT id FROM idk.revisions WHERE id = $1', [PROPOSAL]));
    expect(owner.rows.length).toBe(1);
  });

  it('decides nothing when the owner looked at a version that is no longer current', async () => {
    const seen = await h.current(A.leaders);
    await h.publish(A.leaders, [paragraph('B3 updated the leader notes meanwhile.')], { title: 'Leader notes' });
    const stale = await h.json('olu', `/v1/knowledge/escalations/${ESC}/decide`, { method: 'POST', body: { choice: 'publish', sawRevisionId: seen } });
    expect(stale.status).toBe(409);
    const row = await h.db.admin<{ status: string }>('SELECT status FROM idk.escalations WHERE id = $1', [ESC]);
    expect(row[0]?.status).toBe('open');
    expect((await h.json<{ version: number }>('olu', '/v1/knowledge/articles/leader-notes')).body.version).toBe(2);
  });

  it('refuses to publish a proposal written against an older version, which would undo what came after', async () => {
    const seen = await h.current(A.leaders);
    const stale = await h.json('olu', `/v1/knowledge/escalations/${ESC}/decide`, { method: 'POST', body: { choice: 'publish', sawRevisionId: seen } });
    expect(stale.status).toBe(409);
    expect((await h.json<{ version: number }>('olu', '/v1/knowledge/articles/leader-notes')).body.version).toBe(2);
  });

  it('runs the same validation for an owner publishing a proposal, and publishes it as a new version', async () => {
    const seen = await h.current(A.leaders);
    // The proposal, written again on the current version.
    await h.db.admin(`UPDATE idk.revisions SET base_revision_id = $2 WHERE id = $1`, [PROPOSAL, seen]);
    await h.db.admin(`UPDATE idk.revisions SET blocks = '[{"t":"p","text":"<i>bad</i>"}]'::jsonb WHERE id = $1`, [PROPOSAL]);
    const refused = await h.json('olu', `/v1/knowledge/escalations/${ESC}/decide`, { method: 'POST', body: { choice: 'publish', sawRevisionId: seen } });
    expect(refused.status).toBe(422);
    await h.db.admin(`UPDATE idk.revisions SET blocks = $2::jsonb WHERE id = $1`, [PROPOSAL, JSON.stringify([paragraph('The decided synthetic text.')])]);
    const decided = await h.json('olu', `/v1/knowledge/escalations/${ESC}/decide`, { method: 'POST', body: { choice: 'publish', sawRevisionId: seen, note: 'Checked both.' } });
    expect(decided).toEqual({ status: 200, body: { decision: 'publish', version: 3 } });
    const article = await h.json<Record<string, unknown>>('olu', '/v1/knowledge/articles/leader-notes');
    expect(article.body).toMatchObject({ version: 3, writtenBy: 'person:synthetic-olu', publishedBy: 'person:synthetic-olu', aiAuthored: true, watch: null });
    const contributors = await h.db.admin<{ contributor_kind: string; contributor_id: string }>(
      `SELECT c.contributor_kind, c.contributor_id FROM idk.revision_contributors c
       JOIN idk.articles a ON a.id = c.article_id AND a.published_revision_id = c.revision_id
       WHERE a.id = $1 ORDER BY c.contributor_kind`, [A.leaders]);
    expect(contributors).toEqual([
      { contributor_kind: 'person', contributor_id: people.olu.principal.id },
      { contributor_kind: 'worker', contributor_id: steward.id },
    ]);
    expect((await h.json('olu', `/v1/knowledge/escalations/${ESC}/decide`, { method: 'POST', body: { choice: 'keep', sawRevisionId: await h.current(A.leaders) } })).status).toBe(409);
  });
});

describe('saved grounded answers', () => {
  const CONV = '00000000-0000-4000-8000-0000000000c1';
  const M_ok = '00000000-0000-4000-8000-0000000000d1';
  const M_replaced = '00000000-0000-4000-8000-0000000000d2';
  const M_none = '00000000-0000-4000-8000-0000000000d3';
  const M_independent = '00000000-0000-4000-8000-0000000000d4';

  it('shows a saved answer only while every revision it rests on is still published and readable', async () => {
    const guideIsGone = await h.current(A.staff);
    // Visibility reads ids and provenance only; the sealed columns hold an opaque stand-in.
    await h.db.admin(`INSERT INTO idk.conversations (owner_id, id, title_enc, key_id, updated_at)
      VALUES ('person:synthetic-ben', $1, '\\x01'::bytea, 'test-2026a', now())`, [CONV]);
    for (const [id, provenance] of [[M_ok, 'knowledge'], [M_replaced, 'knowledge'], [M_none, 'knowledge'], [M_independent, 'independent']]) {
      await h.db.admin(`INSERT INTO idk.messages (owner_id, conversation_id, id, role, body_enc, detail_enc, key_id, sent_at, assistant_provenance)
        VALUES ('person:synthetic-ben', $1, $2, 'assistant', '\\x01'::bytea, '\\x01'::bytea, 'test-2026a', now(), $3)`, [CONV, id, provenance]);
    }
    const emailNow = await h.current(A.email);
    const firstEmail = (await h.db.admin<{ id: string }>(`SELECT id FROM idk.revisions WHERE article_id = $1 AND version = 1 AND change <> 'contribution'`, [A.email]))[0]?.id;
    await h.db.admin(`INSERT INTO idk.saved_reply_dependencies (owner_id, conversation_id, message_id, article_id, revision_id) VALUES
      ('person:synthetic-ben', $1, $2, $3, $4), ('person:synthetic-ben', $1, $2, $5, $6),
      ('person:synthetic-ben', $1, $7, $3, $8)`, [CONV, M_ok, A.email, emailNow, A.staff, guideIsGone, M_replaced, firstEmail]);
    const all = [M_ok, M_replaced, M_none, M_independent];
    const now = await savedAnswerVisibility(h.db, people.ben, all);
    expect([...now.displayable]).toEqual([M_ok]);
    expect([...now.withheld].sort()).toEqual([M_replaced, M_none].sort());
    // Permission revoked: the staff revision is no longer readable for this person.
    const revoked = await savedAnswerVisibility(h.db, { ...people.ben, audiences: ['signed-in'], knowledge: syntheticView(['signed-in']) }, all);
    expect([...revoked.displayable]).toEqual([]);
    // Source replaced: a new version of the article withholds the answer grounded in the old one.
    await h.publish(A.email, [paragraph('A newer synthetic version.')], { title: 'The weekend email' });
    const replaced = await savedAnswerVisibility(h.db, people.ben, all);
    expect([...replaced.displayable]).toEqual([]);
    // Another person never learns anything about these messages.
    const other = await savedAnswerVisibility(h.db, people.olu, all);
    expect([other.displayable.size, other.withheld.size]).toEqual([0, 0]);
  });
});

describe('a source check', () => {
  it('is shown only for the version it checked', async () => {
    const checked = await h.current(A.email);
    await h.db.admin(`INSERT INTO idk.article_checks (article_id, revision_id, checked_at, result) VALUES ($1, $2, now(), 'changed')`, [A.email, checked]);
    const before = await h.json<{ check: { result: string } | null }>('ana', '/v1/knowledge/articles/weekend-email');
    expect(before.body.check).toMatchObject({ result: 'changed' });
    // B3 publishes the fix: nothing has checked the new version yet.
    await h.publish(A.email, [paragraph('Synthetic fix after the source changed.')], { title: 'The weekend email' });
    const after = await h.json<{ check: unknown }>('ana', '/v1/knowledge/articles/weekend-email');
    expect(after.body.check).toBeNull();
  });
});
