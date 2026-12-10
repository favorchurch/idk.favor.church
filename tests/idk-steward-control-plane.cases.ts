import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AmbiguousDeliveryError, type StewardNoticeChannel, type StewardWorkItemChannel } from '../src/ports/idk/steward-runtime.js';
import { WORK_ITEM_FOOTER } from '../src/service/idk/steward/control-plane.js';
import {
  ANA, BOT, CRON_SECRET, DRAFT_ARTICLE, OPEN_ARTICLE, OPEN_REVISION, ORIGIN,
  asPerson, asWorker, json, sendSummary, sharedWorld, reset, configure, type World,
} from './idk-steward-support.js';

describe('the control plane', () => {
  let w: World;
  beforeAll(async () => { w = await sharedWorld(); });
  beforeEach(async () => { await reset(w); });

  const cron = (kind: string) => w.handler(new Request(`${ORIGIN}/internal/jobs/run?kind=${kind}`,
    { method: 'POST', headers: { authorization: `Bearer ${CRON_SECRET}` } }));
  const engage = () => w.db.admin(`INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at)
    VALUES ('steward', true, 'synthetic drill', 'person:synthetic-operator', now())`);
  type Job = { id: string; kind: string; fence: number; payload: Record<string, unknown> };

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

    it('runs writes as the worker role, and audits them as the worker', async () => {
      const { caseId } = await sendSummary(w);
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'researching', triage: 'knowledge' }));
      const audit = await w.db.admin<{ actor_kind: string; actor_id: string; detail: Record<string, unknown> }>(
        `SELECT actor_kind, actor_id, detail FROM idk.audit_log WHERE action = 'gap.status'`);
      expect(audit).toEqual([{ actor_kind: 'worker', actor_id: BOT, detail: { status: 'researching', triage: 'knowledge' } }]);
    });
  });

  describe('leased work', () => {
    it('hands out the question with a fence, and the payload only through the gap read', async () => {
      const { caseId } = await sendSummary(w);
      const { jobs } = await json<{ jobs: Job[] }>(await w.handler(asWorker('GET', '/v1/steward/work')));
      expect(jobs).toHaveLength(1);
      expect(jobs[0]).toMatchObject({ kind: 'steward.gap', fence: 1, payload: { caseId } });
      const gap = await json<{ payload: { summary: string } }>(await w.handler(asWorker('GET', `/v1/steward/gaps/${caseId}`)));
      expect(gap.payload.summary).toContain('Synthetic summary');
    });

    it('writes nothing for a stale fence', async () => {
      await sendSummary(w);
      const { jobs } = await json<{ jobs: Job[] }>(await w.handler(asWorker('GET', '/v1/steward/work')));
      const job = jobs[0] as Job;
      // The lease runs out and the job is leased again: the first holder's fence is stale.
      w.now.ms += 6 * 60_000;
      const again = await json<{ jobs: Job[] }>(await w.handler(asWorker('GET', '/v1/steward/work')));
      expect(again.jobs[0]?.fence).toBe(2);
      const stale = await w.handler(asWorker('POST', `/v1/steward/jobs/${job.id}/complete`, { fence: 1 }));
      expect(stale.status).toBe(409);
      expect(await w.db.admin('SELECT state, fence FROM idk.jobs WHERE id = $1', [job.id])).toEqual([{ state: 'running', fence: 2 }]);
      const current = await w.handler(asWorker('POST', `/v1/steward/jobs/${job.id}/complete`, { fence: 2 }));
      expect(current.status).toBe(200);
      expect(await w.db.admin('SELECT state FROM idk.jobs WHERE id = $1', [job.id])).toEqual([{ state: 'done' }]);
    });

    it('retries a failure later, and puts a permanent one in the dead letters', async () => {
      await sendSummary(w);
      const { jobs } = await json<{ jobs: Job[] }>(await w.handler(asWorker('GET', '/v1/steward/work')));
      const job = jobs[0] as Job;
      const retry = await json(await w.handler(asWorker('POST', `/v1/steward/jobs/${job.id}/fail`, { fence: 1, error: 'synthetic outage' })));
      expect(retry).toEqual({ state: 'retry' });
      expect(await json(await w.handler(asWorker('GET', '/v1/steward/work')))).toEqual({ jobs: [] });
      w.now.ms += 31_000;
      const back = await json<{ jobs: Job[] }>(await w.handler(asWorker('GET', '/v1/steward/work')));
      expect(back.jobs[0]?.fence).toBe(2);
      const dead = await json(await w.handler(asWorker('POST', `/v1/steward/jobs/${job.id}/fail`,
        { fence: 2, error: 'synthetic bad input', retryable: false })));
      expect(dead).toEqual({ state: 'dead' });
      const health = await json<{ deadLetters: number }>(await w.handler(asWorker('GET', '/v1/steward/health')));
      expect(health.deadLetters).toBe(1);
    });
  });

  describe('reporting an outcome', () => {
    it('marks a question answered only with a published article', async () => {
      const { caseId } = await sendSummary(w);
      const draft = await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'answered', articleId: DRAFT_ARTICLE }));
      expect(draft.status).toBe(409);
      expect(await json(draft)).toEqual({ error: 'not_published' });
      const none = await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'answered' }));
      expect(none.status).toBe(400);
      expect(await w.db.admin('SELECT status FROM idk.gap_receipts')).toEqual([{ status: 'received' }]);
      const ok = await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'answered', articleId: OPEN_ARTICLE }));
      expect(ok.status).toBe(200);
    });

    it('marks a question working only once its own work item was really opened', async () => {
      const { caseId } = await sendSummary(w);
      const item = await json<{ id: string }>(await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/work-items`,
        { title: 'Synthetic: check the roster export', body: 'B3 noticed the roster export may be missing a column.' })));
      const early = await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'working', workItemId: item.id }));
      expect(early.status).toBe(409);
      expect(await json(early)).toEqual({ error: 'work_item_not_opened' });
    });

    it('refuses a work item or notice that pastes what the person shared', async () => {
      const choice = { shared: 'conversation', attachmentIds: [] };
      const conversation = '00000000-0000-4000-8000-0000000000c1';
      const { digest } = await json<{ digest: string }>(await w.handler(asPerson(ANA, 'POST', `/v1/conversations/${conversation}/gaps/preview`, choice)));
      await w.handler(asPerson(ANA, 'POST', `/v1/conversations/${conversation}/gaps`, { ...choice, digest }));
      const [kase] = await w.db.admin<{ id: string }>('SELECT id FROM idk.gap_cases');
      const pasted = 'See: Synthetic private detail that Ana never chose to share with anyone at all, ever.';
      const item = await w.handler(asWorker('POST', `/v1/steward/gaps/${kase?.id}/work-items`, { title: 'Synthetic', body: pasted }));
      expect(item.status).toBe(422);
      const notice = await w.handler(asWorker('POST', '/v1/steward/notices', { text: pasted, caseId: kase?.id }));
      expect(notice.status).toBe(422);
      expect(await w.db.admin('SELECT * FROM idk.steward_outbox')).toEqual([]);
    });
  });

  describe('the kill switch', () => {
    it('stops every control-plane write, and leaves health readable', async () => {
      const { caseId } = await sendSummary(w);
      await engage();
      const writes = [
        asWorker('GET', '/v1/steward/work'),
        asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'closed' }),
        asWorker('POST', '/v1/steward/notices', { text: 'Synthetic notice in B3’s own words.' }),
        asWorker('POST', '/v1/steward/rollback', { articleId: OPEN_ARTICLE, expectedRevisionId: OPEN_REVISION, reason: 'synthetic' }),
        asWorker('POST', '/v1/steward/escalations', { articleId: OPEN_ARTICLE, reason: 'conflict', summary: 's', why: 'w', evidence: [] }),
      ];
      for (const request of writes) {
        const response = await w.handler(request);
        expect(response.status).toBe(503);
        expect(await json(response)).toEqual({ error: 'switched_off' });
      }
      expect(w.publisher.calls).toEqual([]);
      expect(await w.db.admin('SELECT status FROM idk.gap_cases')).toEqual([{ status: 'received' }]);
      const health = await json<{ killSwitches: { name: string; engaged: boolean }[] }>(await w.handler(asWorker('GET', '/v1/steward/health')));
      expect(health.killSwitches).toEqual([expect.objectContaining({ name: 'steward', engaged: true })]);
    });
  });

  describe('publishing and escalating', () => {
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

    it('raises only the three exceptions, and the article says so without the detail', async () => {
      const other = await w.handler(asWorker('POST', '/v1/steward/escalations',
        { articleId: OPEN_ARTICLE, reason: 'date-change', summary: 's', why: 'w', evidence: [] }));
      expect(other.status).toBe(400);
      const raised = await w.handler(asWorker('POST', '/v1/steward/escalations', { articleId: OPEN_ARTICLE, reason: 'policy',
        summary: 'Synthetic: update the giving cut-off.', why: 'Synthetic: money is on the sensitive list.', evidence: [] }));
      expect(raised.status).toBe(201);
      const [article] = await w.db.admin<{ watch_state: string; watch_reason: string }>(
        'SELECT watch_state, watch_reason FROM idk.articles WHERE id = $1', [OPEN_ARTICLE]);
      expect(article?.watch_state).toBe('escalated');
      expect(article?.watch_reason).not.toContain('giving');
      expect(await w.db.admin('SELECT audience, reason FROM idk.escalations')).toEqual([{ audience: 'signed-in', reason: 'policy' }]);
    });
  });

  describe('signals', () => {
    it('gives counts and anonymous notes for the current version, freshness due and question counts, never who', async () => {
      await w.db.admin(`INSERT INTO idk.helpfulness (owner_id, article_id, version, value, note, answered_at) VALUES
        ($1, $2, 1, 'not', 'Synthetic: the roster link is old.', now())`, [ANA, OPEN_ARTICLE]);
      await sendSummary(w);
      const signals = await json<Record<string, unknown[]>>(await w.handler(asWorker('GET', '/v1/steward/signals')));
      expect(signals['helpfulness']).toEqual([{ articleId: OPEN_ARTICLE, version: 1, useful: 0, notUseful: 1 }]);
      expect(signals['notes']).toEqual([expect.objectContaining({ articleId: OPEN_ARTICLE, note: 'Synthetic: the roster link is old.' })]);
      expect(JSON.stringify(signals)).not.toContain(ANA);
      expect(JSON.stringify(signals)).not.toContain('Synthetic summary');
      expect(signals['freshnessDue']).toHaveLength(2);
      expect(signals['questionsLast30Days']).toEqual([{ status: 'received', triage: null, count: 1 }]);
    });

    it('queues one freshness job per due article, and none twice', async () => {
      const first = await json<{ result: { queued: number } }>(await cron('steward.freshness-scan'));
      expect(first.result.queued).toBe(2);
      const second = await json<{ result: { queued: number } }>(await cron('steward.freshness-scan'));
      expect(second.result.queued).toBe(0);
      const owners = await w.db.admin('SELECT DISTINCT owner_kind, owner_id FROM idk.jobs WHERE kind = $1', ['steward.freshness']);
      expect(owners).toEqual([{ owner_kind: 'worker', owner_id: BOT }]);
    });
  });

  describe('Bananabot’s outbox', () => {
    it('keeps work items and notices pending, with the reason, while delivery is off', async () => {
      const { caseId } = await sendSummary(w);
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/work-items`, { title: 'Synthetic item', body: 'Synthetic body.' }));
      await w.handler(asWorker('POST', '/v1/steward/notices', { text: 'Synthetic: no source answers a question B3 was sent.', caseId }));
      const run = await json<{ result: { held: number; delivered: number } }>(await cron('steward.outbox'));
      expect(run.result).toMatchObject({ held: 2, delivered: 0 });
      expect(await w.db.admin('SELECT kind, state, pending_reason FROM idk.steward_outbox ORDER BY kind')).toEqual([
        { kind: 'steward-notice', state: 'pending', pending_reason: 'delivery-disabled' },
        { kind: 'steward-work-item', state: 'pending', pending_reason: 'delivery-disabled' },
      ]);
      const [receipt] = await w.db.admin<{ told_founder: boolean; work_item_reference: string | null }>(
        'SELECT told_founder, work_item_reference FROM idk.gap_receipts');
      expect(receipt).toEqual({ told_founder: false, work_item_reference: null });
    });

    it('when enabled, opens Bananabot’s own item, marks it as its own, and only then lets the question be working', async () => {
      const opened: { title: string; body: string }[] = [];
      const sent: string[] = [];
      const workItems: StewardWorkItemChannel = { async open(item) { opened.push(item); return { reference: 'SYNTHETIC-B3-0001', url: null }; } };
      const notices: StewardNoticeChannel = { async send(notice) { sent.push(notice.text); return { deliveryRef: 'synthetic-notice' }; } };
      configure(w, { deliveryEnabled: true, workItems, notices });
      const { caseId, receipt } = await sendSummary(w);
      const item = await json<{ id: string }>(await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/work-items`,
        { title: 'Synthetic: roster export', body: 'B3 found the export is missing a column.' })));
      await w.handler(asWorker('POST', '/v1/steward/notices', { text: 'Synthetic: B3 asks about a source it cannot read.', caseId }));
      const run = await json<{ result: { delivered: number } }>(await cron('steward.outbox'));
      expect(run.result.delivered).toBe(2);
      expect(opened[0]?.body.endsWith(WORK_ITEM_FOOTER)).toBe(true);
      expect(sent).toEqual(['Synthetic: B3 asks about a source it cannot read.']);
      const working = await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/status`, { status: 'working', triage: 'operational', workItemId: item.id }));
      expect(working.status).toBe(200);
      const mine = await json<{ gaps: { workItem?: { reference: string }; toldFounder?: boolean; status: string }[] }>(
        await w.handler(asPerson(ANA, 'GET', '/v1/me/gaps')));
      expect(mine.gaps[0]).toMatchObject({ status: 'working', workItem: { reference: 'SYNTHETIC-B3-0001' }, toldFounder: true });
      expect(receipt.id).toBeTruthy();
    });

    it('marks an ambiguous delivery uncertain and never opens a second one by guessing', async () => {
      let calls = 0;
      const workItems: StewardWorkItemChannel = { async open() { calls += 1; throw new AmbiguousDeliveryError('synthetic timeout'); } };
      configure(w, { deliveryEnabled: true, workItems });
      const { caseId } = await sendSummary(w);
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/work-items`, { title: 'Synthetic', body: 'Synthetic body.' }));
      await cron('steward.outbox');
      w.now.ms += 24 * 3_600_000;
      await cron('steward.outbox');
      expect(calls).toBe(1);
      expect(await w.db.admin('SELECT state FROM idk.steward_outbox')).toEqual([{ state: 'uncertain' }]);
    });

    it('cancels a queued item about a question that was taken back', async () => {
      let calls = 0;
      const workItems: StewardWorkItemChannel = { async open() { calls += 1; return { reference: 'x', url: null }; } };
      configure(w, { deliveryEnabled: true, workItems });
      const { caseId, receipt } = await sendSummary(w);
      await w.handler(asWorker('POST', `/v1/steward/gaps/${caseId}/work-items`, { title: 'Synthetic', body: 'Synthetic body.' }));
      await w.handler(asPerson(ANA, 'POST', `/v1/me/gaps/${receipt.id}/withdraw`));
      await cron('steward.outbox');
      expect(calls).toBe(0);
      expect(await w.db.admin('SELECT state FROM idk.steward_outbox')).toEqual([{ state: 'cancelled' }]);
    });

    it('caps notices per day', async () => {
      configure(w, { noticesPerDay: 1 });
      expect((await w.handler(asWorker('POST', '/v1/steward/notices', { text: 'Synthetic notice one.' }))).status).toBe(201);
      expect((await w.handler(asWorker('POST', '/v1/steward/notices', { text: 'Synthetic notice two.' }))).status).toBe(429);
    });
  });
});
