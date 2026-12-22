import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ANA, BEN, DRAFT_ARTICLE, OPEN_ARTICLE, OPEN_REVISION, ORIGIN, STAFF_ARTICLE, asPerson, asWorker, json, sharedWorld, reset, type World } from './idk-steward-support.js';

describe('B3 activity', () => {
  let w: World;
  beforeAll(async () => { w = await sharedWorld(); });
  // Row policies compare expiry with the database's own clock; reset sets the test clock to now.
  beforeEach(async () => { await reset(w); });

  let seq = 0;
  function event(overrides: Record<string, unknown> = {}) {
    seq += 1;
    return { eventId: `synthetic-${seq}`, kind: 'verifying', articleId: OPEN_ARTICLE, sequence: seq,
      issuedAt: w.now.ms, expiresAt: w.now.ms + 20_000, ...overrides };
  }
  const emit = (body: unknown) => w.handler(asWorker('POST', '/v1/steward/activity', body));
  const feed = (person: string, after = 0) => w.handler(asPerson(person, 'GET', `/v1/b3/activity?after=${after}`, undefined, null));

  describe('emitting B3 activity', () => {
    it('ends an article\'s older event when a newer one comes, so it does not return once the newer one expires', async () => {
      expect((await emit(event({ kind: 'drafting', expiresAt: w.now.ms + 20_000 }))).status).toBe(201);
      expect((await emit(event({ kind: 'published', revisionId: OPEN_REVISION, expiresAt: w.now.ms + 300 }))).status).toBe(201);
      // The row policy compares expiry with the database's own clock, so real time has to pass.
      await new Promise((done) => setTimeout(done, 400));
      w.now.ms += 400;
      const ana = await json<{ items: unknown[]; idle: boolean }>(await feed(ANA));
      expect(ana).toMatchObject({ items: [], idle: true });
    });

    it('accepts an event once, and treats the same event id again as a duplicate', async () => {
      const body = event();
      expect((await emit(body)).status).toBe(201);
      const again = await emit(body);
      expect(again.status).toBe(200);
      expect(await json(again)).toEqual({ accepted: false, reason: 'duplicate' });
      expect(await w.db.admin('SELECT count(*)::int AS n FROM idk.activity_events')).toEqual([{ n: 1 }]);
    });

    it('takes the article\'s lock before it reads the event or the watermark, even on its first event', async () => {
      // PGlite has one connection, so two events cannot race here: check that the lock comes first.
      const seen: string[] = [];
      const original = w.db.transaction.bind(w.db);
      w.db.transaction = ((scope, work) => original(scope, (tx) => work({
        query: (text: string, values?: readonly unknown[]) => { seen.push(text); return tx.query(text, values); },
      } as typeof tx))) as typeof w.db.transaction;
      try {
        expect((await emit(event())).status).toBe(201);
      } finally {
        w.db.transaction = original;
      }
      const lock = seen.findIndex((t) => t.includes('pg_advisory_xact_lock') && t.includes('idk.activity:'));
      expect(lock).toBeGreaterThanOrEqual(0);
      expect(lock).toBeLessThan(seen.findIndex((t) => t.includes('FROM idk.activity_events')));
      expect(lock).toBeLessThan(seen.findIndex((t) => t.includes('FROM idk.activity_watermarks')));
    });

    it('refuses an older sequence or issue time than the article has seen', async () => {
      const first = event({ sequence: 10 });
      expect((await emit(first)).status).toBe(201);
      expect((await emit(event({ sequence: 9 }))).status).toBe(409);
      expect((await emit(event({ sequence: 11, issuedAt: w.now.ms - 1000, expiresAt: w.now.ms + 10_000 }))).status).toBe(409);
      expect((await emit(event({ sequence: 12 }))).status).toBe(201);
    });

    it('starts the order afresh once the article\'s last event has expired', async () => {
      expect((await emit(event({ sequence: 50, expiresAt: w.now.ms + 1_000 }))).status).toBe(201);
      expect((await emit(event({ sequence: 1 }))).status).toBe(409);
      w.now.ms += 2_000;
      // A new job, or B3 after a restart, counting from 1 again.
      expect((await emit(event({ sequence: 1, issuedAt: w.now.ms, expiresAt: w.now.ms + 10_000 }))).status).toBe(201);
      expect((await emit(event({ sequence: 1, issuedAt: w.now.ms, expiresAt: w.now.ms + 10_000 }))).status).toBe(409);
    });

    it('caps expiry at 30 seconds, and 5 seconds for published', async () => {
      expect((await emit(event({ expiresAt: w.now.ms + 31_000 }))).status).toBe(400);
      expect((await emit(event({ kind: 'published', revisionId: OPEN_REVISION, expiresAt: w.now.ms + 6_000 }))).status).toBe(400);
      expect((await emit(event({ issuedAt: w.now.ms + 60_000, expiresAt: w.now.ms + 70_000 }))).status).toBe(400);
      expect((await emit(event({ issuedAt: w.now.ms - 40_000, expiresAt: w.now.ms - 20_000 }))).status).toBe(400);
    });

    it('allows published only for the revision readers have now', async () => {
      expect((await emit(event({ kind: 'published', expiresAt: w.now.ms + 4_000 }))).status).toBe(409);
      expect((await emit(event({ kind: 'published', articleId: DRAFT_ARTICLE, revisionId: OPEN_REVISION, expiresAt: w.now.ms + 4_000 }))).status).toBe(409);
      expect((await emit(event({ kind: 'published', revisionId: OPEN_REVISION, expiresAt: w.now.ms + 4_000 }))).status).toBe(201);
    });

    it('needs a worker credential with the activity scope', async () => {
      expect((await w.handler(asPerson(ANA, 'POST', '/v1/steward/activity', event()))).status).toBe(401);
      expect((await w.handler(asWorker('POST', '/v1/steward/activity', event(), 'gaps:read'))).status).toBe(403);
    });
  });

  describe('reading B3 activity', () => {
    it('shows a person only kinds and ids of articles they may read, never titles', async () => {
      await emit(event({ articleId: OPEN_ARTICLE, kind: 'reading' }));
      await emit(event({ articleId: STAFF_ARTICLE, kind: 'revising' }));
      const ana = await json<{ items: { articleId: string; kind: string }[]; idle: boolean }>(await feed(ANA));
      expect(ana.items).toEqual([{ articleId: OPEN_ARTICLE, kind: 'reading', issuedAt: w.now.ms, expiresAt: expect.any(Number) }]);
      expect(ana.idle).toBe(false);
      const raw = JSON.stringify(ana);
      expect(raw).not.toContain(STAFF_ARTICLE);
      expect(raw).not.toContain('Synthetic staff-only guide title');
      expect(raw).not.toContain('Synthetic open guide');
      const ben = await json<{ items: { articleId: string }[] }>(await feed(BEN));
      expect(ben.items.map((i) => i.articleId).sort()).toEqual([OPEN_ARTICLE, STAFF_ARTICLE].sort());
    });

    it('is idle when nothing live is readable, whatever is happening elsewhere', async () => {
      await emit(event({ articleId: STAFF_ARTICLE, kind: 'revising' }));
      const ana = await json(await feed(ANA));
      expect(ana).toEqual({ items: [], idle: true, cursor: 0 });
    });

    it('keeps the newest event per article, and moves the cursor only over what this person sees', async () => {
      await emit(event({ kind: 'reading' }));
      w.now.ms += 1000;
      await emit(event({ kind: 'verifying' }));
      const first = await json<{ items: { kind: string }[]; cursor: number }>(await feed(ANA));
      expect(first.items.map((i) => i.kind)).toEqual(['verifying']);
      expect(first.cursor).toBe(w.now.ms);
      w.now.ms += 1000;
      await emit(event({ articleId: STAFF_ARTICLE }));
      // The live event comes back, with its own issue time; the staff-only one moves nothing.
      const next = await json<{ items: { kind: string; issuedAt: number }[]; cursor: number }>(await feed(ANA, first.cursor));
      expect(next.items.map((i) => [i.kind, i.issuedAt])).toEqual([['verifying', first.cursor]]);
      expect(next.cursor).toBe(first.cursor);
    });

    it('still shows an event that arrives after a later-issued one about another article', async () => {
      // B3 stamps its own times: STAFF_ARTICLE's event, issued later, lands first and moves Ben's cursor past OPEN_ARTICLE's.
      await emit(event({ articleId: STAFF_ARTICLE, issuedAt: w.now.ms + 1000, expiresAt: w.now.ms + 20_000 }));
      const first = await json<{ cursor: number }>(await feed(BEN));
      await emit(event({ articleId: OPEN_ARTICLE, kind: 'reading', issuedAt: w.now.ms, expiresAt: w.now.ms + 20_000 }));
      const next = await json<{ items: { articleId: string; kind: string }[]; cursor: number }>(await feed(BEN, first.cursor));
      expect(next.items).toContainEqual(expect.objectContaining({ articleId: OPEN_ARTICLE, kind: 'reading' }));
      expect(next.cursor).toBe(first.cursor);
    });

    it('answers a signed-out request with signed_out and nothing else', async () => {
      const response = await w.handler(new Request(`${ORIGIN}/v1/b3/activity`));
      expect(response.status).toBe(401);
      expect(await json(response)).toEqual({ error: 'signed_out' });
    });
  });
});
