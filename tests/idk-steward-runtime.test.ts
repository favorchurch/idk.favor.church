import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ControlPlaneClient, ControlPlaneError } from '../steward/runtime/client.js';
import { runOnce, type StewardAgent } from '../steward/runtime/loop.js';
import { ANA, OPEN_ARTICLE, OPEN_REVISION, ORIGIN, asPerson, reset, sendSummary, world, type World } from './idk-steward-support.js';

// Each world is a fresh in-process Postgres with every migration applied; allow for a loaded machine.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let w: World;
beforeAll(async () => { w = await world(); });
beforeEach(async () => { await reset(w); });
afterAll(async () => { await w.db.close(); });

/** The runtime client, talking to the real control-plane routes through an in-process fetch. */
const client = (scopes = 'all') => new ControlPlaneClient({
  baseUrl: ORIGIN,
  credential: async () => `worker:${scopes}`,
  fetch: (input, init) => w.handler(new Request(input, init)),
});

describe('Bananabot’s runtime loop, against the control plane', () => {
  it('triages a question, publishes, reports answered, and settles the job with its fence', async () => {
    const { caseId } = await sendSummary(w);
    const seen: string[] = [];
    const agent: StewardAgent = {
      async handle(job, plane) {
        const gap = await plane.readGap(String(job.payload['caseId']));
        seen.push(gap.payload.summary);
        await plane.updateGap(gap.id, { status: 'researching', triage: 'knowledge' });
        const published = await plane.publish({ articleId: OPEN_ARTICLE, baseRevisionId: OPEN_REVISION, title: 'Synthetic open guide',
          summary: '', blocks: [], change: 'updated', note: 'A reader’s question showed something was missing.', sources: [] });
        await plane.updateGap(gap.id, { status: 'answered', articleId: OPEN_ARTICLE, outcome: `Published version ${published.version}.` });
        return { kind: 'done' };
      },
    };
    const summary = await runOnce(client(), agent);
    expect(summary).toEqual({ leased: 1, done: 1, retried: 0, gaveUp: 0, stale: 0, switchedOff: false });
    expect(seen[0]).toContain('Synthetic summary');
    expect(await w.db.admin('SELECT status FROM idk.gap_cases WHERE id = $1', [caseId])).toEqual([{ status: 'answered' }]);
    expect(await w.db.admin(`SELECT state FROM idk.jobs WHERE kind = 'steward.gap'`)).toEqual([{ state: 'done' }]);
  });

  it('finishes quietly when the person takes the question back mid-work', async () => {
    const { receipt } = await sendSummary(w);
    const agent: StewardAgent = {
      async handle(job, plane) {
        await w.handler(asPerson(ANA, 'POST', `/v1/me/gaps/${receipt.id}/withdraw`));
        await plane.updateGap(String(job.payload['caseId']), { status: 'researching', triage: 'knowledge' });
        return { kind: 'done' };
      },
    };
    const summary = await runOnce(client(), agent);
    // The job was cancelled by the withdrawal, so settling it is a stale lease: nothing more is written.
    expect(summary).toMatchObject({ leased: 1, done: 0, stale: 1 });
    expect(await w.db.admin(`SELECT state FROM idk.jobs WHERE kind = 'steward.gap'`)).toEqual([{ state: 'cancelled' }]);
  });

  it('stops on the kill switch without writing', async () => {
    await sendSummary(w);
    await w.db.admin(`INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at)
      VALUES ('steward', true, 'synthetic drill', 'person:synthetic-operator', now())`);
    const agent: StewardAgent = { handle: async () => ({ kind: 'done' }) };
    expect(await runOnce(client(), agent)).toMatchObject({ leased: 0, switchedOff: true });
    expect(await w.db.admin(`SELECT state FROM idk.jobs`)).toEqual([{ state: 'queued' }]);
  });

  it('retries a job whose agent threw, and reports a refusal by its code', async () => {
    await sendSummary(w);
    const agent: StewardAgent = { handle: async () => { throw new Error('synthetic source outage'); } };
    expect(await runOnce(client(), agent)).toMatchObject({ leased: 1, retried: 1 });
    const refused = await client('health:read').lease().catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ControlPlaneError);
    expect((refused as ControlPlaneError).code).toBe('forbidden');
  });
});
