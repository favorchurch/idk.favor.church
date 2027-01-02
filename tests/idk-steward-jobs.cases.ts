import { beforeAll, describe, expect, it } from 'vitest';
import { backoffMs, canonicalJson, carriesSharedText, sharedDescription } from '../src/domain/idk/steward.js';
import type { ActorScope } from '../src/ports/idk/database.js';
import { cronRoutes, cronSecretFromEnv, cronSecretMatches, SCHEDULED_JOB_SETTINGS, scheduledJobsFromEnv } from '../src/service/idk/jobs/cron-route.js';
import { JobQueue } from '../src/service/idk/jobs/queue.js';
import { JobRunner, PermanentJobError } from '../src/service/idk/jobs/runner.js';
import { switchedOff } from '../src/service/idk/steward/control-plane.js';
import { createService } from '../src/service/router.js';
import { ANA, CRON_SECRET, ORIGIN, asPerson, asWorker, reset, sharedWorld, type World } from './idk-steward-support.js';

describe('the job queue and cron', () => {
  const runner: ActorScope = { role: 'worker', actorId: 'runner:synthetic', audiences: [] };
  const now = { ms: Date.now() };
  let db: World['db'];
  let queue: JobQueue;

  beforeAll(async () => {
    const w = await sharedWorld();
    await reset(w);
    db = w.db;
    queue = new JobQueue({ clock: () => now.ms, leaseMs: 60_000, backoffBaseMs: 1000 });
  });

  const enqueue = (key: string, kind = 'synthetic.work', maxAttempts = 8) => db.transaction(runner, (tx) =>
    queue.enqueue(tx, { kind, dedupeKey: key, payload: { n: key }, owner: { kind: 'worker', id: 'worker:synthetic' }, maxAttempts }));
  function only<T>(value: T | undefined): T {
    if (value === undefined) throw new Error('expected a lease');
    return value;
  }
  const lease = (kind = 'synthetic.work', holder = 'h1') => db.transaction(runner, (tx) => queue.lease(tx, { kinds: [kind], holder, limit: 10 }));

  describe('the job queue', () => {
    it('deduplicates by kind and key', async () => {
      const first = await enqueue('a');
      const second = await enqueue('a');
      expect(first.created).toBe(true);
      expect(second).toEqual({ id: first.id, created: false });
    });

    it('leases a job to one holder at a time, and again only after its lease expires', async () => {
      const [held] = await lease();
      expect(held).toMatchObject({ fence: 1, attempts: 1, owner: { kind: 'worker', id: 'worker:synthetic' } });
      expect(await lease('synthetic.work', 'h2')).toEqual([]);
      now.ms += 61_000;
      const [again] = await lease('synthetic.work', 'h2');
      expect(again).toMatchObject({ id: held?.id, fence: 2, holder: 'h2' });
      // The first holder's completion and failure both write nothing.
      expect(await db.transaction(runner, (tx) => queue.complete(tx, only(held)))).toBe(false);
      expect(await db.transaction(runner, (tx) => queue.fail(tx, only(held), 'late'))).toBe('stale');
      expect(await db.transaction(runner, (tx) => queue.complete(tx, only(again)))).toBe(true);
    });

    it('backs off exponentially, and dead-letters a job whose attempts are used up', async () => {
      expect([1, 2, 3, 4].map((n) => backoffMs(n, 1000, 5000))).toEqual([1000, 2000, 4000, 5000]);
      await enqueue('b', 'synthetic.flaky', 2);
      const [one] = await lease('synthetic.flaky');
      expect(await db.transaction(runner, (tx) => queue.fail(tx, only(one), 'synthetic'))).toBe('retry');
      expect(await lease('synthetic.flaky')).toEqual([]);
      now.ms += 1000;
      const [two] = await lease('synthetic.flaky');
      expect(two?.attempts).toBe(2);
      expect(await db.transaction(runner, (tx) => queue.fail(tx, only(two), 'synthetic'))).toBe('dead');
      const health = await db.transaction(runner, (tx) => queue.health(tx));
      expect(health.find((row) => row.kind === 'synthetic.flaky')).toMatchObject({ dead: 1, queued: 0 });
    });

    it('dead-letters a job whose runner died on its last attempt', async () => {
      await enqueue('c', 'synthetic.crash', 1);
      await lease('synthetic.crash');
      now.ms += 61_000;
      expect(await lease('synthetic.crash')).toEqual([]);
      const [row] = await db.admin<{ state: string }>(`SELECT state FROM idk.jobs WHERE dedupe_key = 'c'`);
      expect(row?.state).toBe('dead');
    });

    it('forgets the wording of a job that died with its lease, as every other end does', async () => {
      await db.transaction(runner, (tx) => queue.enqueue(tx, {
        kind: 'synthetic.words', dedupeKey: 'w', payload: { text: 'Synthetic words to forget' }, maxAttempts: 1,
        owner: { kind: 'worker', id: 'worker:synthetic' },
      }));
      await lease('synthetic.words');
      now.ms += 61_000;
      expect(await lease('synthetic.words')).toEqual([]);
      const [row] = await db.admin<{ state: string; payload: Record<string, unknown> }>(`SELECT state, payload FROM idk.jobs WHERE dedupe_key = 'w'`);
      expect(row?.state).toBe('dead');
      expect(row?.payload).not.toHaveProperty('text');
      expect(row?.payload).toMatchObject({ textLength: 25 });
    });

    it('hands out a batch in the order its jobs were made, not by their ids', async () => {
      const made: string[] = [];
      for (let i = 0; i < 8; i += 1) {
        await enqueue(`order-${String(i)}`, 'synthetic.order');
        made.push(`order-${String(i)}`);
        now.ms += 10;
      }
      // All due at once, as a batch of follow-ups is.
      await db.admin(`UPDATE idk.jobs SET run_at = to_timestamp(0) WHERE kind = 'synthetic.order'`);
      const leased = await lease('synthetic.order');
      expect(leased.map((j) => j.payload['n'])).toEqual(made);
    });

    it('runs a bounded batch: done, retried and permanent failures', async () => {
      await enqueue('ok', 'synthetic.batch');
      await enqueue('retry', 'synthetic.batch');
      await enqueue('broken', 'synthetic.batch');
      const jobs = new JobRunner({ db, queue, scope: runner }).register('synthetic.batch', async (job) => {
        if (job.payload['n'] === 'retry') throw new Error('synthetic outage');
        if (job.payload['n'] === 'broken') throw new PermanentJobError('synthetic bad input');
      });
      expect(await jobs.runBatch('synthetic.batch', 2)).toMatchObject({ leased: 2 });
      const rest = await jobs.runBatch('synthetic.batch', 10);
      expect(rest.leased).toBe(1);
      const states = await db.admin<{ dedupe_key: string; state: string }>(
        `SELECT dedupe_key, state FROM idk.jobs WHERE kind = 'synthetic.batch' ORDER BY dedupe_key`);
      expect(states).toEqual([{ dedupe_key: 'broken', state: 'dead' }, { dedupe_key: 'ok', state: 'done' }, { dedupe_key: 'retry', state: 'queued' }]);
    });

    it('does not start a job with too little of the batch\'s lease left, so a slow batch never runs one twice', async () => {
      await enqueue('one', 'synthetic.slow');
      await enqueue('two', 'synthetic.slow');
      const worked: unknown[] = [];
      const jobs = new JobRunner({ db, queue, scope: runner }).register('synthetic.slow', async (job) => {
        worked.push(job.payload['n']);
        // Whichever runs first takes 40 of the batch's 60 seconds, leaving too little for the other.
        if (worked.length === 1) now.ms += 40_000;
      });
      const summary = await jobs.runBatch('synthetic.slow', 10);
      expect(summary).toMatchObject({ leased: 2, done: 1, deferred: 1 });
      expect(worked).toHaveLength(1);
      // Once its lease ends it is leased again and runs.
      now.ms += 60_000;
      expect(await jobs.runBatch('synthetic.slow', 10)).toMatchObject({ leased: 1, done: 1, deferred: 0 });
      expect([...worked].sort()).toEqual(['one', 'two']);
    });

    it('leases nothing while the steward switch is engaged, and the jobs keep their attempts', async () => {
      await enqueue('held', 'synthetic.held');
      const worked: unknown[] = [];
      const jobs = new JobRunner({ db, queue, scope: runner, paused: (tx) => switchedOff(tx) })
        .register('synthetic.held', async (job) => { worked.push(job.payload['n']); });
      await db.admin(`INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at) VALUES ('steward', true, 'synthetic', 'test', now())
        ON CONFLICT (name) DO UPDATE SET engaged = true`);
      try {
        expect(await jobs.runBatch('synthetic.held', 10)).toMatchObject({ leased: 0, paused: true });
        expect(worked).toEqual([]);
        expect(await db.admin(`SELECT state, attempts FROM idk.jobs WHERE kind = 'synthetic.held'`)).toEqual([{ state: 'queued', attempts: 0 }]);
      } finally {
        await db.admin(`DELETE FROM idk.kill_switches WHERE name = 'steward'`);
      }
      expect(await jobs.runBatch('synthetic.held', 10)).toMatchObject({ leased: 1, done: 1, paused: false });
      expect(worked).toEqual(['held']);
    });

    it('gives a job set aside for lack of lease its attempt back, so one on its last attempt still runs', async () => {
      await enqueue('first', 'synthetic.last', 1);
      await enqueue('second', 'synthetic.last', 1);
      const worked: unknown[] = [];
      const jobs = new JobRunner({ db, queue, scope: runner }).register('synthetic.last', async (job) => {
        worked.push(job.payload['n']);
        if (worked.length === 1) now.ms += 40_000;
      });
      expect(await jobs.runBatch('synthetic.last', 10)).toMatchObject({ leased: 2, done: 1, deferred: 1 });
      // Due again at once, with its one attempt unspent.
      expect(await jobs.runBatch('synthetic.last', 10)).toMatchObject({ leased: 1, done: 1, deferred: 0 });
      const states = await db.admin<{ dedupe_key: string; state: string }>(
        `SELECT dedupe_key, state FROM idk.jobs WHERE kind = 'synthetic.last' ORDER BY dedupe_key`);
      expect(states).toEqual([{ dedupe_key: 'first', state: 'done' }, { dedupe_key: 'second', state: 'done' }]);
    });

    it('never marks done work failed because its record could not be written, and keeps going', async () => {
      await enqueue('first', 'synthetic.record');
      await enqueue('second', 'synthetic.record');
      const worked: unknown[] = [];
      // A queue whose first completion write fails, as a dropped connection would.
      let failOnce = true;
      class Flaky extends JobQueue {
        override complete(...args: Parameters<JobQueue['complete']>) {
          if (failOnce) {
            failOnce = false;
            return Promise.reject(new Error('synthetic connection lost'));
          }
          return super.complete(...args);
        }
      }
      const flaky = new Flaky({ clock: () => now.ms, leaseMs: 60_000, backoffBaseMs: 1000 });
      const jobs = new JobRunner({ db, queue: flaky, scope: runner }).register('synthetic.record', async (job) => {
        worked.push(job.payload['n']);
      });
      const summary = await jobs.runBatch('synthetic.record', 10);
      expect(summary).toMatchObject({ leased: 2, done: 1, retried: 0, dead: 0, unrecorded: 1 });
      expect(worked).toHaveLength(2);
      const states = await db.admin<{ state: string; last_error: string | null }>(
        `SELECT state, last_error FROM idk.jobs WHERE kind = 'synthetic.record' ORDER BY state`);
      // One done; the other still running under its lease, not failed, so it runs again when the lease ends.
      expect(states.map((row) => row.state).sort()).toEqual(['done', 'running']);
    });

    it('lets a person enqueue and cancel only jobs that carry their own identity', async () => {
      const ana: ActorScope = { role: 'app', actorId: ANA, audiences: ['signed-in'] };
      await expect(db.transaction(ana, (tx) => queue.enqueue(tx, { kind: 'steward.gap', dedupeKey: 'x', payload: { caseId: 'k' },
        owner: { kind: 'person', id: 'person:synthetic-ben' } }))).rejects.toThrow(/row-level security/);
      await db.transaction(ana, (tx) => queue.enqueue(tx, { kind: 'steward.gap', dedupeKey: 'mine', payload: { caseId: 'k1' },
        owner: { kind: 'person', id: ANA } }));
      await db.admin(`INSERT INTO idk.jobs (id, kind, dedupe_key, payload, run_at, owner_kind, owner_id, created_at, updated_at)
        VALUES (gen_random_uuid(), 'steward.gap', 'bens', '{"caseId":"k1"}', now(), 'person', 'person:synthetic-ben', now(), now())`);
      expect(await db.transaction(ana, (tx) => queue.cancelForCase(tx, 'k1'))).toBe(1);
      expect(await db.admin(`SELECT dedupe_key, state FROM idk.jobs WHERE payload->>'caseId' = 'k1' ORDER BY dedupe_key`))
        .toEqual([{ dedupe_key: 'bens', state: 'queued' }, { dedupe_key: 'mine', state: 'cancelled' }]);
    });
  });

  describe('the internal cron route', () => {
    let ran = 0;
    const handler = createService({ environment: 'test', modelMode: 'mock',
      routes: cronRoutes({ secret: CRON_SECRET, batches: { 'synthetic.batch': async () => { ran += 1; return { ok: true }; } } }) });
    const call = (headers: Record<string, string>, kind = 'synthetic.batch') =>
      handler(new Request(`${ORIGIN}/internal/jobs/run?kind=${kind}`, { method: 'POST', headers }));

    it('runs a batch with the cron secret, by name only', async () => {
      const response = await call({ authorization: `Bearer ${CRON_SECRET}` });
      expect(response.status).toBe(200);
      expect(ran).toBe(1);
      expect((await call({ authorization: `Bearer ${CRON_SECRET}` }, 'constructor')).status).toBe(404);
    });

    it('refuses no secret, a wrong secret, a person session and a worker credential', async () => {
      const before = ran;
      expect((await call({})).status).toBe(401);
      expect((await call({ authorization: `Bearer ${CRON_SECRET}x` })).status).toBe(401);
      expect((await handler(asPerson(ANA, 'POST', '/internal/jobs/run?kind=synthetic.batch'))).status).toBe(401);
      expect((await handler(asWorker('POST', '/internal/jobs/run?kind=synthetic.batch'))).status).toBe(401);
      expect(ran).toBe(before);
    });

    it('refuses everything when no secret is configured', async () => {
      const open = createService({ environment: 'test', modelMode: 'mock', routes: cronRoutes({ secret: undefined, batches: {} }) });
      const response = await open(new Request(`${ORIGIN}/internal/jobs/run?kind=x`, { method: 'POST', headers: { authorization: 'Bearer ' } }));
      expect(response.status).toBe(503);
      expect(cronSecretMatches('short', 'short')).toBe(false);
    });

    describe('one setting per scheduled job', () => {
      const SECRET = 's'.repeat(40);
      const scheduled = Object.keys(SCHEDULED_JOB_SETTINGS);
      const counted = () => {
        const runs: string[] = [];
        const batches = Object.fromEntries([...scheduled, 'data.rewrap'].map((kind) => [kind, async () => { runs.push(kind); return { ok: true }; }]));
        return { runs, batches };
      };
      const route = (batches: Record<string, () => Promise<Record<string, unknown>>>, switchedOn?: ReadonlySet<string>) =>
        createService({ environment: 'test', modelMode: 'mock', routes: cronRoutes({ secret: SECRET, batches, ...(switchedOn === undefined ? {} : { switchedOn }) }) });
      const run = (service: (request: Request) => Promise<Response>, kind: string, secret = SECRET) =>
        service(new Request(`${ORIGIN}/internal/jobs/run?kind=${kind}`, { headers: { authorization: `Bearer ${secret}` } }));

      it('names exactly the four jobs vercel.json schedules', () => {
        expect(scheduled.sort()).toEqual(['attachments.purge', 'gap.follow-up', 'sessions.purge', 'steward.outbox']);
      });

      it('starts nothing with the secret alone, and says which setting is off', async () => {
        for (const service of [route(counted().batches), route(counted().batches, new Set())]) {
          for (const kind of scheduled) {
            const response = await run(service, kind);
            expect(response.status).toBe(200);
            expect(await response.json()).toEqual({ kind, ran: false, reason: 'switched_off', setting: SCHEDULED_JOB_SETTINGS[kind] });
          }
        }
        const { runs, batches } = counted();
        const service = route(batches);
        for (const kind of scheduled) await run(service, kind);
        expect(runs).toEqual([]);
      });

      it('runs only the job that is switched on', async () => {
        const { runs, batches } = counted();
        const service = route(batches, scheduledJobsFromEnv({ IDK_JOB_GAP_FOLLOW_UP: 'enabled' }));
        for (const kind of scheduled) await run(service, kind);
        expect(runs).toEqual(['gap.follow-up']);
        expect(await (await run(service, 'gap.follow-up')).json()).toEqual({ kind: 'gap.follow-up', result: { ok: true } });
      });

      it('keeps refusing a call without the secret, whatever is switched on', async () => {
        const { runs, batches } = counted();
        const service = route(batches, new Set(scheduled));
        expect((await run(service, 'attachments.purge', `${SECRET}x`)).status).toBe(401);
        expect((await service(new Request(`${ORIGIN}/internal/jobs/run?kind=attachments.purge`))).status).toBe(401);
        expect(runs).toEqual([]);
      });

      it('leaves a job that is not scheduled, run by hand, as it was', async () => {
        const { runs, batches } = counted();
        expect((await run(route(batches), 'data.rewrap')).status).toBe(200);
        expect(runs).toEqual(['data.rewrap']);
      });

      it('reads a setting as on only when it is exactly enabled; missing or mistyped is off', () => {
        expect([...scheduledJobsFromEnv({})]).toEqual([]);
        for (const value of ['', ' ', 'true', '1', 'on', 'yes', 'enable', 'Enabled', 'ENABLED', 'enabled,', 'disabled']) {
          expect([...scheduledJobsFromEnv({ IDK_JOB_ATTACHMENTS_PURGE: value })], value).toEqual([]);
        }
        // A mistyped name is a setting nobody reads.
        expect([...scheduledJobsFromEnv({ IDK_JOBS_ATTACHMENTS_PURGE: 'enabled', IDK_JOB_ATTACHMENT_PURGE: 'enabled' })]).toEqual([]);
        expect([...scheduledJobsFromEnv({ IDK_JOB_SESSIONS_PURGE: ' enabled ' })]).toEqual(['sessions.purge']);
        expect([...scheduledJobsFromEnv(Object.fromEntries(Object.values(SCHEDULED_JOB_SETTINGS).map((name) => [name, 'enabled'])))].sort())
          .toEqual(scheduled.sort());
      });
    });

    it('takes the secret Vercel Cron sends, CRON_SECRET, and falls back to IDK_CRON_SECRET', () => {
      const vercel = 'v'.repeat(40);
      const ours = 'i'.repeat(40);
      expect(cronSecretFromEnv({ CRON_SECRET: vercel, IDK_CRON_SECRET: ours })).toBe(vercel);
      expect(cronSecretFromEnv({ CRON_SECRET: ` ${vercel} ` })).toBe(vercel);
      expect(cronSecretFromEnv({ CRON_SECRET: '  ', IDK_CRON_SECRET: ours })).toBe(ours);
      expect(cronSecretFromEnv({})).toBeUndefined();
    });
  });

  describe('pure rules', () => {
    it('renders the same payload to the same text whatever the key order', () => {
      expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe(canonicalJson({ a: [{ c: 3, d: 2 }], b: 1 }));
    });

    it('describes what was shared in one sentence', () => {
      expect(sharedDescription('summary', 0, 0)).toBe('You shared a summary you approved, and no files.');
      expect(sharedDescription('conversation', 4, 2)).toBe('You shared this conversation as it stood (4 messages), and 2 files.');
    });

    it('spots pasted shared text, and lets B3’s own words through', () => {
      const shared = ['Synthetic: Ana asked where the north campus weekend volunteer roster is kept these days.'];
      expect(carriesSharedText('FYI: synthetic: ana asked where the north campus weekend volunteer roster is kept', shared)).toBe(true);
      expect(carriesSharedText('A reader could not find the weekend roster. No source B3 can read covers it.', shared)).toBe(false);
    });
  });
});
