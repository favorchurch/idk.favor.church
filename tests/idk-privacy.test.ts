// Two protection modes for Ask, and the traced read (migration 0018, founder decision 2026-12-10).
// The real service flows over the real migrations and roles, a scripted mock model, synthetic
// people and words. A software passkey stands in for the person's; its keys are made per run.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import { ANSWER_PURPOSE } from '../src/service/idk/ask/prompts.js';
import { DRAFT_PURPOSE } from '../src/service/ask-rock/prompts.js';
import { OPEN_CHALLENGES } from '../src/service/idk/privacy/device-keys.js';
import { TRACED_READS_PER_DAY } from '../src/service/idk/privacy/traced-read.js';
import { createService } from '../src/service/router.js';
import { createSteward } from '../src/service/idk/steward/index.js';
import {
  clientKey as turnKey,
  emptyDatabase,
  harness as makeHarness,
  PEOPLE,
  json,
  readSse,
  readUntil,
  sharedDatabase,
  turn,
  type Harness,
} from './idk-ask-support.js';
import { clientKey, clientSeal, FakePasskey } from './idk-privacy-support.js';
import { everythingAnAdministratorSees } from './idk-sealing-support.js';
import { asPerson, BOT, CRON_SECRET, FakePeople, FakePublisher, fakeAuth, ORIGIN as STEWARD_ORIGIN } from './idk-steward-support.js';

const ANA = 'person:synthetic-ana';
const ARTICLE = '00000000-0000-4000-8000-00000000a001';
const REVISION = '00000000-0000-4000-8000-00000000b001';

// Words that only ever appear in Ana's device-protected conversation.
const SECRET = {
  question: 'When does Sunday setup start for the synthetic wombat team?',
  earlier: 'Earlier I mentioned the synthetic capybara rota',
  issue: 'The synthetic ibex check-in page is broken',
  title: 'Synthetic tapir title',
  shared: 'Synthetic jerboa words shared with B3',
} as const;

let db: PgliteDatabase;
beforeAll(async () => { db = await sharedDatabase(); }, 60_000);
beforeEach(async () => emptyDatabase(db));
afterAll(async () => db.close());

/** Turn device protection on for Ana with a software passkey. Returns the passkey and its device key id. */
async function enrol(h: Harness, person = 'ana') {
  const passkey = new FakePasskey();
  const challenge = await json(await h.call(person, 'POST', '/v1/me/device-keys/challenge', { purpose: 'register' }));
  const registered = await h.call(person, 'POST', '/v1/me/device-keys', { challengeId: challenge.challengeId, ...passkey.register(challenge.challenge) });
  expect(registered.status).toBe(201);
  return { passkey, deviceKeyId: (await json(registered)).deviceKey.id as string };
}

async function deviceConversation(h: Harness, deviceKeyId: string, sealedTitle?: string): Promise<string> {
  const created = await h.call('ana', 'POST', '/v1/conversations', { protection: 'device', deviceKeyId, ...(sealedTitle === undefined ? {} : { sealedTitle }) });
  expect(created.status).toBe(201);
  return (await json(created)).conversation.id as string;
}

const deviceTurn = async (h: Harness, id: string, text: string, context: { from: 'you' | 'idk'; text: string }[] = []) =>
  readSse(await h.call('ana', 'POST', `/v1/conversations/${id}/turns`, { clientKey: turnKey(), text, context }));

const conversationOf = async (h: Harness, id: string, person = 'ana') => (await json(await h.call(person, 'GET', `/v1/conversations/${id}`))).conversation;

async function seedArticle(h: Harness) {
  await h.db.admin(`INSERT INTO idk.articles (id, slug, category, section, audiences, campuses) VALUES ($1, 'sunday-setup', 'ops', 'ops', idk.expand_audience('signed-in'), ARRAY['MNL','BNE','SEL'])`, [ARTICLE]);
  await h.db.admin(`INSERT INTO idk.revisions (article_id, id, title, schema_version, blocks, author_kind, author_id, created_at)
    VALUES ($1, $2, 'Weekend guide', 1, '[]', 'worker', 'worker:synthetic', now())`, [ARTICLE, REVISION]);
  h.knowledge.hits = [{ articleId: ARTICLE, revisionId: REVISION, slug: 'sunday-setup', title: 'Weekend guide', passage: 'Setup starts at seven.' }];
  h.knowledge.readable.add(REVISION);
}

function stewardOver(h: Harness) {
  const steward = createSteward({
    db: h.db, auth: fakeAuth, publisher: new FakePublisher(h.db), people: new FakePeople(), clock: () => h.clock.t,
    cronSecret: CRON_SECRET, sealer: h.sealer,
    config: {
      serviceOrigin: STEWARD_ORIGIN, gapSendsPerDay: 10, gapMaxPayloadBytes: 131_072, chatMessagesPerDay: 5, followUpsPerQuestion: 10,
      operatorAnswersPerDay: 50, deliveryEnabled: false, chatSpaces: [], stewardSubject: BOT, runnerActor: 'runner:steward',
    },
  });
  return createService({ environment: 'test', modelMode: 'mock', routes: steward.routes });
}

// ------------------------------------------------------------------ device protection

describe('device protection: the service keeps nothing it can read', () => {
  it('stores only the browser’s ciphertext after a turn, while the model got the context in memory', async () => {
    const h = await makeHarness({ db });
    await seedArticle(h);
    const { deviceKeyId } = await enrol(h);
    const key = await clientKey();
    const id = await deviceConversation(h, deviceKeyId, await clientSeal(SECRET.title, key));

    const events = await deviceTurn(h, id, SECRET.question, [{ from: 'you', text: SECRET.earlier }]);
    const message = events.find((e) => e.event === 'message')?.data as { messageId: string; replyId: string };
    const streamed = events.filter((e) => e.event === 'delta').map((e) => e.data.text).join('');
    expect(streamed).toBe('Sunday setup starts at seven. Bring your synthetic lanyard.');
    expect(events.at(-1)).toMatchObject({ event: 'done', data: { status: 'complete' } });

    // The model was given the history the browser chose, and the question, for this turn only.
    const asked = h.model.calledWith(ANSWER_PURPOSE)[0];
    const words = (asked?.input ?? []).map((part) => part.text).join(' ');
    expect(words).toContain(SECRET.earlier);
    expect(words).toContain(SECRET.question);

    // Mid-turn and after, nothing readable is written. The browser seals both and hands them back.
    const sealedYou = await clientSeal(SECRET.question, key);
    const sealedReply = await clientSeal(streamed, key);
    const put = await h.call('ana', 'PUT', `/v1/conversations/${id}/sealed`, {
      messages: [{ id: message.messageId, sealed: sealedYou }, { id: message.replyId, sealed: sealedReply }],
    });
    expect(put.status).toBe(200);

    const dump = await everythingAnAdministratorSees(h.db);
    for (const [what, text] of Object.entries({ ...SECRET, reply: 'synthetic lanyard' })) {
      expect(dump.includes(text), `${what} is readable in the database`).toBe(false);
    }
    const rows = await h.db.admin<{ body_enc: unknown; detail_enc: unknown; key_id: unknown; device: boolean; client_sealed: Uint8Array | null }>(
      'SELECT body_enc, detail_enc, key_id, device, client_sealed FROM idk.messages WHERE conversation_id = $1 ORDER BY sent_at', [id]);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).toMatchObject({ body_enc: null, detail_enc: null, key_id: null, device: true });
    }
    expect(Buffer.from(rows[0]?.client_sealed ?? []).toString('base64')).toBe(sealedYou);
    const [conversation] = await h.db.admin<{ title_enc: unknown; key_id: unknown; protection: string }>(
      'SELECT title_enc, key_id, protection FROM idk.conversations WHERE id = $1', [id]);
    expect(conversation).toMatchObject({ title_enc: null, key_id: null, protection: 'device' });

    // Back through the service: exactly the browser's ciphertext, and no words.
    const read = await conversationOf(h, id);
    expect(read).toMatchObject({ protection: 'device', deviceKeyId, title: '' });
    expect(read.messages.map((m: { text: string; sealed: string }) => [m.text, m.sealed])).toEqual([['', sealedYou], ['', sealedReply]]);
    // Saved-answer provenance stays clear, so a permission recheck still works.
    const deps = await h.db.admin('SELECT article_id, revision_id FROM idk.saved_reply_dependencies WHERE conversation_id = $1', [id]);
    expect(deps).toEqual([{ article_id: ARTICLE, revision_id: REVISION }]);
  });

  it('refuses a server-sealed value in a device conversation, from every role, the superuser included', async () => {
    const h = await makeHarness({ db });
    const { deviceKeyId } = await enrol(h);
    const id = await deviceConversation(h, deviceKeyId);
    await expect(h.db.admin(`INSERT INTO idk.messages (owner_id, conversation_id, id, role, body_enc, detail_enc, key_id, sent_at)
      VALUES ($1, $2, gen_random_uuid(), 'person', '\\x01', '\\x01', 'test-2026a', now())`, [ANA, id])).rejects.toThrow(/message_device_shape/);
    await expect(h.db.admin(`UPDATE idk.conversations SET title_enc = '\\x01', key_id = 'test-2026a' WHERE id = $1`, [id]))
      .rejects.toThrow(/conversation_protection_shape/);
    // The mode is fixed at the start, both ways.
    await expect(h.db.admin(`UPDATE idk.conversations SET protection = 'standard', device_key_id = NULL WHERE id = $1`, [id]))
      .rejects.toThrow(/protection is fixed/);
    await expect(h.db.admin(`INSERT INTO idk.attachments (id, owner_id, conversation_id, object_key, media_type, size_bytes, created_at, expires_at, state)
      VALUES (gen_random_uuid(), $1, $2, 'attachments/x', 'text/plain', 1, now(), now() + interval '720 hours', 'pending')`, [ANA, id]))
      .rejects.toThrow(/takes no files/);
  });

  it('has no path that opens device content: the owner, the operator and the database get ciphertext or nothing', async () => {
    const h = await makeHarness({ db });
    const { deviceKeyId } = await enrol(h);
    const key = await clientKey();
    const id = await deviceConversation(h, deviceKeyId, await clientSeal(SECRET.title, key));
    await deviceTurn(h, id, SECRET.question);
    // The operator's traced read is refused for a device conversation, and the attempt is still traced.
    const operator = await h.call('ben', 'POST', `/v1/admin/conversations/${encodeURIComponent(ANA)}/${id}/read`, { reason: 'Synthetic safeguarding check of this conversation' });
    expect(operator.status).toBe(409);
    const refused = await json(operator);
    expect(refused.error).toBe('device_protected');
    expect(JSON.stringify(refused)).not.toContain('synthetic');
    const log = await json(await h.call('ana', 'GET', '/v1/me/privacy'));
    expect(log.accessLog).toEqual([expect.objectContaining({ conversationId: id, outcome: 'device-locked' })]);
    // The service keeps no key for device content: the environment key opens nothing in it.
    const [row] = await h.db.admin<{ title_client: Uint8Array }>('SELECT title_client FROM idk.conversations WHERE id = $1', [id]);
    await expect(h.sealer.openText(row?.title_client, { table: 'conversations', column: 'title', ownerId: ANA, recordId: id })).rejects.toThrow();
  });

  it('stops and retries a device reply by its id, with the history coming from the browser again', async () => {
    const h = await makeHarness({ db });
    await seedArticle(h);
    const { deviceKeyId } = await enrol(h);
    const id = await deviceConversation(h, deviceKeyId);
    const release = h.model.holdStreamAfter(1);
    const response = await h.call('ana', 'POST', `/v1/conversations/${id}/turns`, { clientKey: turnKey(), text: SECRET.question, context: [] });
    const partial = await readUntil(response, (e) => e.event === 'delta');
    const replyId = partial.seen.find((e) => e.event === 'message')?.data.replyId as string;
    expect((await h.call('ana', 'POST', `/v1/conversations/${id}/turns/${replyId}/stop`)).status).toBe(200);
    release();
    const rest = await partial.rest();
    expect(rest.at(-1)).toMatchObject({ event: 'done', data: { status: 'stopped' } });
    const [stopped] = await h.db.admin<{ status: string; body_enc: unknown }>('SELECT status, body_enc FROM idk.messages WHERE id = $1', [replyId]);
    expect(stopped).toEqual({ status: 'stopped', body_enc: null });

    // A device retry needs the question and the history; a standard-shaped retry is refused.
    expect((await h.call('ana', 'POST', `/v1/conversations/${id}/turns/${replyId}/retry`, {})).status).toBe(400);
    const retried = await readSse(await h.call('ana', 'POST', `/v1/conversations/${id}/turns/${replyId}/retry`,
      { text: SECRET.question, context: [{ from: 'you', text: SECRET.earlier }] }));
    expect(retried.find((e) => e.event === 'message')?.data.replyId).toBe(replyId);
    expect(retried.at(-1)).toMatchObject({ event: 'done', data: { status: 'complete' } });
    expect(h.model.calledWith(ANSWER_PURPOSE).at(-1)?.input.map((p) => p.text).join(' ')).toContain(SECRET.earlier);
    const replies = await h.db.admin<{ id: string }>(`SELECT id FROM idk.messages WHERE conversation_id = $1 AND role = 'assistant'`, [id]);
    expect(replies).toEqual([{ id: replyId }]);
    // A reply still streaming takes no sealed copy; a finished one does.
    const key = await clientKey();
    expect((await h.call('ana', 'PUT', `/v1/conversations/${id}/sealed`, { messages: [{ id: replyId, sealed: await clientSeal('done', key) }] })).status).toBe(200);
  });

  it('keeps device and standard apart: per conversation, files and renames refused, context refused for standard', async () => {
    const h = await makeHarness({ db });
    const { deviceKeyId } = await enrol(h);
    const device = await deviceConversation(h, deviceKeyId);
    const standard = (await json(await h.call('ana', 'POST', '/v1/conversations', { title: 'A standard one' }))).conversation;
    expect(standard.protection).toBeUndefined();
    await turn(h, standard.id as string, 'When is setup?');
    const sealedRows = await h.db.admin<{ n: string }>(`SELECT count(*) AS n FROM idk.messages WHERE conversation_id = $1 AND body_enc IS NOT NULL AND NOT device`, [standard.id]);
    expect(Number(sealedRows[0]?.n)).toBe(2);
    // A standard turn never takes a history from the browser.
    expect((await h.call('ana', 'POST', `/v1/conversations/${standard.id as string}/turns`, { clientKey: turnKey(), text: 'Hi', context: [] })).status).toBe(400);
    // A device conversation takes no files and no server-side rename, and a standard one takes no sealed copy.
    const reserve = await h.call('ana', 'POST', '/v1/attachments', { conversationId: device, name: 'x.txt', type: 'text/plain', size: 3 });
    expect([reserve.status, (await json(reserve)).error]).toEqual([422, 'device_protected']);
    expect((await h.call('ana', 'PATCH', `/v1/conversations/${device}`, { title: 'In clear' })).status).toBe(409);
    const key = await clientKey();
    expect((await h.call('ana', 'PUT', `/v1/conversations/${standard.id as string}/sealed`, { title: await clientSeal('t', key) })).status).toBe(409);
    // A title in clear is refused for a device conversation, and so is a key that is not Ana's.
    expect((await h.call('ana', 'POST', '/v1/conversations', { protection: 'device', deviceKeyId, title: 'In clear' })).status).toBe(400);
    const bens = await enrol(h, 'ben');
    expect((await h.call('ana', 'POST', '/v1/conversations', { protection: 'device', deviceKeyId: bens.deviceKeyId })).status).toBe(422);
    // A title search cannot match what it cannot open: device conversations are searched in the browser.
    const listed = await json(await h.call('ana', 'GET', '/v1/conversations'));
    expect(listed.conversations.map((c: { id: string; protection?: string }) => [c.id, c.protection ?? 'standard']))
      .toEqual(expect.arrayContaining([[device, 'device'], [standard.id, 'standard']]));
    const searched = await json(await h.call('ana', 'GET', '/v1/conversations?q=standard'));
    expect(searched.conversations.map((c: { id: string }) => c.id)).toEqual([standard.id]);
  });

  it('shows a conversation whose passkey was turned off as locked: listed, deletable, never openable, and new ones are standard', async () => {
    const h = await makeHarness({ db });
    const { deviceKeyId } = await enrol(h);
    const id = await deviceConversation(h, deviceKeyId);
    expect((await h.call('ana', 'DELETE', `/v1/me/device-keys/${deviceKeyId}`)).status).toBe(200);
    const settings = await json(await h.call('ana', 'GET', '/v1/me/privacy'));
    expect(settings.deviceKeys).toEqual([expect.objectContaining({ id: deviceKeyId, disabled: true })]);
    expect((await conversationOf(h, id)).deviceKeyId).toBe(deviceKeyId);
    // No new device conversation under a key that is off.
    expect((await h.call('ana', 'POST', '/v1/conversations', { protection: 'device', deviceKeyId })).status).toBe(422);
    // The default stays standard.
    expect((await json(await h.call('ana', 'POST', '/v1/conversations', {}))).conversation.protection).toBeUndefined();
    expect((await h.call('ana', 'DELETE', `/v1/conversations/${id}`)).status).toBe(200);
    expect(await h.db.admin('SELECT 1 FROM idk.conversations WHERE id = $1', [id])).toEqual([]);
  });

  it('starts a request only when the person takes the offer; the request is then kept with standard protection', async () => {
    const h = await makeHarness({ db });
    const { deviceKeyId } = await enrol(h);
    const id = await deviceConversation(h, deviceKeyId);
    const events = await deviceTurn(h, id, SECRET.issue);
    const offer = events.find((e) => e.event === 'offer')?.data.offer as { templateId: string; fields: Record<string, string>; unknowns: unknown[] };
    expect(offer).toMatchObject({ templateId: 'synthetic-issue', fields: { summary: 'The check-in page is broken' } });
    expect(events.some((e) => e.event === 'artifact')).toBe(false);
    expect(await h.db.admin('SELECT 1 FROM idk.request_drafts WHERE conversation_id = $1', [id])).toEqual([]);

    // Two offers at once must not both pass, and a delete must not slip in between: the offer
    // share-locks the conversation and takes its own lock before it looks for an open draft.
    const seen: string[] = [];
    const original = h.db.transaction.bind(h.db);
    h.db.transaction = ((scope, work) => original(scope, (tx) => work({
      query: (text: string, values?: readonly unknown[]) => { seen.push(text); return tx.query(text, values); },
    } as typeof tx))) as typeof h.db.transaction;
    let taken: Response;
    try {
      taken = await h.call('ana', 'POST', `/v1/conversations/${id}/request`, offer);
    } finally {
      h.db.transaction = original;
    }
    expect(seen.some((t) => t.includes('FROM idk.conversations') && t.includes('FOR SHARE'))).toBe(true);
    const lock = seen.findIndex((t) => t.includes('pg_advisory_xact_lock') && t.includes('idk.offer:'));
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(lock).toBeLessThan(seen.findIndex((t) => t.includes('FROM idk.request_drafts')));
    expect(taken.status).toBe(201);
    expect((await json(taken)).artifact).toMatchObject({ fields: expect.arrayContaining([expect.objectContaining({ key: 'summary', value: 'The check-in page is broken' })]) });
    expect((await h.call('ana', 'POST', `/v1/conversations/${id}/request`, offer)).status).toBe(409);
    const [draft] = await h.db.admin<{ fields_enc: unknown; key_id: string }>('SELECT fields_enc, key_id FROM idk.request_drafts WHERE conversation_id = $1', [id]);
    expect(draft?.fields_enc).not.toBeNull();
    // From now on, turns update it as in any conversation; the conversation itself stays device-protected.
    h.model.script(DRAFT_PURPOSE, () => JSON.stringify({ reply: 'Thanks.', templateId: 'synthetic-issue', fields: { details: 'It shows a synthetic error' }, unknowns: [] }));
    const next = await deviceTurn(h, id, 'It shows an error on load');
    expect(next.find((e) => e.event === 'artifact')?.data.artifact).toMatchObject({ revision: 2 });
    expect((await conversationOf(h, id)).protection).toBe('device');
  });

  it('sends the messages the browser chose to B3, and writes only idk’s fixed notice into the conversation', async () => {
    const h = await makeHarness({ db });
    const steward = stewardOver(h);
    const { deviceKeyId } = await enrol(h);
    const id = await deviceConversation(h, deviceKeyId);
    await deviceTurn(h, id, SECRET.question);
    h.clock.t += 1000;
    const choice = { shared: 'conversation', attachmentIds: [], messages: [{ from: 'you', text: SECRET.shared }] };
    const preview = await json(await steward(asPerson(ANA, 'POST', `/v1/conversations/${id}/gaps/preview`, choice)));
    expect(preview.payload.messages).toEqual([{ from: 'you', text: SECRET.shared }]);
    const sent = await steward(asPerson(ANA, 'POST', `/v1/conversations/${id}/gaps`, { ...choice, digest: preview.digest }));
    expect(sent.status).toBe(201);
    const notice = (await conversationOf(h, id)).messages.at(-1);
    expect(notice).toMatchObject({ from: 'idk', text: 'Sent to B3.', gap: expect.any(String) });
    const [marker] = await h.db.admin<{ body_enc: unknown; client_sealed: unknown; marker: string }>(
      `SELECT body_enc, client_sealed, marker FROM idk.messages WHERE conversation_id = $1 AND marker IS NOT NULL`, [id]);
    expect(marker).toEqual({ body_enc: null, client_sealed: null, marker: 'gap-sent' });
    // What was sent is sealed on the server like any question to B3: the person chose to share it.
    expect((await everythingAnAdministratorSees(h.db)).includes(SECRET.shared)).toBe(false);
    // A long idk answer is measured with the rest, and too much says to send a summary.
    const long = { shared: 'conversation', attachmentIds: [], messages: [{ from: 'you', text: SECRET.shared }, { from: 'idk', text: 'a'.repeat(12_000) }] };
    expect((await steward(asPerson(ANA, 'POST', `/v1/conversations/${id}/gaps/preview`, long))).status).toBe(200);
    const many = { ...long, messages: Array.from({ length: 201 }, () => ({ from: 'you', text: 'Synthetic.' })) };
    const tooMany = await steward(asPerson(ANA, 'POST', `/v1/conversations/${id}/gaps/preview`, many));
    expect(tooMany.status).toBe(413);
    expect(await json(tooMany)).toMatchObject({ error: 'conversation_too_long' });
    // A standard conversation never takes messages from the browser.
    const standard = (await json(await h.call('ana', 'POST', '/v1/conversations', {}))).conversation.id as string;
    expect((await steward(asPerson(ANA, 'POST', `/v1/conversations/${standard}/gaps/preview`, choice))).status).toBe(400);
  });

  it('withholds a saved device answer whose article can no longer be read: no ciphertext is handed back', async () => {
    const h = await makeHarness({ db });
    await seedArticle(h);
    const { deviceKeyId } = await enrol(h);
    const id = await deviceConversation(h, deviceKeyId);
    const events = await deviceTurn(h, id, SECRET.question);
    const replyId = events.find((e) => e.event === 'message')?.data.replyId as string;
    const key = await clientKey();
    await h.call('ana', 'PUT', `/v1/conversations/${id}/sealed`, { messages: [{ id: replyId, sealed: await clientSeal('answer', key) }] });
    h.knowledge.readable.clear();
    const reply = (await conversationOf(h, id)).messages.find((m: { id: string }) => m.id === replyId);
    expect(reply).toMatchObject({ withheld: true });
    expect(reply.sealed).toBeUndefined();
  });
});

// ------------------------------------------------------------------ passkeys

describe('passkeys for device protection', () => {
  it('lets a person who can no longer ask still see their privacy settings and turn a passkey off', async () => {
    const h = await makeHarness({ db });
    const { deviceKeyId } = await enrol(h);
    const ana = PEOPLE['ana'];
    if (!ana) throw new Error('missing synthetic person');
    const capabilities = ana.capabilities as Set<string>;
    capabilities.delete('ask');
    try {
      const settings = await h.call('ana', 'GET', '/v1/me/privacy');
      expect(settings.status).toBe(200);
      expect((await json(settings)).deviceKeys).toHaveLength(1);
      expect((await h.call('ana', 'DELETE', `/v1/me/device-keys/${deviceKeyId}`)).status).toBe(200);
      // Adding a passkey still needs Ask.
      expect((await h.call('ana', 'POST', '/v1/me/device-keys/challenge', { purpose: 'register' })).status).toBe(403);
    } finally {
      capabilities.add('ask');
    }
  });

  it('keeps only the newest few open challenges for a person who asks again and again', async () => {
    const h = await makeHarness({ db });
    for (let n = 0; n < OPEN_CHALLENGES + 3; n += 1) {
      expect((await h.call('ana', 'POST', '/v1/me/device-keys/challenge', { purpose: 'register' })).status).toBe(200);
    }
    const [open] = await h.db.admin<{ n: number }>(`SELECT count(*)::int AS n FROM idk.device_challenges`);
    expect(open?.n).toBe(OPEN_CHALLENGES);
    // The newest still works.
    const passkey = new FakePasskey('EdDSA');
    const challenge = await json(await h.call('ana', 'POST', '/v1/me/device-keys/challenge', { purpose: 'register' }));
    expect((await h.call('ana', 'POST', '/v1/me/device-keys', { challengeId: challenge.challengeId, ...passkey.register(challenge.challenge) })).status).toBe(201);
  });

  it('registers once per challenge, checks an assertion, and turns a key off', async () => {
    const h = await makeHarness({ db });
    const passkey = new FakePasskey('EdDSA');
    const challenge = await json(await h.call('ana', 'POST', '/v1/me/device-keys/challenge', { purpose: 'register' }));
    expect(challenge).toMatchObject({ rpId: 'idk.example.test', credentials: [] });
    expect(challenge.user.id).not.toContain('ana');
    const body = { challengeId: challenge.challengeId, ...passkey.register(challenge.challenge) };
    expect((await h.call('ana', 'POST', '/v1/me/device-keys', { ...body, prf: false })).status).toBe(400);
    const created = await h.call('ana', 'POST', '/v1/me/device-keys', body);
    expect(created.status).toBe(201);
    const { deviceKey } = await json(created);
    // A challenge is good once.
    expect((await h.call('ana', 'POST', '/v1/me/device-keys', body)).status).toBe(409);
    // Only the credential id and public key are kept.
    const [row] = await h.db.admin<Record<string, unknown>>('SELECT * FROM idk.device_keys');
    expect(Object.keys(row ?? {}).sort()).toEqual(['algorithm', 'created_at', 'credential_id', 'disabled_at', 'id', 'last_used_at', 'owner_id', 'public_key', 'sign_count']);

    const asking = await json(await h.call('ana', 'POST', '/v1/me/device-keys/challenge', { purpose: 'assert' }));
    expect(asking.credentials).toEqual([{ id: deviceKey.credentialId, deviceKeyId: deviceKey.id }]);
    const bad = await h.call('ana', 'POST', '/v1/me/device-keys/assert', { challengeId: asking.challengeId, ...passkey.assert(asking.challenge, { tamper: true }) });
    expect([bad.status, (await json(bad)).error]).toEqual([422, 'passkey_bad_signature']);
    const again = await json(await h.call('ana', 'POST', '/v1/me/device-keys/challenge', { purpose: 'assert' }));
    const ok = await h.call('ana', 'POST', '/v1/me/device-keys/assert', { challengeId: again.challengeId, ...passkey.assert(again.challenge) });
    expect(await json(ok)).toEqual({ deviceKeyId: deviceKey.id });
    // Ben cannot see or turn off Ana's key.
    expect((await h.call('ben', 'DELETE', `/v1/me/device-keys/${deviceKey.id as string}`)).status).toBe(404);
    expect((await json(await h.call('ben', 'GET', '/v1/me/privacy'))).deviceKeys).toEqual([]);
  });

  it('refuses a registration for another site or another origin', async () => {
    const h = await makeHarness({ db });
    const passkey = new FakePasskey();
    for (const wrong of [{ origin: 'https://evil.example.test' }, { rpId: 'evil.example.test' }, { type: 'webauthn.get' }]) {
      const challenge = await json(await h.call('ana', 'POST', '/v1/me/device-keys/challenge', { purpose: 'register' }));
      const response = await h.call('ana', 'POST', '/v1/me/device-keys', { challengeId: challenge.challengeId, ...passkey.register(challenge.challenge, wrong) });
      expect(response.status).toBe(422);
    }
  });
});

// ------------------------------------------------------------------ the traced read

describe('the traced read of a standard conversation', () => {
  const reason = 'Synthetic report of a safeguarding concern, ticket 123';

  async function anaConversation(h: Harness) {
    const id = (await json(await h.call('ana', 'POST', '/v1/conversations', { title: 'Synthetic walrus plans' }))).conversation.id as string;
    await turn(h, id, 'Synthetic walrus question about setup');
    return id;
  }

  it('is not there for anyone without operate, and needs a written reason', async () => {
    const h = await makeHarness({ db });
    const id = await anaConversation(h);
    const path = `/v1/admin/conversations/${encodeURIComponent(ANA)}/${id}/read`;
    expect((await h.call('ana', 'POST', path, { reason })).status).toBe(404);
    expect((await h.call(null, 'POST', path, { reason })).status).toBe(401);
    expect((await h.call('ben', 'POST', path, {})).status).toBe(400);
    expect((await h.call('ben', 'POST', path, { reason: 'because' })).status).toBe(400);
    expect(await h.db.admin('SELECT 1 FROM idk.privacy_access_log')).toEqual([]);
    expect(await h.db.admin(`SELECT 1 FROM idk.audit_log WHERE action = 'privacy.admin-read'`)).toEqual([]);
  });

  it('writes the audit row and the person’s access log before anything is decrypted, then reads it, uncached', async () => {
    const h = await makeHarness({ db });
    const id = await anaConversation(h);
    // Watch every decryption: none may happen before the trace is committed.
    const open = h.cipher.open.bind(h.cipher);
    const tracedAtOpen: number[] = [];
    let watching = false;
    h.cipher.open = async (...args) => {
      if (watching) tracedAtOpen.push((await h.db.admin(`SELECT 1 FROM idk.audit_log WHERE action = 'privacy.admin-read'`)).length);
      return open(...args);
    };
    watching = true;
    const response = await h.call('ben', 'POST', `/v1/admin/conversations/${encodeURIComponent(ANA)}/${id}/read`, { reason });
    watching = false;
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const { conversation, accessId } = await json(response);
    expect(conversation.title).toBe('Synthetic walrus plans');
    expect(conversation.messages[0]).toMatchObject({ from: 'you', text: 'Synthetic walrus question about setup' });
    expect(tracedAtOpen.length).toBeGreaterThan(0);
    expect(tracedAtOpen.every((n) => n === 1)).toBe(true);

    const [audit] = await h.db.admin<{ actor_kind: string; actor_id: string; target_kind: string; target_id: string; detail: { reason: string } }>(
      `SELECT actor_kind, actor_id, target_kind, target_id, detail FROM idk.audit_log WHERE action = 'privacy.admin-read'`);
    expect(audit).toMatchObject({ actor_kind: 'person', actor_id: 'person:synthetic-ben', target_kind: 'conversation', target_id: `${ANA}/${id}`, detail: { reason } });
    // Ana sees it in her privacy settings; Ben's own log does not show Ana's.
    const mine = await json(await h.call('ana', 'GET', '/v1/me/privacy'));
    expect(mine.accessLog).toEqual([{ id: accessId, conversationId: id, at: expect.any(String), reason, outcome: 'read' }]);
    expect((await json(await h.call('ben', 'GET', '/v1/me/privacy'))).accessLog).toEqual([]);
  });

  it('shows no file name of a conversation its owner deleted', async () => {
    const h = await makeHarness({ db });
    const id = await anaConversation(h);
    const bytes = new TextEncoder().encode('Synthetic file body.');
    const reserved = await json(await h.call('ana', 'POST', '/v1/attachments',
      { conversationId: id, name: 'synthetic-private-name.txt', type: 'text/plain', size: bytes.byteLength }));
    expect((await h.call('ana', 'PUT', `/v1/attachments/${reserved.id as string}/content`, bytes)).status).toBe(200);
    expect((await h.call('ana', 'DELETE', `/v1/conversations/${id}`)).status).toBe(200);
    const response = await h.call('ben', 'POST', `/v1/admin/conversations/${encodeURIComponent(ANA)}/${id}/read`, { reason });
    expect(response.status).toBe(200);
    const { conversation } = await json(response);
    expect(conversation).toMatchObject({ deleted: true, files: [], withheld: 0 });
    expect(JSON.stringify(conversation)).not.toContain('synthetic-private-name');
  });

  it('gives the operator role no row without a trace in the same transaction', async () => {
    const h = await makeHarness({ db });
    const id = await anaConversation(h);
    const operator = { role: 'worker' as const, actorId: 'person:synthetic-ben', audiences: [] };
    const untraced = await h.db.transaction(operator, (tx) => tx.query('SELECT body_enc FROM idk.messages WHERE conversation_id = $1', [id]));
    expect(untraced.rowCount).toBe(0);
    // A trace from an earlier transaction does not carry over.
    await h.db.transaction(operator, (tx) => tx.query(`INSERT INTO idk.privacy_access_log (owner_id, conversation_id, actor_id, reason, occurred_at)
      VALUES ($1, $2, 'person:synthetic-ben', $3, now())`, [ANA, id, reason]));
    const later = await h.db.transaction(operator, (tx) => tx.query('SELECT body_enc FROM idk.messages WHERE conversation_id = $1', [id]));
    expect(later.rowCount).toBe(0);
    // Not as anyone else, either.
    await expect(h.db.transaction(operator, (tx) => tx.query(`INSERT INTO idk.privacy_access_log (owner_id, conversation_id, actor_id, reason, occurred_at)
      VALUES ($1, $2, 'person:synthetic-cy', $3, now())`, [ANA, id, reason]))).rejects.toThrow(/row-level security/);
  });

  it('traces a read of a conversation that does not exist, and limits how many one operator makes in a day', async () => {
    const h = await makeHarness({ db });
    const missing = '00000000-0000-4000-8000-00000000dead';
    const path = `/v1/admin/conversations/${encodeURIComponent(ANA)}/${missing}/read`;
    expect((await h.call('ben', 'POST', path, { reason })).status).toBe(404);
    expect((await json(await h.call('ana', 'GET', '/v1/me/privacy'))).accessLog).toEqual([expect.objectContaining({ outcome: 'not-found' })]);
    for (let i = 1; i < TRACED_READS_PER_DAY; i += 1) await h.call('ben', 'POST', path, { reason });
    expect((await h.call('ben', 'POST', path, { reason })).status).toBe(429);
    h.clock.t += 24 * 3_600_000 + 1;
    expect((await h.call('ben', 'POST', path, { reason })).status).toBe(404);
  });
});

// ------------------------------------------------------------------ the WebAuthn checks themselves

describe('WebAuthn verification, without a dependency', () => {
  const expected = (challenge: Buffer) => ({ challenge, origin: 'https://idk.example.test', rpId: 'idk.example.test' });
  const decode = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Buffer.from(v, 'base64url')]));

  it('accepts ES256 and EdDSA passkeys, and refuses a copied counter, an absent user and a wrong challenge', async () => {
    const { verifyAssertion, verifyRegistration } = await import('../src/service/idk/privacy/webauthn.js');
    for (const algorithm of ['ES256', 'EdDSA'] as const) {
      const passkey = new FakePasskey(algorithm);
      const challenge = Buffer.alloc(32, 7);
      const reg = passkey.register(challenge.toString('base64url'));
      const registered = verifyRegistration(decode({ clientDataJSON: reg.clientDataJSON, attestationObject: reg.attestationObject }) as never, expected(challenge));
      expect(registered.credentialId.equals(passkey.credentialId)).toBe(true);
      const stored = { publicKey: registered.publicKey, signCount: registered.signCount };
      const a = passkey.assert(challenge.toString('base64url'));
      const checked = verifyAssertion(decode({ clientDataJSON: a.clientDataJSON, authenticatorData: a.authenticatorData, signature: a.signature }) as never, stored, expected(challenge));
      expect(checked.signCount).toBe(2);
      // The same counter again looks like a copied authenticator.
      expect(() => verifyAssertion(decode({ clientDataJSON: a.clientDataJSON, authenticatorData: a.authenticatorData, signature: a.signature }) as never,
        { ...stored, signCount: 2 }, expected(challenge))).toThrow(/counter/);
      expect(() => verifyAssertion(decode({ clientDataJSON: a.clientDataJSON, authenticatorData: a.authenticatorData, signature: a.signature }) as never,
        stored, expected(Buffer.alloc(32, 8)))).toThrow(/wrong_challenge/);
      // A counter that drops back to zero after counting is going backwards too.
      passkey.counter = -1;
      const zero = passkey.assert(challenge.toString('base64url'));
      expect(() => verifyAssertion(decode({ clientDataJSON: zero.clientDataJSON, authenticatorData: zero.authenticatorData, signature: zero.signature }) as never,
        { ...stored, signCount: 2 }, expected(challenge))).toThrow(/counter/);
      // One that has always answered zero keeps no counter, and is accepted.
      expect(verifyAssertion(decode({ clientDataJSON: zero.clientDataJSON, authenticatorData: zero.authenticatorData, signature: zero.signature }) as never,
        { ...stored, signCount: 0 }, expected(challenge)).signCount).toBe(0);
      passkey.counter = 2;
      passkey.flags = 0x00;
      const absent = passkey.assert(challenge.toString('base64url'));
      expect(() => verifyAssertion(decode({ clientDataJSON: absent.clientDataJSON, authenticatorData: absent.authenticatorData, signature: absent.signature }) as never,
        stored, expected(challenge))).toThrow(/user_not_present/);
    }
  });

  it('refuses malformed CBOR without crashing', async () => {
    const { readCbor } = await import('../src/service/idk/privacy/webauthn.js');
    for (const bytes of [[], [0x5f], [0x59, 0xff], [0xbf], [0x9b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff],
      // A text string that is not UTF-8.
      [0xa1, 0x62, 0xff, 0xfe, 0x00]]) {
      expect(() => readCbor(Buffer.from(bytes))).toThrow(/malformed/);
    }
  });
});

describe('review round 1 (fr-a1b38732)', () => {
  it('refuses a credential id someone else registered as a conflict, not an error', async () => {
    const h = await makeHarness({ db });
    const passkey = new FakePasskey();
    const forAna = await json(await h.call('ana', 'POST', '/v1/me/device-keys/challenge', { purpose: 'register' }));
    expect((await h.call('ana', 'POST', '/v1/me/device-keys', { challengeId: forAna.challengeId, ...passkey.register(forAna.challenge) })).status).toBe(201);
    const forBen = await json(await h.call('ben', 'POST', '/v1/me/device-keys/challenge', { purpose: 'register' }));
    const again = await h.call('ben', 'POST', '/v1/me/device-keys', { challengeId: forBen.challengeId, ...passkey.register(forBen.challenge) });
    expect([again.status, (await json(again)).error]).toEqual([409, 'already_registered']);
  });

  it('holds the daily limit when one operator sends many traced reads at once', async () => {
    const h = await makeHarness({ db });
    const path = `/v1/admin/conversations/${encodeURIComponent(ANA)}/00000000-0000-4000-8000-00000000dead/read`;
    const statuses = await Promise.all(Array.from({ length: TRACED_READS_PER_DAY + 5 }, () =>
      h.call('ben', 'POST', path, { reason: 'Synthetic concurrent reason for reading' }).then((r) => r.status)));
    expect(statuses.filter((s) => s === 404)).toHaveLength(TRACED_READS_PER_DAY);
    expect(statuses.filter((s) => s === 429)).toHaveLength(5);
    expect(await h.db.admin('SELECT 1 FROM idk.privacy_access_log')).toHaveLength(TRACED_READS_PER_DAY);
  });

  it('refuses a device turn without the browser’s history (review fr-d1978608)', async () => {
    const h = await makeHarness({ db });
    const { deviceKeyId } = await enrol(h);
    const id = await deviceConversation(h, deviceKeyId);
    expect((await h.call('ana', 'POST', `/v1/conversations/${id}/turns`, { clientKey: turnKey(), text: 'Hi' })).status).toBe(400);
    // The operator role holds only the columns the traced read needs.
    await expect(h.db.transaction({ role: 'worker', actorId: 'person:synthetic-ben', audiences: [] },
      (tx) => tx.query('SELECT title_client FROM idk.conversations'))).rejects.toThrow(/permission denied/);
  });
});
