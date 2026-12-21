import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ControlPlaneClient, ControlPlaneError } from '../steward/runtime/client.js';
import { ANA, OPEN_ARTICLE, OPEN_REVISION, ORIGIN, asPerson, reset, sendSummary, sharedWorld, type World } from './idk-steward-support.js';

describe('the control-plane client for Dots', () => {
  let w: World;
  beforeAll(async () => { w = await sharedWorld(); });
  beforeEach(async () => { await reset(w); });

  /** The client, talking to the real control-plane routes through an in-process fetch. */
  const client = (scopes = 'all') => new ControlPlaneClient({
    baseUrl: ORIGIN,
    credential: async () => `worker:${scopes}`,
    fetch: (input, init) => w.handler(new Request(input, init)),
  });

  it('finds a question, publishes, resolves it and follows up, in whatever order its caller chooses', async () => {
    const { caseId } = await sendSummary(w);
    const plane = client();
    w.now.ms += 31_000; // Past the list's settling margin.
    const { cases } = await plane.listGaps({ status: ['received'] });
    expect(cases.map((c) => c.id)).toEqual([caseId]);
    const gap = await plane.readGap(caseId);
    expect(gap.payload.summary).toContain('Synthetic summary');
    await plane.progress(caseId, { status: 'researching', triage: 'knowledge' });
    const published = await plane.publish({ articleId: OPEN_ARTICLE, baseRevisionId: OPEN_REVISION, title: 'Synthetic open guide',
      summary: '', blocks: [], change: 'updated', note: 'A reader’s question showed something was missing.', sources: [] });
    expect(published.version).toBe(2);
    expect(await plane.resolve(caseId, { resolution: 'resolved', articleId: OPEN_ARTICLE }))
      .toMatchObject({ status: 'answered', kept: true });
    expect(await plane.followUp(caseId, { key: 'done', articleId: OPEN_ARTICLE })).toMatchObject({ queued: true });
    expect((await plane.health()).version).toBe(1);
  });

  it('reports refusals by code: a question taken back, a missing scope, the kill switch', async () => {
    const { caseId, receipt } = await sendSummary(w);
    await w.handler(asPerson(ANA, 'POST', `/v1/me/gaps/${receipt.id}/withdraw`));
    const gone = await client().readGap(caseId).catch((error: unknown) => error);
    expect(gone).toBeInstanceOf(ControlPlaneError);
    expect((gone as ControlPlaneError).caseClosed).toBe(true);
    const refused = await client('health:read').listGaps().catch((error: unknown) => error);
    expect((refused as ControlPlaneError).code).toBe('forbidden');
    await w.db.admin(`INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at)
      VALUES ('steward', true, 'synthetic drill', 'person:synthetic-operator', now())`);
    const stopped = await client().chat({ key: 'k', text: 'Synthetic.', recipient: { kind: 'space', space: 'synthetic-tech' } })
      .catch((error: unknown) => error);
    expect((stopped as ControlPlaneError).switchedOff).toBe(true);
  });

  it('registers a source and reads it back', async () => {
    const plane = client();
    await plane.putSource({ id: 'synthetic-sop-list', expectedVersion: null, version: '1', enabled: false,
      audienceKeys: ['signed-in'], campusKeys: [], coversCentral: true, connectorKey: 'synthetic-work-tracker', details: {} });
    expect((await plane.sources()).sources.map((s) => s.id)).toEqual(['synthetic-sop-list']);
  });
});
