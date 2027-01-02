import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WORKER_SCOPES } from '../src/domain/idk/authorization.js';
import type { ObjectStore, UploadScanner } from '../src/ports/idk/object-store.js';
import { AmbiguousDeliveryError, type ChatRecipient, type StewardChatChannel } from '../src/ports/idk/steward-runtime.js';
import { STEWARD_SCOPES } from '../src/service/idk/steward/routes.js';
import {
  ANA, BOT, CRON_SECRET, DRAFT_ARTICLE, OPEN_ARTICLE, OPEN_REVISION, ORIGIN, STAFF_ARTICLE,
  asPerson, asWorker, json, sendSummary, sharedWorld, reset, configure, type World,
} from './idk-steward-support.js';
import { openedPayload } from './idk-sealing-support.js';

describe('the control plane', () => {
  let w: World;
  beforeAll(async () => { w = await sharedWorld(); });
  beforeEach(async () => { await reset(w); });

  const cron = (kind: string) => w.handler(new Request(`${ORIGIN}/internal/jobs/run?kind=${kind}`,
    { method: 'POST', headers: { authorization: `Bearer ${CRON_SECRET}` } }));
  const engage = () => w.db.admin(`INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at)
    VALUES ('steward', true, 'synthetic drill', 'person:synthetic-operator', now())`);
  it('ages a variant after six months, then confirms a review and endorses as the worker', async () => {
    const age = () => w.handler(asWorker('POST', '/v1/steward/age-articles', {}));
    const review = '/v1/steward/articles/' + OPEN_ARTICLE + '/review';
    const endorse = '/v1/steward/articles/' + OPEN_ARTICLE + '/endorse';
    await w.db.admin(`UPDATE idk.revisions SET created_at = $2::timestamptz WHERE id = $1`,
      [OPEN_REVISION, new Date(w.now.ms - 220 * 86_400_000).toISOString()]);
    expect(await json(await age())).toEqual({ outdated: 1 });
    expect(await json(await age())).toEqual({ outdated: 0 });
    expect((await w.handler(asPerson(ANA, 'POST', endorse, { revisionId: OPEN_REVISION }))).status).toBe(401);
    expect((await w.handler(asWorker('POST', endorse, { revisionId: STAFF_ARTICLE }))).status).toBe(409);
    expect(await json(await w.handler(asWorker('POST', endorse, { revisionId: OPEN_REVISION })))).toMatchObject({ changed: true });
    expect(await json(await w.handler(asWorker('POST', endorse, { revisionId: OPEN_REVISION })))).toMatchObject({ changed: false });
    expect(await json(await w.handler(asWorker('POST', endorse, { revisionId: OPEN_REVISION, withdraw: true })))).toMatchObject({ changed: true });
    expect(await json(await w.handler(asWorker('POST', endorse, { revisionId: OPEN_REVISION, withdraw: true })))).toMatchObject({ changed: false });
    expect(await json(await w.handler(asWorker('POST', endorse, { revisionId: OPEN_REVISION })))).toMatchObject({ changed: true });
    expect((await w.db.admin<{ withdrawn_at: unknown }>('SELECT withdrawn_at FROM idk.endorsements WHERE article_id = $1 AND revision_id = $2', [OPEN_ARTICLE, OPEN_REVISION]))[0]?.withdrawn_at).toBeNull();
    expect((await w.handler(asWorker('POST', review, { revisionId: OPEN_REVISION }))).status).toBe(200);
    expect(await json(await age())).toEqual({ outdated: 0 });
  });

  const caseRow = async (id: string) => {
    const row = (await w.db.admin<{ status: string; resolution: string | null; cleared_at: Date | null }>(
      'SELECT status, resolution, cleared_at FROM idk.gap_cases WHERE id = $1', [id]))[0];
    return row === undefined ? undefined : { ...row, payload: await openedPayload(w.db, w.sealer, id) };
  };
  const outcome = (caseId: string, body: unknown) => w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/outcome`, body));
  const myGaps = async () => (await json<{ gaps: Record<string, unknown>[] }>(await w.handler(asPerson(ANA, 'GET', '/v1/me/gaps')))).gaps;

  describe('who may use the control plane', () => {
    it('refuses a person session, and a missing credential, before reading anything', async () => {
      const { caseId } = await sendSummary(w);
      const asAna = await w.handler(asPerson(ANA, 'GET', `/v1/steward/gaps/${caseId}`));
      expect(asAna.status).toBe(401);
      expect(await json(asAna)).toEqual({ error: 'unauthorized' });
      expect((await w.handler(new Request(`${ORIGIN}/v1/steward/health`))).status).toBe(401);
    });

    it('checks the route’s scope', async () => {
      const { caseId } = await sendSummary(w);
      expect((await w.handler(asWorker('GET', `/v1/steward/gaps/${caseId}`, undefined, 'health:read'))).status).toBe(403);
      expect((await w.handler(asWorker('GET', `/v1/steward/gaps/${caseId}`, undefined, 'gaps:read'))).status).toBe(200);
    });

    it('needs only scopes a real worker credential can carry', () => {
      // The identity lane's verifier drops any scope it does not know, so a route needing one would be unreachable.
      for (const scope of Object.values(STEWARD_SCOPES)) expect(WORKER_SCOPES).toContain(scope);
    });

    it('runs writes as the worker role, and audits them as the worker', async () => {
      const { caseId } = await sendSummary(w);
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'researching', triage: 'knowledge' }));
      const audit = await w.db.admin<{ actor_kind: string; actor_id: string; detail: Record<string, unknown> }>(
        `SELECT actor_kind, actor_id, detail FROM idk.audit_log WHERE action = 'gap.progress'`);
      expect(audit).toEqual([{ actor_kind: 'worker', actor_id: BOT,
        detail: { status: 'researching', triage: 'knowledge', expectedBy: null } }]);
    });

    it('no longer offers leasing, notices to the founder, work items or escalations', async () => {
      const { caseId } = await sendSummary(w);
      for (const [method, path] of [['POST', '/v1/steward/notices'], ['POST', `/v1/steward/gaps/${caseId}/work-items`],
        ['POST', '/v1/steward/escalations'], ['POST', `/v1/steward/jobs/${caseId}/complete`]] as const) {
        expect((await w.handler(asWorker(method, path, {}))).status).toBe(404);
      }
    });
  });

  describe('finding questions', () => {
    it('summarises what is waiting without leasing or queueing anything', async () => {
      await sendSummary(w);
      const waiting = await json<{ version: number; questions: { status: string; count: number }[] }>(
        await w.handler(asWorker('GET', '/v1/steward/work')));
      expect(waiting.version).toBe(1);
      expect(waiting.questions).toEqual([expect.objectContaining({ status: 'received', resolution: null, count: 1 })]);
      expect(await w.db.admin('SELECT * FROM idk.jobs')).toEqual([]);
    });

    it('never ends a page between cases changed at the same instant, so paging misses none', async () => {
      const ids = [];
      for (const text of ['one', 'two', 'three']) ids.push((await sendSummary(w, `Synthetic summary ${text}.`)).caseId);
      const instant = new Date(w.now.ms).toISOString();
      await w.db.admin('UPDATE idk.gap_cases SET updated_at = $1::timestamptz', [instant]);
      w.now.ms += 31_000; // Past the list's settling margin.
      const page = await json<{ cases: { id: string }[]; next: string | null }>(
        await w.handler(asWorker('GET', '/v1/steward/gaps?limit=1')));
      expect(page.cases.map((c) => c.id).sort()).toEqual([...ids].sort());
      expect(page.next).toBe(instant);
      const rest = await json<{ cases: unknown[]; next: string | null }>(
        await w.handler(asWorker('GET', `/v1/steward/gaps?limit=1&updatedAfter=${encodeURIComponent(page.next ?? '')}`)));
      expect(rest).toEqual({ cases: [], next: null });
    });

    it('leaves out changes newer than its settling margin, so a change still committing with an earlier time is not skipped', async () => {
      const first = await sendSummary(w, 'Synthetic summary one.');
      w.now.ms += 31_000;
      const second = await sendSummary(w, 'Synthetic summary two.');
      type Page = { cases: { id: string; updatedAt: string }[]; next: string | null };
      const page = await json<Page>(await w.handler(asWorker('GET', '/v1/steward/gaps?limit=2')));
      // The second case changed just now, so it waits for a later poll.
      expect(page.cases.map((c) => c.id)).toEqual([first.caseId]);
      const cursor = page.cases[0]?.updatedAt ?? '';
      // A change whose transaction began before the second case's but committed after this list.
      const late = await sendSummary(w, 'Synthetic summary three.');
      await w.db.admin('UPDATE idk.gap_cases SET updated_at = $1::timestamptz WHERE id = $2',
        [new Date(w.now.ms - 5_000).toISOString(), late.caseId]);
      w.now.ms += 31_000;
      const rest = await json<Page>(await w.handler(asWorker('GET', `/v1/steward/gaps?updatedAfter=${encodeURIComponent(cursor)}`)));
      expect(rest.cases.map((c) => c.id)).toEqual([late.caseId, second.caseId]);
    });

    it('lists cases without their content, filtered and paged by last change', async () => {
      const first = await sendSummary(w, 'Synthetic summary one.');
      const second = await sendSummary(w, 'Synthetic summary two.');
      await w.handler(asWorker('POST', `/v1/steward/gaps/${first.caseId}/status`, { status: 'researching' }));
      w.now.ms += 31_000; // Past the list's settling margin.
      const all = await json<{ cases: { id: string; status: string; updatedAt: string }[]; next: string | null }>(
        await w.handler(asWorker('GET', '/v1/steward/gaps?limit=1')));
      expect(all.cases.map((c) => c.id)).toEqual([second.caseId]);
      expect(JSON.stringify(all)).not.toContain('Synthetic summary');
      const rest = await json<{ cases: { id: string }[] }>(
        await w.handler(asWorker('GET', `/v1/steward/gaps?updatedAfter=${encodeURIComponent(all.next ?? '')}`)));
      expect(rest.cases.map((c) => c.id)).toEqual([first.caseId]);
      const received = await json<{ cases: { id: string }[] }>(await w.handler(asWorker('GET', '/v1/steward/gaps?status=received')));
      expect(received.cases.map((c) => c.id)).toEqual([second.caseId]);
      expect((await w.handler(asWorker('GET', '/v1/steward/gaps?status=nonsense'))).status).toBe(400);
      expect((await w.handler(asWorker('GET', '/v1/steward/gaps?updatedAfter=0000-01-01T00:00:00Z'))).status).toBe(400);
    });

    it('reads the confirmed payload only', async () => {
      const { caseId } = await sendSummary(w);
      const gap = await json<{ payload: { summary: string }; operatorAnswers: unknown[] }>(
        await w.handler(asWorker('GET', `/v1/steward/gaps/${caseId}`)));
      expect(gap.payload.summary).toContain('Synthetic summary');
      expect(gap.operatorAnswers).toEqual([]);
    });
  });

  describe('reporting what came of a question', () => {
    it('reports resolved only with a published article, and keeps the submission', async () => {
      const { caseId } = await sendSummary(w);
      const draft = await outcome(caseId, { resolution: 'resolved', articleId: DRAFT_ARTICLE });
      expect(draft.status).toBe(409);
      expect(await json(draft)).toEqual({ error: 'not_published' });
      expect((await outcome(caseId, { resolution: 'resolved' })).status).toBe(400);
      expect(await json(await outcome(caseId, { resolution: 'resolved', articleId: STAFF_ARTICLE }))).toEqual({ error: 'not_published' });
      const ok = await outcome(caseId, { resolution: 'resolved', articleId: OPEN_ARTICLE });
      expect(await json(ok)).toEqual({ id: caseId, status: 'answered', resolution: 'resolved', kept: true });
      expect(await caseRow(caseId)).toMatchObject({ status: 'answered', resolution: 'resolved', cleared_at: null });
      expect((await myGaps())[0]).toMatchObject({ status: 'answered', resolution: 'resolved', article: 'synthetic-open-guide',
        retention: { kept: true } });
    });

    it('keeps a question with insufficient evidence, and lets B3 pick it up and resolve it later', async () => {
      const { caseId } = await sendSummary(w);
      expect((await outcome(caseId, { resolution: 'insufficient-evidence', triage: 'knowledge' })).status).toBe(200);
      expect(await caseRow(caseId)).toMatchObject({ status: 'closed', resolution: 'insufficient-evidence', cleared_at: null });
      expect((await myGaps())[0]).toMatchObject({ status: 'closed', resolution: 'insufficient-evidence', retention: { kept: true } });
      expect((await w.handler(asWorker('GET', `/v1/steward/gaps/${caseId}`))).status).toBe(200);
      const again = await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'researching' }));
      expect(await json(again)).toMatchObject({ status: 'researching', resolution: null });
      expect((await outcome(caseId, { resolution: 'resolved', articleId: OPEN_ARTICLE })).status).toBe(200);
    });

    it('closing deletes what was shared at once, and nothing more is written about it', async () => {
      const { caseId } = await sendSummary(w);
      expect(await json(await outcome(caseId, { resolution: 'closed', triage: 'neither' }))).toMatchObject({ kept: false });
      expect(await caseRow(caseId)).toMatchObject({ payload: null, status: 'closed', resolution: 'closed' });
      expect((await w.handler(asWorker('GET', `/v1/steward/gaps/${caseId}`))).status).toBe(404);
      expect((await outcome(caseId, { resolution: 'resolved', articleId: OPEN_ARTICLE })).status).toBe(409);
      expect((await myGaps())[0]).toMatchObject({ status: 'closed', retention: { kept: false } });
    });

    it('closes and keeps everything when the deployment keeps submissions, and tells the asker so', async () => {
      configure(w, { keepSubmissions: true });
      const { caseId } = await sendSummary(w);
      expect(await json(await outcome(caseId, { resolution: 'closed', triage: 'neither' }))).toMatchObject({ kept: true, status: 'closed', resolution: 'closed' });
      const kept = await caseRow(caseId);
      expect(kept).toMatchObject({ status: 'closed', resolution: 'closed', cleared_at: null });
      expect(kept?.payload).not.toBeNull();
      // Closed means closed: it does not move again.
      expect((await outcome(caseId, { resolution: 'resolved', articleId: OPEN_ARTICLE })).status).toBe(409);
      const receipt = (await myGaps())[0];
      expect(receipt).toMatchObject({ status: 'closed', retention: { kept: true } });
      expect(String(receipt?.['outcome'])).not.toMatch(/deleted/);
    });

    it('lets B3 say when it expects to come back, and shows the asker', async () => {
      const { caseId } = await sendSummary(w);
      const when = new Date(w.now.ms + 3 * 86_400_000).toISOString();
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'researching', expectedBy: when }));
      expect((await myGaps())[0]).toMatchObject({ status: 'researching', expectedBy: when });
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { expectedBy: null }));
      expect((await myGaps())[0]?.['expectedBy']).toBeUndefined();
    });

    it('never sets working, and queues nothing for the asker unless B3 follows up', async () => {
      const { caseId } = await sendSummary(w);
      expect((await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'working' }))).status).toBe(400);
      await outcome(caseId, { resolution: 'resolved', articleId: OPEN_ARTICLE });
      expect(await w.db.admin('SELECT * FROM idk.jobs')).toEqual([]);
      await expect(w.db.admin(`UPDATE idk.gap_cases SET status = 'working' WHERE id = $1`, [caseId])).rejects.toThrow(/no_work_items/);
    });
  });

  describe('Google Chat messages B3 chooses to send', () => {
    const recorder = () => {
      const sent: { recipient: ChatRecipient; text: string }[] = [];
      const chat: StewardChatChannel = { async send(message) { sent.push(message); return { deliveryRef: `synthetic-${sent.length}` }; } };
      return { sent, chat };
    };
    const message = (body: unknown, scopes = 'all') => w.handler(asWorker('POST', '/v1/steward/chat-messages', body, scopes));

    it('holds messages pending, with the reason, while delivery is off', async () => {
      const { caseId } = await sendSummary(w);
      expect((await message({ key: 'k1', recipient: { kind: 'asker', caseId }, text: 'Synthetic: B3 has an update for you.' })).status).toBe(201);
      const run = await json<{ result: { held: number; delivered: number } }>(await cron('steward.outbox'));
      expect(run.result).toMatchObject({ held: 1, delivered: 0 });
      expect(await w.db.admin('SELECT kind, state, pending_reason FROM idk.steward_outbox')).toEqual([
        { kind: 'steward-chat', state: 'pending', pending_reason: 'delivery-disabled' }]);
    });

    it('when enabled, addresses the asker at delivery and posts to a configured space', async () => {
      const { sent, chat } = recorder();
      configure(w, { deliveryEnabled: true, chat });
      const { caseId } = await sendSummary(w);
      await message({ key: 'k1', recipient: { kind: 'asker', caseId }, text: 'Synthetic: B3 published the roster article.' });
      await message({ key: 'k2', recipient: { kind: 'space', space: 'synthetic-tech' }, text: 'Synthetic: B3 needs a source owner.' });
      expect((await json<{ result: { delivered: number } }>(await cron('steward.outbox'))).result.delivered).toBe(2);
      expect(sent.map((m) => m.recipient)).toEqual([{ kind: 'person', personId: ANA }, { kind: 'space', space: 'synthetic-tech' }]);
      const [stored] = await w.db.admin<{ payload: Record<string, unknown> }>(`SELECT payload FROM idk.steward_outbox WHERE idempotency_key = 'chat:k1'`);
      expect(JSON.stringify(stored?.payload)).not.toContain(ANA);
    });

    it('refuses pasted shared text, an unknown space, and a space without the asking scope', async () => {
      const choice = { shared: 'conversation', attachmentIds: [] };
      const conversation = '00000000-0000-4000-8000-0000000000c1';
      const { digest } = await json<{ digest: string }>(await w.handler(asPerson(ANA, 'POST', `/v1/conversations/${conversation}/gaps/preview`, choice)));
      await w.handler(asPerson(ANA, 'POST', `/v1/conversations/${conversation}/gaps`, { ...choice, digest }));
      const [kase] = await w.db.admin<{ id: string }>('SELECT id FROM idk.gap_cases');
      const pasted = 'See: Synthetic private detail that Ana never chose to share with anyone at all, ever.';
      expect((await message({ key: 'p1', recipient: { kind: 'space', space: 'synthetic-tech', caseId: kase?.id }, text: pasted })).status).toBe(422);
      expect((await message({ key: 'p2', recipient: { kind: 'asker', caseId: kase?.id }, text: pasted })).status).toBe(422);
      expect((await message({ key: 'p3', recipient: { kind: 'space', space: 'elsewhere' }, text: 'Synthetic.' })).status).toBe(400);
      expect((await message({ key: 'p4', recipient: { kind: 'space', space: 'synthetic-tech' }, text: 'Synthetic.' }, 'gaps:write')).status).toBe(403);
      expect((await message({ key: 'p5', recipient: { kind: 'asker', caseId: kase?.id }, text: 'Synthetic.' }, 'escalations:write')).status).toBe(403);
      // A space message carries no one's words, named question or not.
      expect((await message({ key: 'p6', recipient: { kind: 'space', space: 'synthetic-tech' }, text: pasted })).status).toBe(422);
      // Naming a question needs the questions scope, since the message is checked against it.
      expect((await message({ key: 'p7', recipient: { kind: 'space', space: 'synthetic-tech', caseId: kase?.id }, text: 'Synthetic.' }, 'escalations:write')).status).toBe(403);
      expect(await w.db.admin('SELECT * FROM idk.steward_outbox')).toEqual([]);
    });

    it('refuses another question’s words in a message that names one question', async () => {
      const first = await sendSummary(w, 'Synthetic summary: Ana asks where the weekend roster is kept.');
      const otherWords = 'Synthetic summary: a private detail about the second question that only Ana chose to share.';
      await sendSummary(w, otherWords);
      // Named for the first question, carrying the second one's words.
      expect((await message({ key: 'x1', recipient: { kind: 'space', space: 'synthetic-tech', caseId: first.caseId }, text: otherWords })).status).toBe(422);
      expect((await message({ key: 'x2', recipient: { kind: 'asker', caseId: first.caseId }, text: otherWords })).status).toBe(422);
      expect(await w.db.admin('SELECT * FROM idk.steward_outbox')).toEqual([]);
    });

    it('is idempotent by key, capped per day, and cancelled when the question is taken back', async () => {
      configure(w, { chatMessagesPerDay: 2 });
      const { caseId, receipt } = await sendSummary(w);
      const body = { key: 'same', recipient: { kind: 'asker', caseId }, text: 'Synthetic update.' };
      expect((await message(body)).status).toBe(201);
      expect((await message(body)).status).toBe(200);
      // The same key for other words or another recipient is a mistake, not a retry.
      const reused = await message({ ...body, text: 'Synthetic: a different update.' });
      expect(reused.status).toBe(409);
      expect(await json(reused)).toMatchObject({ error: 'key_reused' });
      expect((await message({ ...body, recipient: { kind: 'space', space: 'synthetic-tech' } })).status).toBe(409);
      expect((await message({ ...body, key: 'two' })).status).toBe(201);
      expect((await message({ ...body, key: 'three' })).status).toBe(429);
      await w.handler(asPerson(ANA, 'POST', `/v1/me/gaps/${receipt.id}/withdraw`));
      await cron('steward.outbox');
      expect(await w.db.admin('SELECT state FROM idk.steward_outbox')).toEqual([{ state: 'cancelled' }, { state: 'cancelled' }]);
      expect((await message({ ...body, key: 'four' })).status).toBe(409);
    });

    it('still knows a retry once the message is delivered and its words are forgotten', async () => {
      const { chat } = recorder();
      configure(w, { deliveryEnabled: true, chat });
      const body = { key: 'done', recipient: { kind: 'space', space: 'synthetic-tech' }, text: 'Synthetic: B3 needs a source owner.' };
      expect((await message(body)).status).toBe(201);
      await cron('steward.outbox');
      expect(await w.db.admin(`SELECT state, payload ? 'text' AS kept FROM idk.steward_outbox`)).toEqual([{ state: 'delivered', kept: false }]);
      expect(await json(await message(body))).toMatchObject({ state: 'delivered', created: false });
      expect((await message({ ...body, text: 'Synthetic: something else.' })).status).toBe(409);
    });

    it('marks an ambiguous delivery uncertain and never sends a second one by guessing', async () => {
      let calls = 0;
      const chat: StewardChatChannel = { async send() { calls += 1; throw new AmbiguousDeliveryError('synthetic timeout'); } };
      configure(w, { deliveryEnabled: true, chat });
      await message({ key: 'k', recipient: { kind: 'space', space: 'synthetic-tech' }, text: 'Synthetic.' });
      await cron('steward.outbox');
      w.now.ms += 24 * 3_600_000;
      await cron('steward.outbox');
      expect(calls).toBe(1);
      expect(await w.db.admin('SELECT state FROM idk.steward_outbox')).toEqual([{ state: 'uncertain' }]);
    });

    it('keeps a batch going when one message fails before it is sent, and tries that one again later', async () => {
      const { sent, chat } = recorder();
      configure(w, { deliveryEnabled: true, chat });
      const { caseId } = await sendSummary(w);
      await message({ key: 'a', recipient: { kind: 'asker', caseId }, text: 'Synthetic: first update.' });
      await message({ key: 'b', recipient: { kind: 'space', space: 'synthetic-tech' }, text: 'Synthetic: second update.' });
      // The asker's lookup fails once, before anything is sent.
      let failOnce = true;
      const original = w.db.transaction.bind(w.db);
      w.db.transaction = ((scope, work) => original(scope, (tx) => work({
        query: (text: string, values?: readonly unknown[]) => {
          if (failOnce && text.includes('FROM idk.gap_cases c LEFT JOIN idk.gap_receipts')) {
            failOnce = false;
            return Promise.reject(new Error('synthetic database blip'));
          }
          return tx.query(text, values);
        },
      } as typeof tx))) as typeof w.db.transaction;
      try {
        await cron('steward.outbox');
      } finally {
        w.db.transaction = original;
      }
      expect(sent.map((m) => m.text)).toEqual(['Synthetic: second update.']);
      expect(await w.db.admin(`SELECT idempotency_key AS k, state, pending_reason FROM idk.steward_outbox ORDER BY 1`)).toEqual([
        { k: 'chat:a', state: 'pending', pending_reason: 'claimed' }, { k: 'chat:b', state: 'delivered', pending_reason: null }]);
      // Once its claim runs out it is sent, not taken for a delivery that may have happened.
      w.now.ms += 11 * 60_000;
      await cron('steward.outbox');
      expect(sent.map((m) => m.text)).toEqual(['Synthetic: second update.', 'Synthetic: first update.']);
    });

    it('does not send again a message whose earlier delivery stopped before its result was recorded', async () => {
      const { sent, chat } = recorder();
      configure(w, { deliveryEnabled: true, chat });
      await message({ key: 'k', recipient: { kind: 'space', space: 'synthetic-tech' }, text: 'Synthetic.' });
      // A drain claimed it and was stopped mid-send: the claim is still on the row when it comes due again.
      await w.db.admin(`UPDATE idk.steward_outbox SET attempt = 1, pending_reason = 'delivering', next_attempt_at = $1::timestamptz`,
        [new Date(w.now.ms - 1000).toISOString()]);
      const run = await json<{ result: { delivered: number; uncertain: number } }>(await cron('steward.outbox'));
      expect(run.result).toMatchObject({ delivered: 0, uncertain: 1 });
      expect(sent).toHaveLength(0);
      expect(await w.db.admin('SELECT state FROM idk.steward_outbox')).toEqual([{ state: 'uncertain' }]);
    });
  });

  describe('the kill switch', () => {
    it('stops every control-plane write, and leaves reads and health readable', async () => {
      const { caseId } = await sendSummary(w);
      await engage();
      const writes = [
        asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'researching' }),
        asWorker('POST', `/v1/steward/gaps/${caseId}/outcome`, { resolution: 'closed' }),
        asWorker('POST', `/v1/steward/gaps/${caseId}/follow-ups`, { key: 'k' }),
        asWorker('POST', '/v1/steward/chat-messages', { key: 'k', recipient: { kind: 'space', space: 'synthetic-tech' }, text: 'Synthetic.' }),
        asWorker('POST', '/v1/steward/rollback', { articleId: OPEN_ARTICLE, expectedRevisionId: OPEN_REVISION, reason: 'synthetic' }),
        asWorker('POST', '/v1/steward/deprecate', { articleId: OPEN_ARTICLE, expectedRevisionId: OPEN_REVISION, reason: 'synthetic' }),
        asWorker('PUT', '/v1/steward/sources/synthetic-source', { expectedVersion: null, version: '1', enabled: false,
          audienceKeys: ['signed-in'], campusKeys: [], coversCentral: true, connectorKey: 'synthetic-documents' }),
      ];
      for (const request of writes) {
        const response = await w.handler(request);
        expect(response.status).toBe(503);
        expect(await json(response)).toEqual({ error: 'switched_off' });
      }
      expect(w.publisher.calls).toEqual([]);
      expect(await w.db.admin('SELECT status FROM idk.gap_cases')).toEqual([{ status: 'received' }]);
      expect((await w.handler(asWorker('GET', `/v1/steward/gaps/${caseId}`))).status).toBe(200);
      const health = await json<{ killSwitches: { name: string; engaged: boolean }[] }>(await w.handler(asWorker('GET', '/v1/steward/health')));
      expect(health.killSwitches).toEqual([expect.objectContaining({ name: 'steward', engaged: true })]);
    });
  });

  describe('knowledge', () => {
    it('publishes through the knowledge publisher as the worker, and reports what it returned', async () => {
      const ok = await w.handler(asWorker('POST', '/v1/steward/publish', { articleId: OPEN_ARTICLE, baseRevisionId: OPEN_REVISION,
        title: 'Synthetic open guide', summary: '', blocks: [], change: 'updated', note: 'synthetic', sources: [] }));
      expect(ok.status).toBe(200);
      expect(await json(ok)).toMatchObject({ ok: true, version: 2 });
      const stale = await w.handler(asWorker('POST', '/v1/steward/publish', { articleId: OPEN_ARTICLE, baseRevisionId: OPEN_REVISION,
        title: 'Synthetic open guide', summary: '', blocks: [], change: 'updated', note: 'synthetic', sources: [] }));
      expect(stale.status).toBe(409);
      expect(w.publisher.calls).toEqual([`publish:${OPEN_ARTICLE}:worker`, `publish:${OPEN_ARTICLE}:worker`]);
    });

    it('retires an article through the publisher, against the version read', async () => {
      const response = await w.handler(asWorker('POST', '/v1/steward/deprecate',
        { articleId: OPEN_ARTICLE, expectedRevisionId: OPEN_REVISION, reason: 'Synthetic: replaced.' }));
      expect(response.status).toBe(409);
      expect(w.publisher.calls).toEqual([`deprecate:${OPEN_ARTICLE}:${BOT}`]);
    });

    it('lists every article, whatever its audience: B3 is the steward', async () => {
      const listed = await json<{ articles: { id: string; title: string | null }[] }>(await w.handler(asWorker('GET', '/v1/steward/articles?state=all')));
      expect(listed.articles.map((a) => a.id).sort()).toEqual([OPEN_ARTICLE, STAFF_ARTICLE, DRAFT_ARTICLE].sort());
      expect(listed.articles.find((a) => a.id === STAFF_ARTICLE)?.title).toBe('Synthetic staff-only guide title');
      expect((await w.handler(asWorker('GET', '/v1/steward/articles?state=nope'))).status).toBe(400);
    });
  });

  describe('returning a suggestion', () => {
    it('audits the return with its action, and answers a retry of a decided one as already decided', async () => {
      const id = '00000000-0000-4000-8000-0000000000d1';
      await w.db.admin(`INSERT INTO idk.contributions (id, owner_id, article_id, revision_id, status, created_at, updated_at)
        VALUES ($1, $2, $3, $4, 'checking', now(), now())`, [id, ANA, OPEN_ARTICLE, OPEN_REVISION]);
      const back = (action: string) => w.handler(asWorker('POST', `/v1/steward/suggestions/${id}`,
        { action, note: 'Synthetic: the source does not say this yet.' }));
      expect(await json(await back('follow-up'))).toEqual({ id, status: 'returned' });
      const again = await back('follow-up');
      expect(again.status).toBe(409);
      expect(await json(again)).toMatchObject({ error: 'already_decided' });
      expect((await w.handler(asWorker('POST', '/v1/steward/suggestions/00000000-0000-4000-8000-0000000000d2',
        { action: 'reject', note: 'Synthetic.' }))).status).toBe(404);
      expect(await w.db.admin(`SELECT target_id, detail FROM idk.audit_log WHERE action = 'suggestion.return'`))
        .toEqual([{ target_id: id, detail: { action: 'follow-up' } }]);
    });
  });

  describe('the source registry', () => {
    const source = (overrides: Record<string, unknown> = {}) => ({ expectedVersion: null, version: '1', enabled: true,
      audienceKeys: ['signed-in'], campusKeys: [], coversCentral: true, connectorKey: 'synthetic-documents',
      details: { owner: 'synthetic-team', republish: 'paraphrase' }, ...overrides });
    const put = (body: unknown) => w.handler(asWorker('PUT', '/v1/steward/sources/synthetic-handbook', body));

    it('takes the source\'s lock before it reads it, so two first registrations cannot both pass', async () => {
      const seen: string[] = [];
      const original = w.db.transaction.bind(w.db);
      w.db.transaction = ((scope, work) => original(scope, (tx) => work({
        query: (text: string, values?: readonly unknown[]) => { seen.push(text); return tx.query(text, values); },
      } as typeof tx))) as typeof w.db.transaction;
      try {
        expect((await put(source())).status).toBe(201);
      } finally {
        w.db.transaction = original;
      }
      const lock = seen.findIndex((t) => t.includes('pg_advisory_xact_lock') && t.includes('idk.source:'));
      expect(lock).toBeGreaterThanOrEqual(0);
      expect(lock).toBeLessThan(seen.findIndex((t) => t.includes('FROM idk.source_registry')));
    });

    it('lets B3 register and change a source against the version it read, and audits each change', async () => {
      expect((await put(source())).status).toBe(201);
      expect((await put(source())).status).toBe(409);
      expect((await put(source({ expectedVersion: '1' }))).status).toBe(400);
      expect((await put(source({ expectedVersion: '1', version: '2', enabled: false }))).status).toBe(200);
      const listed = await json<{ sources: Record<string, unknown>[] }>(await w.handler(asWorker('GET', '/v1/steward/sources')));
      expect(listed.sources).toEqual([expect.objectContaining({ id: 'synthetic-handbook', version: '2', enabled: false,
        details: { owner: 'synthetic-team', republish: 'paraphrase' }, updatedBy: BOT })]);
      expect(await w.db.admin(`SELECT detail->>'to' AS v FROM idk.audit_log WHERE action = 'source.put' ORDER BY id`))
        .toEqual([{ v: '1' }, { v: '2' }]);
      expect((await w.handler(asWorker('PUT', '/v1/steward/sources/synthetic-handbook', source(), 'knowledge:read'))).status).toBe(403);
    });
  });

  describe('assets', () => {
    const png = Buffer.from('synthetic image bytes').toString('base64');
    const upload = (body: Record<string, unknown> = {}) => w.handler(asWorker('POST', '/v1/steward/assets',
      { id: 'synthetic-roster-screenshot', kind: 'image', mediaType: 'image/png', audience: 'signed-in', bytesBase64: png, ...body }));

    it('refuses uploads until a private store and a scanner are bound', async () => {
      const response = await upload();
      expect(response.status).toBe(503);
      expect(await json(response)).toEqual({ error: 'storage_unbound' });
    });

    it('scans, stores and records an upload once bound, never as a public address', async () => {
      const stored = new Map<string, Uint8Array>();
      const objects: ObjectStore = {
        async put(key, bytes) { stored.set(key, bytes); }, async get(key) { return stored.get(key) ?? null; },
        async remove(key) { stored.delete(key); }, async absenceVerified(key) { return !stored.has(key); },
      };
      let verdict: 'clean' | 'rejected' = 'clean';
      const scanner: UploadScanner = { scan: async () => verdict };
      configure(w, { objects, scanner });
      const first = await upload();
      expect(first.status).toBe(201);
      expect(JSON.stringify(await json(first))).not.toContain('assets/');
      expect((await upload()).status).toBe(200);
      expect((await upload({ bytesBase64: Buffer.from('other bytes').toString('base64') })).status).toBe(409);
      // The same bytes for another audience, kind or type is a different upload, not a retry.
      expect((await upload({ audience: 'staff' })).status).toBe(409);
      expect((await upload({ mediaType: 'image/jpeg' })).status).toBe(409);
      expect((await upload({ kind: 'file', mediaType: 'application/pdf' })).status).toBe(409);
      expect(await w.db.admin('SELECT id, state, created_by_kind FROM idk.assets')).toEqual([
        { id: 'synthetic-roster-screenshot', state: 'approved', created_by_kind: 'worker' }]);
      verdict = 'rejected';
      expect((await upload({ id: 'synthetic-other' })).status).toBe(422);
      expect(stored.size).toBe(1);
    });

    it('answers two uploads of the same asset at once as one upload, keeping one stored copy', async () => {
      const stored = new Map<string, Uint8Array>();
      const objects: ObjectStore = {
        async put(key, bytes) { stored.set(key, bytes); }, async get(key) { return stored.get(key) ?? null; },
        async remove(key) { stored.delete(key); }, async absenceVerified(key) { return !stored.has(key); },
      };
      // Both scans wait until both uploads have passed the existence check.
      let waiting = 0;
      let release: () => void = () => undefined;
      const both = new Promise<void>((done) => { release = done; });
      const scanner: UploadScanner = { scan: async () => { waiting += 1; if (waiting === 2) release(); await both; return 'clean'; } };
      configure(w, { objects, scanner });
      const [one, two] = await Promise.all([upload({ id: 'synthetic-twice' }), upload({ id: 'synthetic-twice' })]);
      expect([one.status, two.status].sort()).toEqual([200, 201]);
      expect(stored.size).toBe(1);
      expect(await w.db.admin(`SELECT id FROM idk.assets WHERE id = 'synthetic-twice'`)).toHaveLength(1);
    });
  });

  describe('signals', () => {
    it('gives counts, anonymous notes, reader flags, freshness due and question counts, never who', async () => {
      await w.db.admin(`INSERT INTO idk.helpfulness (owner_id, article_id, version, value, note, answered_at) VALUES
        ($1, $2, 1, 'not', 'Synthetic: the roster link is old.', now())`, [ANA, OPEN_ARTICLE]);
      await w.db.admin(`INSERT INTO idk.contributions (id, owner_id, article_id, revision_id, status, created_at, updated_at)
        VALUES (gen_random_uuid(), $1, $2, $3, 'checking', now(), now())`, [ANA, OPEN_ARTICLE, OPEN_REVISION]);
      await sendSummary(w);
      const signals = await json<Record<string, unknown[]>>(await w.handler(asWorker('GET', '/v1/steward/signals')));
      expect(signals['helpfulness']).toEqual([{ articleId: OPEN_ARTICLE, version: 1, useful: 0, notUseful: 1 }]);
      expect(signals['notes']).toEqual([expect.objectContaining({ articleId: OPEN_ARTICLE, note: 'Synthetic: the roster link is old.' })]);
      expect(signals['contributions']).toEqual([{ articleId: OPEN_ARTICLE, status: 'checking', count: 1 }]);
      expect(JSON.stringify(signals)).not.toContain(ANA);
      expect(JSON.stringify(signals)).not.toContain('Synthetic summary');
      expect(signals['freshnessDue']).toHaveLength(0);
      expect(signals['questionsLast30Days']).toEqual([{ status: 'received', resolution: null, triage: null, count: 1 }]);
    });
  });
});
