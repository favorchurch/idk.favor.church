import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ANA, ANA_CONVERSATION, ANA_PRIVATE, BEN, MARCO, ORIGIN, asPerson, asWorker, configure, json, reset, sendSummary, sharedWorld,
  type World,
} from './idk-steward-support.js';

describe('the operator’s view of questions sent to B3', () => {
  let w: World;
  beforeAll(async () => { w = await sharedWorld(); });
  beforeEach(async () => { await reset(w); });

  const asMarco = (method: string, path: string, body?: unknown) => w.handler(asPerson(MARCO, method, path, body));
  const answer = (caseId: string, body: unknown = { body: 'Synthetic: the roster is in the shared volunteer folder.' }) =>
    asMarco('POST', `/v1/admin/gaps/${caseId}/answers`, body);
  const sendConversation = async () => {
    const choice = { shared: 'conversation', attachmentIds: [] };
    const { digest } = await json<{ digest: string }>(await w.handler(asPerson(ANA, 'POST',
      `/v1/conversations/${ANA_CONVERSATION}/gaps/preview`, choice)));
    await w.handler(asPerson(ANA, 'POST', `/v1/conversations/${ANA_CONVERSATION}/gaps`, { ...choice, digest }));
    const [row] = await w.db.admin<{ id: string }>('SELECT id FROM idk.gap_cases');
    return row?.id ?? '';
  };

  it('pages through every question: cases sent at the same instant stay together, and one that will not open ends nothing',
    async () => {
      const ids = [];
      for (const text of ['one', 'two', 'three', 'four']) ids.push((await sendSummary(w, `Synthetic summary ${text}.`)).caseId);
      const [a, b, c, d] = ids;
      const instant = new Date(w.now.ms).toISOString();
      // The two newest were sent at the same instant; the newest one's sealed payload is swapped and will not open.
      await w.db.admin('UPDATE idk.gap_cases SET created_at = $1::timestamptz WHERE id = ANY ($2::uuid[])', [instant, [c, d]]);
      await w.db.admin(`UPDATE idk.gap_cases SET payload_enc = (SELECT payload_enc FROM idk.gap_cases WHERE id = $2) WHERE id = $1`,
        [d, a]);
      type Page = { gaps: { id: string }[]; next: string | null };
      const first = await json<Page>(await asMarco('GET', '/v1/admin/gaps?limit=1'));
      expect(first.gaps.map((g) => g.id)).toEqual([c]);
      expect(first.next).toBe(instant);
      const second = await json<Page>(await asMarco('GET', `/v1/admin/gaps?limit=1&before=${encodeURIComponent(first.next ?? '')}`));
      expect(second.gaps.map((g) => g.id)).toEqual([b]);
      const third = await json<Page>(await asMarco('GET', `/v1/admin/gaps?limit=1&before=${encodeURIComponent(second.next ?? '')}`));
      expect(third.gaps.map((g) => g.id)).toEqual([a]);
      expect((await asMarco('GET', '/v1/admin/gaps?before=0000-01-01T00:00:00Z')).status).toBe(400);
    });

  it('locks the case for writing before it counts answers, so two answers at once wait instead of deadlocking', async () => {
    // PGlite has one connection, so two answers cannot race here: check the statements instead.
    const { caseId } = await sendSummary(w);
    const seen: string[] = [];
    const original = w.db.transaction.bind(w.db);
    w.db.transaction = ((scope, work) => original(scope, (tx) => work({
      query: (text: string, values?: readonly unknown[]) => { seen.push(text); return tx.query(text, values); },
    } as typeof tx))) as typeof w.db.transaction;
    try {
      expect((await answer(caseId)).status).toBe(201);
    } finally {
      w.db.transaction = original;
    }
    const row = seen.findIndex((t) => t.includes('FROM idk.gap_cases') && t.includes('FOR NO KEY UPDATE'));
    expect(row).toBeGreaterThanOrEqual(0);
    expect(row).toBeLessThan(seen.findIndex((t) => t.includes('idk.gap-answer:')));
    expect(seen.some((t) => t.includes('FROM idk.gap_cases') && t.includes('FOR SHARE'))).toBe(false);
  });

  it('does not exist for anyone without the operate capability', async () => {
    const { caseId } = await sendSummary(w);
    for (const person of [ANA, BEN]) {
      for (const [method, path, body] of [['GET', '/v1/admin/gaps', undefined], ['GET', `/v1/admin/gaps/${caseId}`, undefined],
        ['POST', `/v1/admin/gaps/${caseId}/answers`, { body: 'x' }]] as const) {
        const response = await w.handler(asPerson(person, method, path, body));
        expect(response.status).toBe(404);
        expect(await json(response)).toEqual({ error: 'not_found' });
      }
    }
    expect((await w.handler(new Request(`${ORIGIN}/v1/admin/gaps`))).status).toBe(401);
    // Bananabot's credential is not a person session.
    expect((await w.handler(asWorker('GET', '/v1/admin/gaps'))).status).toBe(401);
    expect(await w.db.admin('SELECT * FROM idk.gap_answers')).toEqual([]);
  });

  it('shows what the asker confirmed, never who they are, and nothing of conversations they did not send', async () => {
    const { caseId } = await sendSummary(w);
    // Ben has a conversation he never sent to anyone: it is not reachable from here.
    const listed = await json<{ gaps: { id: string; shared: { kind: string; summary: string; files: unknown[] } }[] }>(
      await asMarco('GET', '/v1/admin/gaps'));
    expect(listed.gaps.map((g) => g.id)).toEqual([caseId]);
    expect(listed.gaps[0]?.shared).toEqual({ kind: 'summary', summary: 'Synthetic summary: Ana needs the weekend roster location.',
      messages: [], files: [{ name: 'synthetic-roster.png', size: 1200, kind: 'image' }] });
    const text = JSON.stringify(listed);
    for (const leak of ['Ana Synthetic', ANA, ANA_PRIVATE, 'synthetic-private.pdf', 'badges', ANA_CONVERSATION]) {
      expect(text).not.toContain(leak);
    }
    // A conversation id is not a question id.
    expect((await asMarco('GET', `/v1/admin/gaps/${ANA_CONVERSATION}`)).status).toBe(404);
  });

  it('shows a conversation only when the asker chose to send it, as they confirmed it', async () => {
    const caseId = await sendConversation();
    const read = await json<{ gap: { shared: { kind: string; messages: { text: string }[] } } }>(await asMarco('GET', `/v1/admin/gaps/${caseId}`));
    expect(read.gap.shared.kind).toBe('conversation');
    expect(read.gap.shared.messages.map((m) => m.text)).toContain(ANA_PRIVATE);
  });

  it('shows no content once a question is taken back or closed, and accepts no answer to it', async () => {
    const first = await sendSummary(w, 'Synthetic summary one.');
    const second = await sendSummary(w, 'Synthetic summary two.');
    await w.handler(asPerson(ANA, 'POST', `/v1/me/gaps/${first.receipt.id}/withdraw`));
    await w.handler(asWorker('POST', `/v1/steward/gaps/${second.caseId}/outcome`, { resolution: 'closed' }));
    const listed = await json<{ gaps: { kept: boolean; shared: unknown; status: string }[] }>(await asMarco('GET', '/v1/admin/gaps'));
    expect(listed.gaps).toEqual([
      expect.objectContaining({ status: 'closed', kept: false, shared: null }),
      expect.objectContaining({ status: 'withdrawn', kept: false, shared: null }),
    ]);
    expect(JSON.stringify(listed)).not.toContain('Synthetic summary');
    expect((await answer(first.caseId)).status).toBe(409);
  });

  it('lets an operator add an answer that Bananabot reads and the asker does not', async () => {
    const { caseId } = await sendSummary(w);
    const added = await answer(caseId, { body: 'Synthetic: the roster is in the shared volunteer folder.',
      links: ['https://example.test/synthetic-folder'] });
    expect(added.status).toBe(201);
    expect((await answer(caseId, { body: 'x', links: ['http://example.test/plain'] })).status).toBe(400);
    const read = await json<{ answers: { mine: boolean; body: string }[] }>(await asMarco('GET', `/v1/admin/gaps/${caseId}`));
    expect(read.answers).toEqual([expect.objectContaining({ mine: true, body: 'Synthetic: the roster is in the shared volunteer folder.' })]);

    const bananabot = await json<{ operatorAnswers: { contributorId: string; body: string; links: string[] }[] }>(
      await w.handler(asWorker('GET', `/v1/steward/gaps/${caseId}`)));
    expect(bananabot.operatorAnswers).toEqual([expect.objectContaining({ contributorId: MARCO,
      links: ['https://example.test/synthetic-folder'] })]);
    w.now.ms += 31_000; // Past the list's settling margin.
    const withAnswers = await json<{ cases: { id: string; answers: number }[] }>(
      await w.handler(asWorker('GET', '/v1/steward/gaps?hasAnswers=true')));
    expect(withAnswers.cases).toEqual([expect.objectContaining({ id: caseId, answers: 1 })]);

    // The asker's receipt says nothing of it, and the asker's database role cannot read it at all.
    const mine = await w.handler(asPerson(ANA, 'GET', '/v1/me/gaps'));
    expect(JSON.stringify(await json(mine))).not.toContain('volunteer folder');
    await expect(w.db.transaction({ role: 'app', actorId: ANA, audiences: ['signed-in'] },
      (tx) => tx.query('SELECT body_enc FROM idk.gap_answers'))).rejects.toThrow(/permission denied/);
  });

  it('keeps each actor to its own part of the answers table', async () => {
    const { caseId } = await sendSummary(w);
    // Bananabot cannot write an answer as an operator.
    await expect(w.db.transaction({ role: 'worker', actorId: 'worker:synthetic-bananabot', audiences: [] }, (tx) => tx.query(
      `INSERT INTO idk.gap_answers (id, case_id, contributor_id, body_enc, key_id, created_at)
       VALUES (gen_random_uuid(), $1, $2, '\\x01'::bytea, 'test-2026a', now())`,
      [caseId, MARCO]))).rejects.toThrow(/row-level security/);
    // An operator cannot write in someone else's name.
    await expect(w.db.transaction({ role: 'worker', actorId: MARCO, audiences: [] }, (tx) => tx.query(
      `INSERT INTO idk.gap_answers (id, case_id, contributor_id, body_enc, key_id, created_at)
       VALUES (gen_random_uuid(), $1, $2, '\\x01'::bytea, 'test-2026a', now())`,
      [caseId, BEN]))).rejects.toThrow(/row-level security/);
  });

  it('deletes operator answers when the asker takes the question back', async () => {
    const { caseId, receipt } = await sendSummary(w);
    await answer(caseId);
    await w.handler(asPerson(ANA, 'POST', `/v1/me/gaps/${receipt.id}/withdraw`));
    expect(await w.db.admin('SELECT * FROM idk.gap_answers')).toEqual([]);
  });

  it('audits every read and write as the operator, and caps answers per day', async () => {
    configure(w, { operatorAnswersPerDay: 1 });
    const { caseId } = await sendSummary(w);
    await asMarco('GET', '/v1/admin/gaps');
    await asMarco('GET', `/v1/admin/gaps/${caseId}`);
    await answer(caseId);
    expect((await answer(caseId)).status).toBe(429);
    const audit = await w.db.admin<{ actor_kind: string; actor_id: string; action: string }>(
      `SELECT actor_kind, actor_id, action FROM idk.audit_log WHERE action LIKE 'admin.%' ORDER BY id`);
    expect(audit).toEqual([
      { actor_kind: 'person', actor_id: MARCO, action: 'admin.gap.list' },
      { actor_kind: 'person', actor_id: MARCO, action: 'admin.gap.read' },
      { actor_kind: 'person', actor_id: MARCO, action: 'admin.gap.answer' },
    ]);
  });
});
