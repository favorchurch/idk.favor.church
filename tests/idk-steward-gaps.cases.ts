import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FOLLOW_UP_TEXT } from '../src/service/idk/gaps/follow-up.js';
import {
  ANA, ANA_CONVERSATION, ANA_FILE_EXPIRED, ANA_FILE_TICKED, ANA_FILE_UNTICKED, ANA_PRIVATE, ANA_QUESTION, BEN,
  BEN_CONVERSATION, BEN_FILE, CRON_SECRET, OPEN_ARTICLE, OPEN_REVISION, ORIGIN, STAFF_ARTICLE,
  asPerson, asWorker, json, sendSummary, sharedWorld, reset, configure, type World,
} from './idk-steward-support.js';
import { openedMessages, openedPayload, sealedConversation, sealedMessage } from './idk-sealing-support.js';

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
  // The stored case and messages, opened with this run's key the way the service opens them.
  const caseRow = async (id: string) => {
    const row = (await w.db.admin<{ attachment_ids: string[]; status: string; cleared_at: Date | null }>(
      'SELECT attachment_ids, status, cleared_at FROM idk.gap_cases WHERE id = $1', [id]))[0];
    return row === undefined ? undefined : { ...row, payload: await openedPayload<Record<string, unknown>>(w.db, w.sealer, id) };
  };
  const messages = async () => (await openedMessages(w.db, w.sealer, ANA, ANA_CONVERSATION))
    .map((m) => ({ body: m.body, detail: m.detail as Record<string, unknown> }));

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
      const [stored] = await w.db.admin<{ id: string }>('SELECT id FROM idk.gap_cases WHERE receipt_id = $1', [receipt.id]);
      const row = { payload: await openedPayload<{ messages: { from: string; text: string }[]; files: unknown[] }>(w.db, w.sealer, stored?.id ?? '') };
      expect(row.payload?.messages.map((m) => m.text)).toContain(ANA_PRIVATE);
      expect(row.payload?.messages.some((m) => m.text === 'Sent to B3.')).toBe(false);
      expect(row.payload?.files).toEqual([]);
    });

    it('leaves out a saved answer from articles the person can no longer read, as the screen withholds it', async () => {
      const answer = 'Synthetic: the roster is in the article Ana can no longer read.';
      const id = '00000000-0000-4000-8000-0000000000d1';
      await sealedMessage(w.db, w.sealer, { owner: ANA, conversation: ANA_CONVERSATION, id, role: 'assistant', body: answer,
        sentAt: new Date(w.now.ms - 1_000).toISOString(), provenance: 'knowledge' });
      await w.db.admin(`INSERT INTO idk.saved_reply_dependencies (owner_id, conversation_id, message_id, article_id, revision_id)
        VALUES ($1, $2, $3, $4, $5)`, [ANA, ANA_CONVERSATION, id, OPEN_ARTICLE, OPEN_REVISION]);
      const choice = { shared: 'conversation', attachmentIds: [] };
      const texts = async () => (await json<{ payload: { messages: { text: string }[] } }>(await preview(ANA, choice)))
        .payload.messages.map((m) => m.text);

      // No gate: fail closed.
      expect(await texts()).not.toContain(answer);
      configure(w, { savedAnswers: { readable: () => Promise.resolve(false) } });
      const withheld = await texts();
      expect(withheld).not.toContain(answer);
      expect(withheld).toContain(ANA_QUESTION);
      configure(w, { savedAnswers: { readable: () => Promise.resolve(true) } });
      expect(await texts()).toContain(answer);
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

    it('offers no file the person removed, even before its removal is confirmed', async () => {
      await w.db.admin('UPDATE idk.attachments SET delete_requested_at = now() WHERE id = $1', [ANA_FILE_TICKED]);
      const listed = await json<{ payload: unknown; expiredFiles: string[] }>(
        await preview(ANA, { shared: 'summary', summary: 'Synthetic summary.', attachmentIds: [] }));
      expect(JSON.stringify(listed)).not.toContain('synthetic-roster.png');
      const chosen = await preview(ANA, { shared: 'summary', summary: 'Synthetic summary.', attachmentIds: [ANA_FILE_TICKED] });
      expect(chosen.status).toBe(400);
      expect(await json(chosen)).toMatchObject({ error: 'file_unavailable' });
    });

    it('takes no new question from a deleted conversation', async () => {
      await w.db.admin('UPDATE idk.conversations SET deleted_at = now() WHERE owner_id = $1 AND id = $2', [ANA, ANA_CONVERSATION]);
      const choice = { shared: 'summary', summary: 'Synthetic summary.', attachmentIds: [] };
      expect((await preview(ANA, choice)).status).toBe(404);
      expect((await send(ANA, { ...choice, digest: 'a'.repeat(64) })).status).toBe(404);
      expect(await w.db.admin('SELECT * FROM idk.gap_receipts')).toEqual([]);
    });

    it('treats the same summary sent from two conversations as two questions, each with its own receipt', async () => {
      const second = '00000000-0000-4000-8000-0000000000c3';
      await sealedConversation(w.db, w.sealer, ANA, second, 'Synthetic second conversation', new Date(w.now.ms).toISOString());
      await sealedMessage(w.db, w.sealer, { owner: ANA, conversation: second, id: '00000000-0000-4000-8000-0000000000d9',
        role: 'person', body: 'Synthetic question.', sentAt: new Date(w.now.ms).toISOString() });
      const choice = { shared: 'summary', summary: 'Synthetic same summary.', attachmentIds: [] };
      const receipts: string[] = [];
      for (const conversation of [ANA_CONVERSATION, second]) {
        const { digest } = await json<{ digest: string }>(await preview(ANA, choice, conversation));
        const sent = await send(ANA, { ...choice, digest }, conversation);
        expect(sent.status).toBe(201);
        const { receipt } = await json<{ receipt: { id: string; conversationId: string } }>(sent);
        expect(receipt.conversationId).toBe(conversation);
        receipts.push(receipt.id);
      }
      expect(new Set(receipts).size).toBe(2);
      const inSecond = await openedMessages(w.db, w.sealer, ANA, second);
      expect(inSecond.some((m) => (m.detail as Record<string, unknown>)['gap'] === receipts[1])).toBe(true);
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
      // Nothing is queued for Bananabot: it finds questions through its control plane, on its own schedule.
      expect(await w.db.admin('SELECT * FROM idk.jobs')).toEqual([]);
      expect(await w.db.admin('SELECT count(*)::int AS n FROM idk.gap_cases')).toEqual([{ n: 1 }]);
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

    it('refuses a payload larger than the configured limit', async () => {
      configure(w, { gapMaxPayloadBytes: 400 });
      const response = await preview(ANA, { shared: 'conversation', attachmentIds: [] });
      expect(response.status).toBe(413);
      expect(await json(response)).toMatchObject({ error: 'payload_too_large' });
    });

    it('tells the asker the question is kept until they take it back, whatever happens to the conversation', async () => {
      const { receipt, caseId } = await sendSummary(w);
      expect(receipt).toMatchObject({ retention: { kept: true, note: expect.stringContaining('Deleting the conversation does not take it back') } });
      // The asker deletes the conversation (the ask lane empties it and keeps its row while a receipt points at it).
      await w.db.admin('DELETE FROM idk.messages WHERE conversation_id = $1', [ANA_CONVERSATION]);
      await w.db.admin('UPDATE idk.conversations SET deleted_at = now(), title_enc = NULL WHERE id = $1', [ANA_CONVERSATION]);
      expect((await w.handler(asWorker('GET', `/v1/steward/gaps/${caseId}`))).status).toBe(200);
      const mine = await json<{ gaps: { status: string; retention: { kept: boolean } }[] }>(await w.handler(asPerson(ANA, 'GET', '/v1/me/gaps')));
      expect(mine.gaps[0]).toMatchObject({ status: 'received', retention: { kept: true } });
      // A follow-up has nowhere to go and writes nothing; withdrawing still works.
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/follow-ups`, { key: 'k' }));
      await cron('gap.follow-up');
      expect(await messages()).toEqual([]);
      const withdrawn = await w.handler(asPerson(ANA, 'POST', `/v1/me/gaps/${receipt.id}/withdraw`));
      expect(await json(withdrawn)).toMatchObject({ receipt: { status: 'withdrawn', retention: { kept: false } } });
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
      // Bananabot can no longer read, list the content of, or change anything about it.
      expect((await w.handler(asWorker('GET', `/v1/steward/gaps/${caseId}`))).status).toBe(404);
      w.now.ms += 31_000; // Past the list's settling margin.
      const listed = await json<{ cases: { kept: boolean; status: string }[] }>(await w.handler(asWorker('GET', '/v1/steward/gaps')));
      expect(listed.cases).toEqual([expect.objectContaining({ status: 'withdrawn', kept: false })]);
      const update = await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/outcome`, { resolution: 'closed' }));
      expect(update.status).toBe(409);
      expect(await w.db.admin('SELECT * FROM idk.jobs WHERE kind = $1', ['gap.follow-up'])).toEqual([]);
    });

    it('can take back a question whose sealed words will not open, and still lists it', async () => {
      const { receipt, caseId } = await sendSummary(w, 'Synthetic summary one.');
      const other = await sendSummary(w, 'Synthetic summary two.');
      // Another receipt's sealed words, bound to that receipt, will not open as this one's.
      await w.db.admin(`UPDATE idk.gap_receipts SET question_enc = (SELECT question_enc FROM idk.gap_receipts WHERE id = $2) WHERE id = $1`,
        [receipt.id, other.receipt.id]);
      const mine = await json<{ gaps: { id: string; question: string }[] }>(await w.handler(asPerson(ANA, 'GET', '/v1/me/gaps')));
      expect(mine.gaps.find((g) => g.id === receipt.id)?.question).toBe('idk can no longer show the words of this question.');
      const response = await w.handler(asPerson(ANA, 'POST', `/v1/me/gaps/${receipt.id}/withdraw`));
      expect(response.status).toBe(200);
      expect(await json(response)).toMatchObject({ receipt: { status: 'withdrawn', retention: { kept: false } } });
      expect(await caseRow(caseId)).toMatchObject({ payload: null, status: 'withdrawn' });
    });

    it('can take back a question that was answered, deleting the submission; the article stays', async () => {
      const { receipt, caseId } = await sendSummary(w);
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/outcome`, { resolution: 'resolved', articleId: OPEN_ARTICLE }));
      expect((await w.handler(asPerson(ANA, 'POST', `/v1/me/gaps/${receipt.id}/withdraw`))).status).toBe(200);
      expect(await caseRow(caseId)).toMatchObject({ payload: null, status: 'withdrawn' });
      expect(await w.db.admin('SELECT state FROM idk.articles WHERE id = $1', [OPEN_ARTICLE])).toEqual([{ state: 'active' }]);
    });

    it('drops the article from the receipt when B3 picks the question up again or ends it without one', async () => {
      const { caseId } = await sendSummary(w);
      const article = async () => (await w.db.admin<{ article_id: string | null }>(
        'SELECT article_id FROM idk.gap_receipts r JOIN idk.gap_cases c ON c.receipt_id = r.id WHERE c.id = $1', [caseId]))[0]?.article_id;
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/outcome`, { resolution: 'resolved', articleId: OPEN_ARTICLE }));
      expect(await article()).toBe(OPEN_ARTICLE);
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'researching' }));
      expect(await article()).toBeNull();
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/outcome`, { resolution: 'resolved', articleId: OPEN_ARTICLE }));
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/outcome`, { resolution: 'insufficient-evidence' }));
      expect(await article()).toBeNull();
      const mine = await json<{ gaps: Record<string, unknown>[] }>(await w.handler(asPerson(ANA, 'GET', '/v1/me/gaps')));
      expect(mine.gaps[0]).toMatchObject({ resolution: 'insufficient-evidence' });
      expect(mine.gaps[0]?.['article']).toBeFalsy();
    });

    it('cannot take back a question B3 already closed and deleted', async () => {
      const { receipt, caseId } = await sendSummary(w);
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/outcome`, { resolution: 'closed' }));
      expect((await w.handler(asPerson(ANA, 'POST', `/v1/me/gaps/${receipt.id}/withdraw`))).status).toBe(409);
    });

    it('answers another person’s receipt like one that does not exist', async () => {
      const { receipt } = await sendSummary(w);
      expect((await w.handler(asPerson(BEN, 'POST', `/v1/me/gaps/${receipt.id}/withdraw`))).status).toBe(404);
    });
  });

  describe('follow-ups B3 chooses to send', () => {
    const followUp = (caseId: string, body: unknown) => w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/follow-ups`, body));

    it('writes B3’s own words as the asker’s idk thread, in the same conversation, linking an article they may read', async () => {
      const { receipt, caseId } = await sendSummary(w);
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/outcome`, { resolution: 'resolved', articleId: OPEN_ARTICLE }));
      const words = 'Synthetic: the roster lives in the volunteer guide now. B3 added a step for the north campus.';
      expect((await followUp(caseId, { key: 'answer', text: words, articleId: OPEN_ARTICLE })).status).toBe(201);
      expect((await followUp(caseId, { key: 'answer', text: words })).status).toBe(200);
      w.now.ms += 1000;
      const run = await json<{ result: { done: number } }>(await cron('gap.follow-up'));
      expect(run.result.done).toBe(1);
      const last = (await messages()).at(-1);
      expect(last).toMatchObject({ body: words, detail: { followUp: receipt.id, sources: ['synthetic-open-guide'] } });
      const [conversation] = await w.db.admin<{ updated_at: Date }>('SELECT updated_at FROM idk.conversations WHERE id = $1', [ANA_CONVERSATION]);
      expect(conversation?.updated_at.getTime()).toBe(w.now.ms);
      await cron('gap.follow-up');
      expect((await messages()).filter((m) => m.detail['followUp'] === receipt.id)).toHaveLength(1);
    });

    it('uses idk’s standard sentence when B3 gives none, and never names an article the asker may not read', async () => {
      const { caseId } = await sendSummary(w);
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/outcome`, { resolution: 'resolved', articleId: STAFF_ARTICLE }));
      await followUp(caseId, { key: 'k' });
      await cron('gap.follow-up');
      const last = (await messages()).at(-1);
      expect(last?.body).toBe(FOLLOW_UP_TEXT.resolvedUnreadable);
      expect(JSON.stringify(last)).not.toContain('synthetic-staff-guide');
      const mine = await json<{ gaps: { article?: string }[] }>(await w.handler(asPerson(ANA, 'GET', '/v1/me/gaps')));
      expect(mine.gaps[0]?.article).toBeUndefined();
    });

    it('says so plainly when B3 found too little', async () => {
      const { caseId } = await sendSummary(w);
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/outcome`, { resolution: 'insufficient-evidence' }));
      await followUp(caseId, { key: 'k' });
      await cron('gap.follow-up');
      expect((await messages()).at(-1)?.body).toBe(FOLLOW_UP_TEXT['insufficient-evidence']);
    });

    it('says a closed question was kept, not deleted, where the deployment keeps what people sent', async () => {
      configure(w, { keepSubmissions: true });
      const { caseId } = await sendSummary(w);
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/outcome`, { resolution: 'closed', triage: 'neither' }));
      await followUp(caseId, { key: 'k' });
      await cron('gap.follow-up');
      expect((await messages()).at(-1)?.body).toBe(FOLLOW_UP_TEXT.closedKept);
    });

    it('waits, rather than guessing, when the asker’s access cannot be confirmed', async () => {
      const { caseId } = await sendSummary(w);
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/outcome`, { resolution: 'closed', triage: 'neither' }));
      await followUp(caseId, { key: 'k' });
      w.people.unknown.add(ANA);
      const run = await json<{ result: { retried: number } }>(await cron('gap.follow-up'));
      expect(run.result.retried).toBe(1);
      expect((await messages()).some((m) => m.body === FOLLOW_UP_TEXT.closed)).toBe(false);
    });

    it('is capped per question, and refused once the question is taken back', async () => {
      configure(w, { followUpsPerQuestion: 1 });
      const { caseId, receipt } = await sendSummary(w);
      expect((await followUp(caseId, { key: 'one' })).status).toBe(201);
      expect((await followUp(caseId, { key: 'two' })).status).toBe(429);
      await w.handler(asPerson(ANA, 'POST', `/v1/me/gaps/${receipt.id}/withdraw`));
      expect(await w.db.admin(`SELECT state FROM idk.jobs WHERE kind = 'gap.follow-up'`)).toEqual([{ state: 'cancelled' }]);
      expect((await followUp(caseId, { key: 'three' })).status).toBe(409);
    });

    it('writes nothing into a conversation whose question was taken back after the follow-up was queued', async () => {
      const { caseId, receipt } = await sendSummary(w);
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'researching', triage: 'knowledge' }));
      // A follow-up job is queued directly with a payload that withdrawal will not find, then the asker takes the question back.
      await w.db.admin(`INSERT INTO idk.jobs (id, kind, dedupe_key, payload, run_at, owner_kind, owner_id, created_at, updated_at)
        VALUES (gen_random_uuid(), 'gap.follow-up', 'synthetic-late', $1::jsonb, now(), 'person', $2, now(), now())`,
      [JSON.stringify({ receiptId: receipt.id, caseId: 'not-this-case', text: 'Synthetic late words.' }), ANA]);
      await w.handler(asPerson(ANA, 'POST', `/v1/me/gaps/${receipt.id}/withdraw`));
      const before = (await messages()).length;
      await cron('gap.follow-up');
      expect(await messages()).toHaveLength(before);
    });
  });
});
