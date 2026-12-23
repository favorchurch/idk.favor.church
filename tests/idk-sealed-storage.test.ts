// Private content is sealed at rest (privacy audit option B, migration 0013). These cases run the
// real service flows over the real migrations and roles, then look at the database the way a
// Supabase administrator would: as the superuser, every row of every table. Synthetic people, text
// and files only; keys are random per run.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import { purgeExpiredAttachments } from '../src/service/idk/attachments/index.js';
import { at, Sealer, unpackEnvelope } from '../src/service/idk/sealing.js';
import { rewrapBatch } from '../src/service/idk/sealing-rewrap.js';
import { createSteward } from '../src/service/idk/steward/index.js';
import { createService } from '../src/service/router.js';
import {
  emptyDatabase,
  harness as makeHarness,
  json,
  readUntil,
  sharedDatabase,
  turn,
  type Harness,
} from './idk-ask-support.js';
import { everythingAnAdministratorSees, freshKey, testCipher } from './idk-sealing-support.js';
import { asPerson, asWorker, BOT, CRON_SECRET, FakePeople, FakePublisher, fakeAuth, MARCO, ORIGIN } from './idk-steward-support.js';

const ANA = 'person:synthetic-ana';
const BEN = 'person:synthetic-ben';
const ARTICLE = '00000000-0000-4000-8000-00000000a001';
const REVISION = '00000000-0000-4000-8000-00000000b001';

// Words that only ever appear in private content. None may reach the database or the store in clear.
const SECRET = {
  title: 'Synthetic zebra title',
  issue: 'The check-in page is broken near the synthetic quokka desk',
  question: 'When does Sunday setup start for the synthetic marmot team?',
  answer: 'Sunday setup starts at seven. Bring your synthetic lanyard.',
  draftOpening: "I've set this up as an issue report",
  draftField: 'The check-in page is broken',
  edited: 'Synthetic narwhal detail typed by Ana',
  fileName: 'synthetic-okapi-notes.txt',
  fileText: 'Synthetic okapi file content, private to Ana.',
  summary: 'Synthetic axolotl summary of what Ana needs',
  operator: 'Synthetic pangolin answer from the operator',
} as const;

let db: PgliteDatabase;
beforeAll(async () => { db = await sharedDatabase(); }, 60_000);
beforeEach(async () => emptyDatabase(db));
afterAll(async () => db.close());

const conversationOf = async (h: Harness, id: string, person = 'ana') =>
  (await json(await h.call(person, 'GET', `/v1/conversations/${id}`))).conversation;

async function seedArticle(h: Harness) {
  await h.db.admin(`INSERT INTO idk.articles (id, slug, category, section, audiences, campuses) VALUES ($1, 'sunday-setup', 'ops', 'ops', idk.expand_audience('signed-in'), ARRAY['MNL','BNE','SEL'])`, [ARTICLE]);
  await h.db.admin(`INSERT INTO idk.revisions (article_id, id, title, schema_version, blocks, author_kind, author_id, created_at)
    VALUES ($1, $2, 'Weekend guide', 1, '[]', 'worker', 'worker:synthetic', now())`, [ARTICLE, REVISION]);
  h.knowledge.hits = [{ articleId: ARTICLE, revisionId: REVISION, slug: 'sunday-setup', title: 'Weekend guide', passage: 'Setup starts at seven.' }];
  h.knowledge.readable.add(REVISION);
}

/** The steward lane over the same database and the same environment key as the ask harness. */
function stewardOver(h: Harness) {
  const steward = createSteward({
    db: h.db, auth: fakeAuth, publisher: new FakePublisher(h.db), people: new FakePeople(), clock: () => h.clock.t,
    cronSecret: CRON_SECRET, sealer: h.sealer,
    config: {
      serviceOrigin: ORIGIN, gapSendsPerDay: 10, gapMaxPayloadBytes: 131_072, chatMessagesPerDay: 5, followUpsPerQuestion: 10,
      operatorAnswersPerDay: 50, deliveryEnabled: false, chatSpaces: [], stewardSubject: BOT, runnerActor: 'runner:steward',
    },
    batches: { 'data.rewrap': async () => ({ ...(await rewrapBatch(h.db, h.cipher)) }) },
  });
  return createService({ environment: 'test', modelMode: 'mock', routes: steward.routes });
}

/** Upload a text file to a conversation and return its id. */
async function upload(h: Harness, conversationId: string, name: string = SECRET.fileName, text: string = SECRET.fileText) {
  const bytes = new TextEncoder().encode(text);
  const reserved = await json(await h.call('ana', 'POST', '/v1/attachments', { conversationId, name, type: 'text/plain', size: bytes.byteLength }));
  expect((await h.call('ana', 'PUT', `/v1/attachments/${reserved.id as string}/content`, bytes)).status).toBe(200);
  return reserved.id as string;
}

/** Every private flow, end to end, as Ana and the operator would use them. */
async function everyFlow(h: Harness) {
  const steward = stewardOver(h);
  await seedArticle(h);
  const created = await json(await h.call('ana', 'POST', '/v1/conversations', { title: SECRET.title }));
  const id = created.conversation.id as string;
  const fileId = await upload(h, id);
  // A message with a file; the model opens a request draft from it.
  await turn(h, id, SECRET.issue, [fileId]);
  h.clock.t += 1000;
  const draft = (await conversationOf(h, id)).artifact;
  expect((await h.call('ana', 'PATCH', `/v1/conversations/${id}/request`, { revision: draft.revision, fields: { details: SECRET.edited } })).status).toBe(200);
  // A question answered from knowledge, streamed.
  const other = (await json(await h.call('ana', 'POST', '/v1/conversations', {}))).conversation.id as string;
  await turn(h, other, SECRET.question);
  // Ana sends a question to Bananabot with her file; the operator answers it.
  h.clock.t += 1000;
  const choice = { shared: 'summary', summary: SECRET.summary, attachmentIds: [fileId] };
  const preview = await json(await steward(asPerson(ANA, 'POST', `/v1/conversations/${id}/gaps/preview`, choice)));
  const sent = await steward(asPerson(ANA, 'POST', `/v1/conversations/${id}/gaps`, { ...choice, digest: preview.digest }));
  expect(sent.status).toBe(201);
  const [kase] = await h.db.admin<{ id: string }>('SELECT id FROM idk.gap_cases');
  const answered = await steward(asPerson(MARCO, 'POST', `/v1/admin/gaps/${kase?.id ?? ''}/answers`, { body: SECRET.operator }));
  expect(answered.status).toBe(201);
  return { id, other, fileId, caseId: kase?.id ?? '', steward };
}

describe('what a database administrator can read', () => {
  it('sees no plaintext for any private column after every normal flow, while the owner reads it all back', async () => {
    const h = await makeHarness({ db });
    const { id, other, fileId, caseId, steward } = await everyFlow(h);

    const dump = await everythingAnAdministratorSees(h.db);
    for (const [what, text] of Object.entries(SECRET)) {
      expect(dump.includes(text), `${what} is readable in the database`).toBe(false);
    }
    // Every plaintext column is empty; every private value is ciphertext under a named key.
    const plaintext = await h.db.admin<{ n: number }>(`SELECT
      (SELECT count(*) FROM idk.conversations WHERE title IS NOT NULL) + (SELECT count(*) FROM idk.messages WHERE body IS NOT NULL OR detail IS NOT NULL)
      + (SELECT count(*) FROM idk.attachments WHERE name IS NOT NULL)
      + (SELECT count(*) FROM idk.request_drafts WHERE title IS NOT NULL OR fields IS NOT NULL OR unknowns IS NOT NULL)
      + (SELECT count(*) FROM idk.gap_receipts WHERE question IS NOT NULL OR shared_files IS NOT NULL)
      + (SELECT count(*) FROM idk.gap_cases WHERE payload IS NOT NULL) + (SELECT count(*) FROM idk.gap_answers WHERE body IS NOT NULL) AS n`);
    expect(Number(plaintext[0]?.n)).toBe(0);
    const unkeyed = await h.db.admin<{ n: number }>(`SELECT
      (SELECT count(*) FROM idk.messages WHERE body_enc IS NULL OR key_id IS NULL)
      + (SELECT count(*) FROM idk.conversations WHERE title_enc IS NULL) + (SELECT count(*) FROM idk.gap_answers WHERE body_enc IS NULL) AS n`);
    expect(Number(unkeyed[0]?.n)).toBe(0);
    // The object store holds ciphertext too.
    for (const { bytes } of h.objects.objects.values()) {
      expect(Buffer.from(bytes).includes(Buffer.from('okapi'))).toBe(false);
    }

    // The owner, through the service, gets every word back.
    const first = await conversationOf(h, id);
    expect(first.title).toBe(SECRET.title);
    expect(first.messages[0]).toMatchObject({ text: SECRET.issue, attachments: [expect.objectContaining({ name: SECRET.fileName })] });
    expect(first.messages[1].text).toContain(SECRET.draftOpening);
    expect(first.artifact.fields.find((f: { key: string }) => f.key === 'details').value).toBe(SECRET.edited);
    expect((await conversationOf(h, other)).messages[1].text).toBe(SECRET.answer);
    const file = await h.call('ana', 'GET', `/v1/attachments/${fileId}`);
    expect(await file.text()).toBe(SECRET.fileText);
    const gaps = await json(await steward(asPerson(ANA, 'GET', '/v1/me/gaps')));
    expect(gaps.gaps[0]).toMatchObject({ question: SECRET.summary, files: [SECRET.fileName] });
    const read = await json(await steward(asPerson(MARCO, 'GET', `/v1/admin/gaps/${caseId}`)));
    expect(read.gap.shared.summary).toBe(SECRET.summary);
    expect(read.answers[0].body).toBe(SECRET.operator);
    const forBananabot = await json(await steward(asWorker('GET', `/v1/steward/gaps/${caseId}`)));
    expect(forBananabot.payload.summary).toBe(SECRET.summary);
    expect(forBananabot.operatorAnswers[0].body).toBe(SECRET.operator);
  });

  it('sees only ciphertext while a reply is still streaming, and each flush is the whole reply sealed again', async () => {
    const h = await makeHarness({ db });
    await seedArticle(h);
    const id = (await json(await h.call('ana', 'POST', '/v1/conversations', {}))).conversation.id as string;
    const release = h.model.holdStreamAfter(2);
    const response = await h.call('ana', 'POST', `/v1/conversations/${id}/turns`, { clientKey: 'client-key-stream-1', text: SECRET.question });
    const first = await readUntil(response, (e) => e.event === 'delta' && (e.data['text'] as string).length > 0);
    const replyId = first.seen[0]?.data['replyId'] as string;
    // Mid-stream: the stored reply opens to exactly what has arrived so far, and is not readable in clear.
    const [row] = await h.db.admin<{ body_enc: Uint8Array }>('SELECT body_enc FROM idk.messages WHERE id = $1', [replyId]);
    const partial = await h.sealer.openText(row?.body_enc, at.messageBody(ANA, id, replyId));
    expect(partial.length).toBeGreaterThan(0);
    expect(SECRET.answer.startsWith(partial)).toBe(true);
    expect((await everythingAnAdministratorSees(h.db)).includes(partial)).toBe(false);
    release();
    await first.rest();
    expect((await conversationOf(h, id)).messages[1].text).toBe(SECRET.answer);
  });
});

describe('a value moved by someone with database access', () => {
  it('is withheld, not shown and not a crash, when copied into another owner\'s row or another record', async () => {
    const h = await makeHarness({ db });
    const ana = (await json(await h.call('ana', 'POST', '/v1/conversations', { title: SECRET.title }))).conversation.id as string;
    await turn(h, ana, SECRET.question);
    const ben = (await json(await h.call('ben', 'POST', '/v1/conversations', { title: 'Ben synthetic title' }))).conversation.id as string;
    await turn(h, ben, 'Ben asks a synthetic question');

    // An administrator copies Ana's title and first message into Ben's rows.
    await h.db.admin(`UPDATE idk.conversations SET title_enc = (SELECT title_enc FROM idk.conversations WHERE id = $1) WHERE id = $2`, [ana, ben]);
    const [anaFirst] = await h.db.admin<{ id: string; body_enc: Uint8Array; detail_enc: Uint8Array }>(
      `SELECT id, body_enc, detail_enc FROM idk.messages WHERE conversation_id = $1 AND role = 'person'`, [ana]);
    await h.db.admin(`UPDATE idk.messages SET body_enc = $2, detail_enc = $3 WHERE conversation_id = $1 AND role = 'person'`,
      [ben, anaFirst?.body_enc, anaFirst?.detail_enc]);
    // Ben's list and conversation withhold the moved title; his own reads never show Ana's words.
    const list = await h.call('ben', 'GET', '/v1/conversations');
    expect(list.status).toBe(200);
    expect((await json(list)).conversations).toEqual([]);
    expect((await h.call('ben', 'GET', `/v1/conversations/${ben}`)).status).toBe(404);
    expect((await h.call('ben', 'GET', `/v1/conversations?q=zebra`)).status).toBe(200);

    // Within Ana's own conversation, a body copied onto another record does not open either.
    const [reply] = await h.db.admin<{ id: string }>(`SELECT id FROM idk.messages WHERE conversation_id = $1 AND role = 'assistant'`, [ana]);
    await h.db.admin('UPDATE idk.messages SET body_enc = $2 WHERE id = $1', [reply?.id, anaFirst?.body_enc]);
    const response = await h.call('ana', 'GET', `/v1/conversations/${ana}`);
    expect(response.status).toBe(200);
    const messages = (await json(response)).conversation.messages as { id: string; text: string }[];
    expect(messages.map((m) => m.id)).toEqual([anaFirst?.id]);
    expect(messages[0]?.text).toBe(SECRET.question);
  });

  it('withholds a question\'s payload moved to another case, and a file swapped for another file', async () => {
    const h = await makeHarness({ db });
    const steward = stewardOver(h);
    const id = (await json(await h.call('ana', 'POST', '/v1/conversations', {}))).conversation.id as string;
    await turn(h, id, SECRET.question);
    const first = await upload(h, id, 'synthetic-first.txt', 'Synthetic first file.');
    const second = await upload(h, id, 'synthetic-second.txt', 'Synthetic second file.');
    for (const summary of ['Synthetic first summary', 'Synthetic second summary']) {
      const choice = { shared: 'summary', summary, attachmentIds: [] };
      const preview = await json(await steward(asPerson(ANA, 'POST', `/v1/conversations/${id}/gaps/preview`, choice)));
      expect((await steward(asPerson(ANA, 'POST', `/v1/conversations/${id}/gaps`, { ...choice, digest: preview.digest }))).status).toBe(201);
    }
    const cases = await h.db.admin<{ id: string; payload_enc: Uint8Array }>('SELECT id, payload_enc FROM idk.gap_cases ORDER BY created_at, id');
    await h.db.admin('UPDATE idk.gap_cases SET payload_enc = $2 WHERE id = $1', [cases[1]?.id, cases[0]?.payload_enc]);
    expect((await steward(asWorker('GET', `/v1/steward/gaps/${cases[1]?.id ?? ''}`))).status).toBe(404);
    expect((await steward(asPerson(MARCO, 'GET', `/v1/admin/gaps/${cases[1]?.id ?? ''}`))).status).toBe(404);
    expect((await steward(asWorker('GET', `/v1/steward/gaps/${cases[0]?.id ?? ''}`))).status).toBe(200);

    // Swap the two stored objects: neither file opens under the other's key.
    const keys = await h.db.admin<{ id: string; object_key: string }>('SELECT id, object_key FROM idk.attachments WHERE id = ANY($1::uuid[])', [[first, second]]);
    const [a, b] = keys.map((k) => h.objects.objects.get(k.object_key));
    h.objects.objects.set(keys[0]?.object_key ?? '', b as never);
    h.objects.objects.set(keys[1]?.object_key ?? '', a as never);
    expect((await h.call('ana', 'GET', `/v1/attachments/${first}`)).status).toBe(404);
    expect((await h.call('ana', 'GET', `/v1/attachments/${second}`)).status).toBe(404);
  });
});

describe('title search over sealed titles', () => {
  it('finds the owner\'s own titles, case-insensitively, and never another person\'s', async () => {
    const h = await makeHarness({ db });
    const mine = (await json(await h.call('ana', 'POST', '/v1/conversations', { title: SECRET.title }))).conversation.id as string;
    await json(await h.call('ana', 'POST', '/v1/conversations', { title: 'Something else entirely' }));
    await json(await h.call('ben', 'POST', '/v1/conversations', { title: 'Ben has a zebra too' }));
    const found = (await json(await h.call('ana', 'GET', '/v1/conversations?q=ZEBRA'))).conversations;
    expect(found.map((c: { id: string }) => c.id)).toEqual([mine]);
    const forBen = (await json(await h.call('ben', 'GET', '/v1/conversations?q=synthetic zebra title'))).conversations;
    expect(forBen).toEqual([]);
  });
});

describe('key rotation', () => {
  it('reads under any configured key, writes under the active one, and rewraps without touching content', async () => {
    const k1 = freshKey();
    const k2 = freshKey();
    const before = await makeHarness({ db, cipher: testCipher({ keys: { 'k-2026a': k1 } }) });
    const { id, fileId } = await everyFlow(before);
    const [message] = await db.admin<{ id: string; body_enc: Uint8Array }>(
      `SELECT id, body_enc FROM idk.messages WHERE conversation_id = $1 AND role = 'person'`, [id]);
    const objectsBefore = new Map([...before.objects.objects].map(([key, value]) => [key, Buffer.from(value.bytes)]));

    // The new key is added and made active; the old one is still listed.
    const during = await makeHarness({ db, cipher: testCipher({ keys: { 'k-2026a': k1, 'k-2026b': k2 }, active: 'k-2026b' }) });
    for (const [key, value] of before.objects.objects) during.objects.objects.set(key, value);
    expect((await conversationOf(during, id)).title).toBe(SECRET.title);
    const fresh = (await json(await during.call('ana', 'POST', '/v1/conversations', { title: 'Synthetic new title' }))).conversation.id as string;
    expect((await db.admin<{ key_id: string }>('SELECT key_id FROM idk.conversations WHERE id = $1', [fresh]))[0]?.key_id).toBe('k-2026b');

    // A key that is not configured any more is refused by name: the old rows are withheld, never guessed at.
    const tooEarly = await makeHarness({ db, cipher: testCipher({ keys: { 'k-2026b': k2 } }) });
    expect((await tooEarly.call('ana', 'GET', `/v1/conversations/${id}`)).status).toBe(404);

    const summary = await rewrapBatch(db, during.cipher, { limit: 1000 });
    expect(summary.rewrapped).toBeGreaterThan(0);
    expect(summary.failed).toBe(0);
    expect(Object.values(summary.remaining).every((n) => n === 0)).toBe(true);
    // Headers changed, bodies did not: content was never decrypted and re-encrypted.
    const [after] = await db.admin<{ body_enc: Uint8Array; key_id: string }>('SELECT body_enc, key_id FROM idk.messages WHERE id = $1', [message?.id]);
    expect(after?.key_id).toBe('k-2026b');
    const old = unpackEnvelope(message?.body_enc ?? new Uint8Array());
    const now = unpackEnvelope(after?.body_enc ?? new Uint8Array());
    expect(Buffer.from(now.body).equals(Buffer.from(old.body))).toBe(true);
    expect(Buffer.from(now.header).equals(Buffer.from(old.header))).toBe(false);
    for (const [key, value] of during.objects.objects) expect(Buffer.from(value.bytes).equals(objectsBefore.get(key) ?? Buffer.alloc(0))).toBe(true);

    // The old key is retired: everything still opens with the new key alone.
    const retired = await makeHarness({ db, cipher: testCipher({ keys: { 'k-2026b': k2 } }) });
    for (const [key, value] of before.objects.objects) retired.objects.objects.set(key, value);
    const read = await conversationOf(retired, id);
    expect(read.title).toBe(SECRET.title);
    expect(read.messages[0].text).toBe(SECRET.issue);
    expect(await (await retired.call('ana', 'GET', `/v1/attachments/${fileId}`)).text()).toBe(SECRET.fileText);
    // Running again finds nothing to do.
    expect((await rewrapBatch(db, retired.cipher)).rewrapped).toBe(0);
  });

  it('counts a tampered row as failed, leaves it as it was, and moves every other row', async () => {
    const k1 = freshKey();
    const before = await makeHarness({ db, cipher: testCipher({ keys: { 'k-2026a': k1 } }) });
    for (const title of ['Synthetic one', 'Synthetic two', 'Synthetic three']) {
      await json(await before.call('ana', 'POST', '/v1/conversations', { title }));
    }
    const rows = await db.admin<{ id: string; title_enc: Uint8Array }>('SELECT id, title_enc FROM idk.conversations ORDER BY owner_id, id');
    // An administrator moves one title onto another conversation.
    await db.admin('UPDATE idk.conversations SET title_enc = $2 WHERE id = $1', [rows[0]?.id, rows[1]?.title_enc]);
    const cipher = testCipher({ keys: { 'k-2026a': k1, 'k-2026b': freshKey() }, active: 'k-2026b' });
    const summary = await rewrapBatch(db, cipher);
    expect(summary).toMatchObject({ rewrapped: 2, failed: 1, remaining: expect.objectContaining({ conversations: 1 }) });
    expect((await db.admin<{ key_id: string }>('SELECT key_id FROM idk.conversations WHERE id = $1', [rows[0]?.id]))[0]?.key_id).toBe('k-2026a');
  });

  it('pages on from where it stopped: each failed row is passed once and counted once', async () => {
    const k1 = freshKey();
    const before = await makeHarness({ db, cipher: testCipher({ keys: { 'k-2026a': k1 } }) });
    for (let i = 0; i < 6; i += 1) await json(await before.call('ana', 'POST', '/v1/conversations', { title: `Synthetic paged ${String(i)}` }));
    const rows = await db.admin<{ id: string; title_enc: Uint8Array }>('SELECT id, title_enc FROM idk.conversations ORDER BY owner_id, id');
    // Two titles moved onto other conversations: the first row and the third.
    await db.admin('UPDATE idk.conversations SET title_enc = $2 WHERE id = $1', [rows[0]?.id, rows[5]?.title_enc]);
    await db.admin('UPDATE idk.conversations SET title_enc = $2 WHERE id = $1', [rows[2]?.id, rows[5]?.title_enc]);
    const cipher = testCipher({ keys: { 'k-2026a': k1, 'k-2026b': freshKey() }, active: 'k-2026b' });

    // Small pages: the first holds both failures, the next starts after them.
    const first = await rewrapBatch(db, cipher, { limit: 3 });
    expect(first).toMatchObject({ rewrapped: 3, failed: 2 });
    const second = await rewrapBatch(db, cipher, { limit: 1000 });
    expect(second).toMatchObject({ rewrapped: 1, failed: 2, remaining: expect.objectContaining({ conversations: 2 }) });
    const left = await db.admin<{ id: string }>(`SELECT id FROM idk.conversations WHERE key_id = 'k-2026a' ORDER BY id`);
    expect(left.map((r) => r.id).sort()).toEqual([rows[0]?.id, rows[2]?.id].sort());
  });

  it('moves only its own environment’s rows on a shared database, and counts the others apart', async () => {
    const elsewhere = await makeHarness({ db, cipher: testCipher({ keys: { 'preview-2026a': freshKey() }, environment: 'preview' }) });
    // More rows from the other environment than one run will try, sorting ahead of ours.
    for (let i = 0; i < 12; i += 1) await json(await elsewhere.call('ana', 'POST', '/v1/conversations', { title: `Synthetic preview ${String(i)}` }));
    const k1 = freshKey();
    const ours = await makeHarness({ db, cipher: testCipher({ keys: { 'k-2026a': k1 } }) });
    const mine = (await json(await ours.call('ben', 'POST', '/v1/conversations', { title: 'Synthetic production title' }))).conversation.id as string;

    const rotated = testCipher({ keys: { 'k-2026a': k1, 'k-2026b': freshKey() }, active: 'k-2026b' });
    const summary = await rewrapBatch(db, rotated, { limit: 5, scanLimit: 5 });
    expect(summary.failed).toBe(0);
    expect(summary.rewrapped).toBeGreaterThan(0);
    expect((await db.admin<{ key_id: string }>('SELECT key_id FROM idk.conversations WHERE id = $1', [mine]))[0]?.key_id).toBe('k-2026b');
    expect(summary.remaining['conversations']).toBe(0);
    expect(summary.elsewhere['conversations']).toBeGreaterThanOrEqual(12);
    const untouched = await db.admin<{ n: number }>(`SELECT count(*)::int AS n FROM idk.conversations WHERE key_id = 'preview-2026a'`);
    expect(untouched[0]?.n).toBeGreaterThanOrEqual(12);
  });

  it('runs as the data.rewrap batch from the internal cron route', async () => {
    const h = await makeHarness({ db });
    await json(await h.call('ana', 'POST', '/v1/conversations', { title: 'Synthetic cron title' }));
    const response = await stewardOver(h)(new Request(`${ORIGIN}/internal/jobs/run?kind=data.rewrap`,
      { method: 'POST', headers: { authorization: `Bearer ${CRON_SECRET}` } }));
    expect(response.status).toBe(200);
    expect((await json(response)).result).toMatchObject({ activeKeyId: h.cipher.activeKeyId, failed: 0 });
  });
});

describe('a file at the end of its 30 days', () => {
  it('has its key destroyed first, so a copy of the object kept anywhere is unreadable even if deletion fails', async () => {
    const h = await makeHarness({ db });
    const id = (await json(await h.call('ana', 'POST', '/v1/conversations', {}))).conversation.id as string;
    const fileId = await upload(h, id);
    const [row] = await db.admin<{ object_key: string; bytes_header: Uint8Array }>(
      'SELECT object_key, bytes_header FROM idk.attachments WHERE id = $1', [fileId]);
    // A backup or cache kept a copy of the stored object.
    const backup = new Uint8Array(h.objects.objects.get(row?.object_key ?? '')?.bytes ?? []);
    expect(await h.sealer.openBytes(row?.bytes_header, backup, at.attachmentBytes(ANA, fileId))).toBeDefined();

    // Thirty days pass; the store is down, so the object itself cannot be deleted yet.
    h.objects.failRemovals = true;
    const result = await purgeExpiredAttachments(db, h.objects, h.clock.t + 31 * 24 * 3600 * 1000);
    expect(result).toEqual({ verified: 0, retry: 1 });
    const [shredded] = await db.admin<{ bytes_header: Uint8Array | null; state: string }>(
      'SELECT bytes_header, state FROM idk.attachments WHERE id = $1', [fileId]);
    expect(shredded).toEqual({ bytes_header: null, state: 'ready' });
    // Nothing the service or anyone with the database holds can open the copy any more.
    await expect(h.sealer.openBytes(shredded?.bytes_header, backup, at.attachmentBytes(ANA, fileId))).rejects.toThrow(/shredded/);
    expect((await h.call('ana', 'GET', `/v1/attachments/${fileId}`)).status).toBe(404);

    // When the store is back, the purge finishes and records the verified cleanup.
    h.objects.failRemovals = false;
    expect(await purgeExpiredAttachments(db, h.objects, h.clock.t + 31 * 24 * 3600 * 1000)).toEqual({ verified: 1, retry: 0 });
    expect((await db.admin<{ state: string }>('SELECT state FROM idk.attachments WHERE id = $1', [fileId]))[0]?.state).toBe('purged');
  });

  it('removes the ciphertext of a deleted conversation\'s messages, drafts and files at once', async () => {
    const h = await makeHarness({ db });
    const id = (await json(await h.call('ana', 'POST', '/v1/conversations', { title: SECRET.title }))).conversation.id as string;
    const fileId = await upload(h, id);
    await turn(h, id, SECRET.issue, [fileId]);
    expect((await h.call('ana', 'DELETE', `/v1/conversations/${id}`)).status).toBe(200);
    expect(await db.admin('SELECT 1 FROM idk.messages WHERE conversation_id = $1', [id])).toEqual([]);
    expect(await db.admin('SELECT 1 FROM idk.request_drafts WHERE conversation_id = $1', [id])).toEqual([]);
    const [kept] = await db.admin<{ bytes_header: Uint8Array | null; title_enc: Uint8Array | null }>(
      `SELECT a.bytes_header, c.title_enc FROM idk.attachments a JOIN idk.conversations c ON c.id = a.conversation_id WHERE a.id = $1`, [fileId]);
    expect(kept).toEqual({ bytes_header: null, title_enc: null });
    expect(h.objects.objects.size).toBe(0);
  });
});

describe('the sealer', () => {
  it('withholds rather than throws on anything it cannot open', async () => {
    const sealer = new Sealer(testCipher());
    const binding = at.conversationTitle(ANA, '00000000-0000-4000-8000-000000000001');
    await expect(sealer.openText(null, binding)).rejects.toThrow(/withheld \(missing\)/);
    await expect(sealer.openText(new Uint8Array([0, 1]), binding)).rejects.toThrow(/withheld/);
    const sealed = await sealer.text('Synthetic', binding);
    await expect(sealer.openText(sealed, { ...binding, ownerId: BEN })).rejects.toThrow(/withheld \(unauthentic\)/);
    await expect(new Sealer(testCipher()).openText(sealed, binding)).rejects.toThrow(/withheld/);
  });
});
