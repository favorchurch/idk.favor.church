import { syntheticView } from '../src/testing/idk-view.js';
// Test support for the steward lane. Synthetic people, conversations and articles only.
import { randomUUID } from 'node:crypto';
import { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import type { Audience, Capability, PersonContext, RequestAuthenticator, WorkerContext } from '../src/ports/idk/request-context.js';
import type { KnowledgePublisher, PublishOutcome } from '../src/ports/idk/publisher.js';
import type { ArticleRetirer, PersonAccessDirectory } from '../src/ports/idk/steward-runtime.js';
import { createService } from '../src/service/router.js';
import { createSteward, type StewardDependencies } from '../src/service/idk/steward/index.js';
import { SCHEDULED_JOB_SETTINGS } from '../src/service/idk/jobs/cron-route.js';
import type { StewardConfig } from '../src/service/idk/steward/config.js';
import { STEWARD_SCOPES } from '../src/service/idk/steward/routes.js';
import type { Sealer } from '../src/service/idk/sealing.js';
import { sealedAttachmentName, sealedConversation, sealedMessage, testSealer } from './idk-sealing-support.js';

export const ORIGIN = 'https://idk.example.test';
// Synthetic and built at run time, so it reads as what it is: not a credential.
export const CRON_SECRET = 'synthetic-cron-'.repeat(3);
export const ANA = 'person:synthetic-ana';
export const BEN = 'person:synthetic-ben';
export const BOT = 'worker:synthetic-bananabot';
export const MARCO = 'person:synthetic-marco';

export const OPEN_ARTICLE = '00000000-0000-4000-8000-00000000a001';
export const STAFF_ARTICLE = '00000000-0000-4000-8000-00000000a002';
export const DRAFT_ARTICLE = '00000000-0000-4000-8000-00000000a003';
export const OPEN_REVISION = '00000000-0000-4000-8000-00000000b001';
export const STAFF_REVISION = '00000000-0000-4000-8000-00000000b002';
export const DRAFT_REVISION = '00000000-0000-4000-8000-00000000b003';
export const ANA_CONVERSATION = '00000000-0000-4000-8000-0000000000c1';
export const BEN_CONVERSATION = '00000000-0000-4000-8000-0000000000c2';
export const ANA_FILE_TICKED = '00000000-0000-4000-8000-0000000000f1';
export const ANA_FILE_UNTICKED = '00000000-0000-4000-8000-0000000000f2';
export const ANA_FILE_EXPIRED = '00000000-0000-4000-8000-0000000000f3';
export const BEN_FILE = '00000000-0000-4000-8000-0000000000f4';

export const ANA_QUESTION = 'Synthetic: where do I find the weekend volunteer roster for the north campus?';
export const ANA_PRIVATE = 'Synthetic private detail that Ana never chose to share with anyone at all, ever.';

const PEOPLE: Record<string, { name: string; audiences: Audience[]; capabilities: Capability[] }> = {
  [ANA]: { name: 'Ana Synthetic', audiences: ['signed-in'], capabilities: ['read-signed-in', 'ask'] },
  [BEN]: { name: 'Ben Synthetic', audiences: ['signed-in', 'leaders', 'staff'], capabilities: ['read-signed-in', 'read-leaders', 'read-staff', 'ask'] },
  // An operator: the only capability that opens the admin view of questions sent to B3.
  [MARCO]: { name: 'Marco Synthetic', audiences: ['signed-in', 'leaders', 'staff'],
    capabilities: ['read-signed-in', 'read-leaders', 'read-staff', 'operate'] },
};

/** Person sessions come from `x-test-person`; worker credentials from `authorization: Bearer worker:<scopes>`. */
export const fakeAuth: RequestAuthenticator = {
  async person(request) {
    const id = request.headers.get('x-test-person');
    const known = id === null ? undefined : PEOPLE[id];
    if (id === null || known === undefined) return null;
    const context: PersonContext = {
      kind: 'person', principal: { kind: 'person', id }, displayName: known.name, firstName: known.name.split(' ')[0] ?? '',
      capabilities: new Set(known.capabilities), audiences: known.audiences, knowledge: syntheticView(known.audiences),
    };
    return context;
  },
  async worker(request) {
    const match = /^Bearer worker:(.*)$/.exec(request.headers.get('authorization') ?? '');
    if (match === null) return null;
    const scopes = match[1] === 'all' ? Object.values(STEWARD_SCOPES) : (match[1] ?? '').split(',').filter(Boolean);
    const context: WorkerContext = { kind: 'worker', principal: { kind: 'worker', id: BOT }, scopes: new Set(scopes) };
    return context;
  },
};

export class FakePeople implements PersonAccessDirectory {
  unknown = new Set<string>();
  async knowledgeOf(personId: string) {
    const tiers = await this.audiencesOf(personId);
    return tiers === null ? null : syntheticView(tiers);
  }
  async audiencesOf(personId: string) {
    if (this.unknown.has(personId)) return null;
    return PEOPLE[personId]?.audiences ?? [];
  }
}

/** Stands in for the knowledge lane's publisher: writes a new revision and moves the pointer. */
export class FakePublisher implements KnowledgePublisher {
  calls: string[] = [];
  constructor(private readonly db: PgliteDatabase) {}
  async publish(input: Parameters<KnowledgePublisher['publish']>[0]): Promise<PublishOutcome> {
    this.calls.push(`publish:${input.articleId}:${input.actor.kind}`);
    const [article] = await this.db.admin<{ published_revision_id: string | null; current_version: number }>(
      'SELECT published_revision_id, current_version FROM idk.articles WHERE id = $1', [input.articleId]);
    if (article === undefined) return { ok: false, reason: 'not-found', detail: [] };
    if (article.published_revision_id !== input.baseRevisionId) return { ok: false, reason: 'stale', detail: ['moved on'] };
    const id = randomUUID();
    const version = article.current_version + 1;
    await this.db.admin(`INSERT INTO idk.revisions (article_id, id, title, schema_version, blocks, author_kind, author_id, created_at, version)
      VALUES ($1, $2, $3, 1, $4::jsonb, $5, $6, now(), $7)`,
    [input.articleId, id, input.title, JSON.stringify(input.blocks), input.actor.kind, input.actor.id, version]);
    await this.db.admin('UPDATE idk.articles SET published_revision_id = $2, current_version = $3 WHERE id = $1', [input.articleId, id, version]);
    return { ok: true, revisionId: id, version };
  }
  async rollback(input: Parameters<KnowledgePublisher['rollback']>[0]): Promise<PublishOutcome> {
    this.calls.push(`rollback:${input.articleId}`);
    return { ok: false, reason: 'stale', detail: [] };
  }
  async deprecate(input: Parameters<ArticleRetirer['deprecate']>[0]): Promise<PublishOutcome> {
    this.calls.push(`deprecate:${input.articleId}:${input.worker.id}`);
    return { ok: false, reason: 'stale', detail: ['synthetic'] };
  }
}

export interface World {
  db: PgliteDatabase;
  now: { ms: number };
  clock: () => number;
  people: FakePeople;
  publisher: FakePublisher;
  steward: ReturnType<typeof createSteward>;
  handler: (request: Request) => Promise<Response>;
  /** This run's environment key, as the service holds it. */
  sealer: Sealer;
}

export async function seed(db: PgliteDatabase, nowMs: number, sealer: Sealer): Promise<void> {
  const created = new Date(nowMs - 3_600_000).toISOString();
  const expires = new Date(nowMs - 3_600_000 + 720 * 3_600_000).toISOString();
  const longAgo = new Date(nowMs - 40 * 86_400_000).toISOString();
  const expiredAt = new Date(nowMs - 40 * 86_400_000 + 720 * 3_600_000).toISOString();
  await db.admin(`INSERT INTO idk.taxonomy_nodes (id, kind, name) VALUES ('tech', 'category', 'Tech')`);
  await db.admin(`INSERT INTO idk.articles (id, slug, category, section, node_id, audiences, campuses) VALUES
    ($1, 'synthetic-open-guide', 'tech', 'tech', 'tech', idk.expand_audience('signed-in'), ARRAY['MNL','BNE','SEL']),
    ($2, 'synthetic-staff-guide', 'tech', 'tech', 'tech', idk.expand_audience('staff'), ARRAY['MNL','BNE','SEL']),
    ($3, 'synthetic-draft-guide', 'tech', 'tech', 'tech', idk.expand_audience('signed-in'), ARRAY['MNL','BNE','SEL'])`, [OPEN_ARTICLE, STAFF_ARTICLE, DRAFT_ARTICLE]);
  await db.admin(`INSERT INTO idk.revisions (article_id, id, title, schema_version, blocks, author_kind, author_id, created_at) VALUES
    ($1, $4, 'Synthetic open guide', 1, '[]', 'worker', 'worker:synthetic-bananabot', now()),
    ($2, $5, 'Synthetic staff-only guide title', 1, '[]', 'worker', 'worker:synthetic-bananabot', now()),
    ($3, $6, 'Synthetic draft', 1, '[]', 'worker', 'worker:synthetic-bananabot', now())`,
  [OPEN_ARTICLE, STAFF_ARTICLE, DRAFT_ARTICLE, OPEN_REVISION, STAFF_REVISION, DRAFT_REVISION]);
  await db.admin(`UPDATE idk.revisions r SET campuses = a.campuses, audiences = a.audiences FROM idk.articles a WHERE a.id = r.article_id`);
  await db.admin(`UPDATE idk.articles SET published_revision_id = CASE id WHEN $1::uuid THEN $3::uuid ELSE $4::uuid END,
    current_version = 1 WHERE id IN ($1, $2)`, [OPEN_ARTICLE, STAFF_ARTICLE, OPEN_REVISION, STAFF_REVISION]);
  await sealedConversation(db, sealer, ANA, ANA_CONVERSATION, 'Ana asks', created);
  await sealedConversation(db, sealer, BEN, BEN_CONVERSATION, 'Ben asks', created);
  const message = (owner: string, conversation: string, role: 'person' | 'assistant', body: string, offsetMs: number) =>
    sealedMessage(db, sealer, { owner, conversation, id: randomUUID(), role, body, sentAt: new Date(nowMs - 3_000_000 + offsetMs).toISOString() });
  await message(ANA, ANA_CONVERSATION, 'person', ANA_PRIVATE, 0);
  await message(ANA, ANA_CONVERSATION, 'assistant', 'Synthetic: idk has no article that answers that.', 1000);
  await message(ANA, ANA_CONVERSATION, 'person', ANA_QUESTION, 2000);
  await message(ANA, ANA_CONVERSATION, 'assistant', 'Synthetic: idk. I could not find an article that answers that.', 3000);
  await message(BEN, BEN_CONVERSATION, 'person', 'Synthetic: Ben asks something else entirely, about badges.', 0);
  await db.admin(`INSERT INTO idk.attachments (id, owner_id, conversation_id, object_key, media_type, size_bytes, created_at,
      expires_at, state, name_enc, key_id, kind) VALUES
    ($1, $5, $6, 'synthetic/f1', 'image/png', 1200, $8::timestamptz, $9::timestamptz, 'ready', $13, $17, 'image'),
    ($2, $5, $6, 'synthetic/f2', 'application/pdf', 3400, $8::timestamptz, $9::timestamptz, 'ready', $14, $17, 'file'),
    ($3, $5, $6, 'synthetic/f3', 'image/png', 500, $10::timestamptz, $11::timestamptz, 'ready', $15, $17, 'image'),
    ($4, $7, $12, 'synthetic/f4', 'image/png', 500, $8::timestamptz, $9::timestamptz, 'ready', $16, $17, 'image')`,
  [ANA_FILE_TICKED, ANA_FILE_UNTICKED, ANA_FILE_EXPIRED, BEN_FILE, ANA, ANA_CONVERSATION, BEN, created, expires, longAgo, expiredAt,
    BEN_CONVERSATION, await sealedAttachmentName(sealer, ANA, ANA_FILE_TICKED, 'synthetic-roster.png'),
    await sealedAttachmentName(sealer, ANA, ANA_FILE_UNTICKED, 'synthetic-private.pdf'),
    await sealedAttachmentName(sealer, ANA, ANA_FILE_EXPIRED, 'synthetic-old.png'),
    await sealedAttachmentName(sealer, BEN, BEN_FILE, 'synthetic-ben.png'), sealer.keyId]);
}

type Overrides = Partial<StewardConfig> & Partial<Pick<StewardDependencies, 'chat' | 'objects' | 'scanner' | 'savedAnswers'>>;

/** Builds the steward lane over `w.db` with these settings. Cheap: no new database. */
export function configure(w: World, overrides: Overrides = {}): void {
  const { chat, objects, scanner, savedAnswers, ...config } = overrides;
  w.steward = createSteward({
    db: w.db, auth: fakeAuth, publisher: w.publisher, people: w.people, clock: w.clock, cronSecret: CRON_SECRET, cronJobs: new Set(Object.keys(SCHEDULED_JOB_SETTINGS)), sealer: w.sealer,
    config: {
      serviceOrigin: ORIGIN, gapSendsPerDay: 10, gapMaxPayloadBytes: 131_072, chatMessagesPerDay: 5,
      followUpsPerQuestion: 10, operatorAnswersPerDay: 50, deliveryEnabled: false, chatSpaces: ['synthetic-tech'],
      stewardSubject: BOT, runnerActor: 'runner:steward', ...config,
    },
    ...(chat !== undefined ? { chat } : {}),
    ...(objects !== undefined ? { objects } : {}),
    ...(scanner !== undefined ? { scanner } : {}),
    ...(savedAnswers !== undefined ? { savedAnswers } : {}),
  });
  w.handler = createService({ environment: 'test', modelMode: 'mock', routes: w.steward.routes });
}

/** One in-process database per test file; `reset` empties and reseeds it between tests. */
export async function world(overrides: Overrides = {}): Promise<World> {
  const db = await PgliteDatabase.create();
  const now = { ms: Date.now() };
  const sealer = testSealer();
  await seed(db, now.ms, sealer);
  const w = { db, now, clock: () => now.ms, people: new FakePeople(), publisher: new FakePublisher(db), sealer } as World;
  configure(w, overrides);
  return w;
}

let shared: Promise<World> | null = null;

/**
 * The one database every steward case file in this worker uses. The suite creates one in-process
 * Postgres for all of them, not one per file, so it stays fast and does not starve other files.
 */
export function sharedWorld(): Promise<World> {
  shared ??= world();
  return shared;
}

export async function reset(w: World, overrides: Overrides = {}): Promise<void> {
  const tables = await w.db.admin<{ name: string }>(
    `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables WHERE schemaname = 'idk'`);
  await w.db.admin(`TRUNCATE ${tables.map((t) => t.name).join(', ')} RESTART IDENTITY CASCADE`);
  w.now.ms = Date.now();
  await seed(w.db, w.now.ms, w.sealer);
  w.people.unknown.clear();
  w.publisher.calls = [];
  configure(w, overrides);
}

export function asPerson(person: string, method: string, path: string, body?: unknown, origin: string | null = ORIGIN): Request {
  const headers: Record<string, string> = { 'x-test-person': person };
  if (origin !== null) headers['origin'] = origin;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return new Request(`${ORIGIN}${path}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
}

export function asWorker(method: string, path: string, body?: unknown, scopes = 'all'): Request {
  const headers: Record<string, string> = { authorization: `Bearer worker:${scopes}` };
  if (body !== undefined) headers['content-type'] = 'application/json';
  return new Request(`${ORIGIN}${path}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
}

export async function json<T = Record<string, unknown>>(response: Response): Promise<T> {
  return await response.json() as T;
}

/** Ana previews and sends a summary with one ticked file. Returns the receipt and the case id. */
export async function sendSummary(w: World, summary = 'Synthetic summary: Ana needs the weekend roster location.',
  attachmentIds: string[] = [ANA_FILE_TICKED]) {
  const choice = { shared: 'summary', summary, attachmentIds };
  const preview = await json<{ digest: string }>(await w.handler(asPerson(ANA, 'POST', `/v1/conversations/${ANA_CONVERSATION}/gaps/preview`, choice)));
  const sent = await w.handler(asPerson(ANA, 'POST', `/v1/conversations/${ANA_CONVERSATION}/gaps`, { ...choice, digest: preview.digest }));
  const { receipt } = await json<{ receipt: { id: string; status: string } }>(sent);
  const [row] = await w.db.admin<{ id: string }>('SELECT id FROM idk.gap_cases WHERE receipt_id = $1', [receipt.id]);
  // Later writes sort after the send.
  w.now.ms += 1000;
  return { receipt, caseId: row?.id ?? '', digest: preview.digest };
}
