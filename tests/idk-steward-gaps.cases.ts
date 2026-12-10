import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FOLLOW_UP_TEXT } from '../src/service/idk/gaps/follow-up.js';
import {
  ANA, ANA_CONVERSATION, ANA_FILE_EXPIRED, ANA_FILE_TICKED, ANA_FILE_UNTICKED, ANA_PRIVATE, ANA_QUESTION, BEN,
  BEN_CONVERSATION, BEN_FILE, CRON_SECRET, OPEN_ARTICLE, ORIGIN, STAFF_ARTICLE,
  asPerson, asWorker, json, sendSummary, sharedWorld, reset, configure, type World,
} from './idk-steward-support.js';

describe('questions sent to Bananabot', () => {
  let w: World;
  beforeAll(async () => { w = await sharedWorld(); });
  beforeEach(async () => { await reset(w); });

  const preview = (person: string, body: unknown, conversation = ANA_CONVERSATION) =>
    w.handler(asPerson(person, 'POST', `/v1/conversations/${conversation}/gaps/preview`, body));
  const send = (person: string, body: unknown, conversation = ANA_CONVERSATION) =>
    w.handler(asPerson(person, 'POST', `/v1/conversations/${conversation}/gaps`, body));
  const cron = (kind: string) => w.handler(new Request(`${ORIGIN}/internal/jobs/run?kind=${kind}`,
    { method: 'POST', headers: { authorization: `Bearer ${CRON_SECRET}` } }));
  const caseRow = async (id: string) => (await w.db.admin<{ payload: Record<string, unknown> | null; attachment_ids: string[];
    status: string; cleared_at: Date | null }>('SELECT payload, attachment_ids, status, cleared_at FROM idk.gap_cases WHERE id = $1', [id]))[0];
  const messages = async () => w.db.admin<{ body: string; detail: Record<string, unknown> }>(
    'SELECT body, detail FROM idk.messages WHERE conversation_id = $1 ORDER BY sent_at, id', [ANA_CONVERSATION]);

  describe('the consent payload', () => {
    it('previews exactly what would be sent, stores nothing, and lists expired files apart', async () => {
      const before = await w.db.admin('SELECT count(*)::int AS n FROM idk.gap_receipts');
      const response = await preview(ANA, { shared: 'summary', summary: 'Synthetic summary.', attachmentIds: [ANA_FILE_TICKED] });
      expect(response.status).toBe(200);
      const body = await json<{ digest: string; payload: Record<string, unknown>; sharedDescription: string; expiredFiles: string[] }>(response);
      expect(body.digest).toMatch(/^[a-f0-9]{64}$/);
      expect(body.payload).toEqual({ version: 1, from: 'Ana Synthetic', shared: 'summary', summary: 'Synthetic summary.', messages: [],
        files: [{ id: ANA_FILE_TICKED, name: 'synthetic-roster.png', size: 1200, kind: 'image' }] });
      expect(body.sharedDescription).toBe('You shared a summary you approved, and 1 file.');
      expect(body.expiredFiles).toEqual(['synthetic-old.png']);
      expect(await w.db.admin('SELECT count(*)::int AS n FROM idk.gap_receipts')).toEqual(before);
      expect(await w.db.admin('SELECT * FROM idk.gap_cases')).toEqual([]);
    });

    it('puts only the summary and the ticked file in Bananabot’s record: no messages, no unticked file', async () => {
      const { caseId, receipt } = await sendSummary(w);
      expect(receipt.status).toBe('received');
      const kase = await caseRow(caseId);
      const stored = JSON.stringify(kase?.payload);
      expect(stored).not.toContain(ANA_PRIVATE);
      expect(stored).not.toContain(ANA_QUESTION);
      expect(stored).not.toContain('synthetic-private.pdf');
      expect(kase?.attachment_ids).toEqual([ANA_FILE_TICKED]);
      expect(kase?.payload?.['summary']).toBe('Synthetic summary: Ana needs the weekend roster location.');
    });

    it('sends the conversation verbatim only when chosen, without its own receipt messages', async () => {
      const choice = { shared: 'conversation', attachmentIds: [] };
      const { digest } = await json<{ digest: string }>(await preview(ANA, choice));
      const sent = await send(ANA, { ...choice, digest });
      expect(sent.status).toBe(201);
      const { receipt } = await json<{ receipt: { id: string; messages: number; files: string[]; question: string } }>(sent);
      expect(receipt.messages).toBe(4);
      expect(receipt.files).toEqual([]);
      expect(receipt.question).toBe(ANA_QUESTION);
      const [row] = await w.db.admin<{ payload: { messages: { from: string; text: string }[]; files: unknown[] } }>(
        'SELECT c.payload FROM idk.gap_cases c WHERE c.receipt_id = $1', [receipt.id]);
      expect(row?.payload.messages.map((m) => m.text)).toContain(ANA_PRIVATE);
      expect(row?.payload.messages.some((m) => m.text === 'Sent to B3.')).toBe(false);
      expect(row?.payload.files).toEqual([]);
    });

    it('refuses a send whose digest is not what is rebuilt now, and writes nothing', async () => {
      const choice = { shared: 'summary', summary: 'Synthetic summary.', attachmentIds: [] };
      const { digest } = await json<{ digest: string }>(await preview(ANA, choice));
      // The person ticks a file after the preview: the payload is no longer what they saw.
      const response = await send(ANA, { ...choice, attachmentIds: [ANA_FILE_UNTICKED], digest });
      expect(response.status).toBe(409);
      expect(await json(response)).toMatchObject({ error: 'preview_changed' });
      expect(await w.db.admin('SELECT * FROM idk.gap_cases')).toEqual([]);
      expect(await w.db.admin('SELECT * FROM idk.jobs')).toEqual([]);
    });

    it('refuses an expired file, and a file from someone else’s conversation', async () => {
      const expired = await preview(ANA, { shared: 'summary', summary: 'x', attachmentIds: [ANA_FILE_EXPIRED] });
      expect(expired.status).toBe(400);
      const others = await preview(ANA, { shared: 'summary', summary: 'x', attachmentIds: [BEN_FILE] });
      expect(others.status).toBe(400);
    });

    it('answers someone else’s conversation like one that does not exist', async () => {
      const response = await preview(ANA, { shared: 'conversation', attachmentIds: [] }, BEN_CONVERSATION);
      expect(response.status).toBe(404);
      expect(await json(response)).toEqual({ error: 'not_found' });
    });

    it('needs a person session and the service’s own origin', async () => {
      const signedOut = await w.handler(new Request(`${ORIGIN}/v1/me/gaps`));
      expect(signedOut.status).toBe(401);
      const worker = await w.handler(asWorker('GET', '/v1/me/gaps'));
      expect(worker.status).toBe(401);
      const crossSite = await w.handler(asPerson(ANA, 'POST', `/v1/conversations/${ANA_CONVERSATION}/gaps/preview`,
        { shared: 'summary', summary: 'x', attachmentIds: [] }, 'https://elsewhere.example.test'));
      expect(crossSite.status).toBe(403);
    });

    it('gives the first receipt back for the same send, and lists receipts to their owner only', async () => {
      const first = await sendSummary(w);
      const again = await sendSummary(w);
      expect(again.receipt.id).toBe(first.receipt.id);
      expect(await w.db.admin('SELECT * FROM idk.jobs WHERE kind = $1', ['steward.gap'])).toHaveLength(1);
      const mine = await json<{ gaps: { id: string; sharedDescription: string }[] }>(await w.handler(asPerson(ANA, 'GET', '/v1/me/gaps')));
      expect(mine.gaps.map((g) => g.id)).toEqual([first.receipt.id]);
      expect(mine.gaps[0]?.sharedDescription).toBe('You shared a summary you approved, and 1 file.');
      const bens = await json<{ gaps: unknown[] }>(await w.handler(asPerson(BEN, 'GET', '/v1/me/gaps')));
      expect(bens.gaps).toEqual([]);
    });

    it('limits how many questions one person sends in a day', async () => {
      configure(w, { gapSendsPerDay: 1 });
      await sendSummary(w, 'Synthetic summary one.');
      const choice = { shared: 'summary', summary: 'Synthetic summary two.', attachmentIds: [] };
      const { digest } = await json<{ digest: string }>(await preview(ANA, choice));
      expect((await send(ANA, { ...choice, digest })).status).toBe(429);
    });

    it('puts a receipt message in the conversation and moves it to the top', async () => {
      const { receipt } = await sendSummary(w);
      const all = await messages();
      expect(all.at(-1)).toMatchObject({ body: 'Sent to B3.', detail: { gap: receipt.id } });
    });
  });

  describe('taking a question back', () => {
    it('empties Bananabot’s record, keeps the receipt, cancels its jobs, and stops later writes', async () => {
      const { receipt, caseId } = await sendSummary(w);
      const response = await w.handler(asPerson(ANA, 'POST', `/v1/me/gaps/${receipt.id}/withdraw`));
      expect(response.status).toBe(200);
      expect(await json(response)).toMatchObject({ receipt: { status: 'withdrawn', summary: expect.stringContaining('Synthetic summary') } });
      const kase = await caseRow(caseId);
      expect(kase).toMatchObject({ payload: null, attachment_ids: [], status: 'withdrawn' });
      expect(kase?.cleared_at).not.toBeNull();
      expect(await w.db.admin('SELECT state FROM idk.jobs')).toEqual([{ state: 'cancelled' }]);

      // Bananabot can no longer read, lease or change anything about it.
      expect((await w.handler(asWorker('GET', `/v1/steward/gaps/${caseId}`))).status).toBe(404);
      expect(await json(await w.handler(asWorker('GET', '/v1/steward/work')))).toEqual({ jobs: [] });
      const update = await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'closed' }));
      expect(update.status).toBe(409);
      expect(await w.db.admin('SELECT * FROM idk.jobs WHERE kind = $1', ['gap.follow-up'])).toEqual([]);
    });

    it('cannot take back a question that was answered', async () => {
      const { receipt, caseId } = await sendSummary(w);
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'answered', articleId: OPEN_ARTICLE }));
      expect((await w.handler(asPerson(ANA, 'POST', `/v1/me/gaps/${receipt.id}/withdraw`))).status).toBe(409);
    });

    it('answers another person’s receipt like one that does not exist', async () => {
      const { receipt } = await sendSummary(w);
      expect((await w.handler(asPerson(BEN, 'POST', `/v1/me/gaps/${receipt.id}/withdraw`))).status).toBe(404);
    });
  });

  describe('the follow-up', () => {
    it('is written as the asker, into the same conversation, linking an article they may read', async () => {
      const { receipt, caseId } = await sendSummary(w);
      const status = await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`,
        { status: 'answered', triage: 'knowledge', articleId: OPEN_ARTICLE }));
      expect(status.status).toBe(200);
      w.now.ms += 1000;
      const run = await json<{ result: { done: number } }>(await cron('gap.follow-up'));
      expect(run.result.done).toBe(1);
      const last = (await messages()).at(-1);
      expect(last).toMatchObject({ body: FOLLOW_UP_TEXT.answered, detail: { followUp: receipt.id, sources: ['synthetic-open-guide'] } });
      const [conversation] = await w.db.admin<{ updated_at: Date }>('SELECT updated_at FROM idk.conversations WHERE id = $1', [ANA_CONVERSATION]);
      expect(conversation?.updated_at.getTime()).toBe(w.now.ms);
      const [receiptRow] = await w.db.admin<{ status: string; article_id: string }>('SELECT status, article_id FROM idk.gap_receipts WHERE id = $1', [receipt.id]);
      expect(receiptRow).toEqual({ status: 'answered', article_id: OPEN_ARTICLE });
      // Running again writes nothing twice.
      await cron('gap.follow-up');
      expect((await messages()).filter((m) => m.detail['followUp'] === receipt.id)).toHaveLength(1);
    });

    it('never names an article the asker may not read', async () => {
      const { caseId } = await sendSummary(w);
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'answered', articleId: STAFF_ARTICLE }));
      await cron('gap.follow-up');
      const last = (await messages()).at(-1);
      expect(last?.body).toBe(FOLLOW_UP_TEXT.answeredUnreadable);
      expect(JSON.stringify(last)).not.toContain('synthetic-staff-guide');
      const mine = await json<{ gaps: { article?: string }[] }>(await w.handler(asPerson(ANA, 'GET', '/v1/me/gaps')));
      expect(mine.gaps[0]?.article).toBeUndefined();
    });

    it('waits, rather than guessing, when the asker’s access cannot be confirmed', async () => {
      const { caseId } = await sendSummary(w);
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'closed', triage: 'neither' }));
      w.people.unknown.add(ANA);
      const run = await json<{ result: { retried: number } }>(await cron('gap.follow-up'));
      expect(run.result.retried).toBe(1);
      expect((await messages()).some((m) => m.body === FOLLOW_UP_TEXT.closed)).toBe(false);
    });

    it('closing deletes what was shared from Bananabot’s side and tells the asker so', async () => {
      const { caseId, receipt } = await sendSummary(w);
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'closed', triage: 'neither' }));
      expect(await caseRow(caseId)).toMatchObject({ payload: null, attachment_ids: [], status: 'closed' });
      await cron('gap.follow-up');
      expect((await messages()).at(-1)).toMatchObject({ body: FOLLOW_UP_TEXT.closed, detail: { followUp: receipt.id } });
    });

    it('writes nothing into a conversation whose question was taken back after the outcome was queued', async () => {
      const { caseId, receipt } = await sendSummary(w);
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'researching', triage: 'knowledge' }));
      // A follow-up job is queued directly for a stale outcome, then the asker takes the question back.
      await w.db.admin(`INSERT INTO idk.jobs (id, kind, dedupe_key, payload, run_at, owner_kind, owner_id, created_at, updated_at)
        VALUES (gen_random_uuid(), 'gap.follow-up', 'synthetic-late', $1::jsonb, now(), 'person', $2, now(), now())`,
      [JSON.stringify({ receiptId: receipt.id, caseId: 'not-this-case', status: 'answered', articleId: OPEN_ARTICLE }), ANA]);
      await w.handler(asPerson(ANA, 'POST', `/v1/me/gaps/${receipt.id}/withdraw`));
      const before = (await messages()).length;
      await cron('gap.follow-up');
      expect(await messages()).toHaveLength(before);
    });
  });
});
