import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import { DRAFT_PURPOSE, SCOPE_PURPOSE } from '../src/service/ask-rock/prompts.js';
import { ANSWER_PURPOSE, IDK_DECLINE_TEXT, IDK_HELLO_TEXT, IDK_SCOPE_STATE, isShortFollowUp, UNKNOWN_TEXT } from '../src/service/idk/ask/prompts.js';
import { routedKind } from '../src/service/idk/ask/turns.js';
import { at } from '../src/service/idk/sealing.js';
import { IdentityUnavailableError } from '../src/ports/idk/request-context.js';
import { sealedMessage } from './idk-sealing-support.js';
import {
  clientKey,
  connect,
  emptyDatabase,
  harness as makeHarness,
  sharedDatabase,
  json,
  newConversation,
  ORIGIN,
  readSse,
  readUntil,
  turn,
  type Harness,
} from './idk-ask-support.js';
import { attachmentCases } from './idk-ask-attachments.cases.js';
import { requestCases } from './idk-ask-requests.cases.js';
import { spendCases } from './idk-ask-spend.cases.js';

let h: Harness;
let db: PgliteDatabase;
beforeAll(async () => { db = await sharedDatabase(); }, 60_000);
beforeEach(async () => emptyDatabase(db));
afterAll(async () => db.close());
const harness = (options: Parameters<typeof makeHarness>[0] = {}) => makeHarness({ ...options, db });

const ARTICLE = '00000000-0000-4000-8000-00000000a001';
const REVISION = '00000000-0000-4000-8000-00000000b001';

async function seedArticle(harnessed: Harness) {
  await harnessed.db.admin(`INSERT INTO idk.articles (id, slug, category, section, audiences, campuses) VALUES ($1, 'sunday-setup', 'ops', 'ops', idk.expand_audience('signed-in'), ARRAY['MNL','BNE','SEL'])`, [ARTICLE]);
  await harnessed.db.admin(`INSERT INTO idk.revisions (article_id, id, title, schema_version, blocks, author_kind, author_id, created_at)
    VALUES ($1, $2, 'Sunday setup', 1, '[]', 'worker', 'worker:synthetic', now())`, [ARTICLE, REVISION]);
  harnessed.knowledge.hits = [{ articleId: ARTICLE, revisionId: REVISION, slug: 'sunday-setup', title: 'Sunday setup', passage: 'Setup starts at seven.' }];
  harnessed.knowledge.readable.add(REVISION);
}

const conversationOf = async (id: string, person = 'ana') => (await json(await h.call(person, 'GET', `/v1/conversations/${id}`))).conversation;

describe('conversations are durable and belong to one person', () => {
  it('answers signed-out callers with 401 signed_out and nothing else', async () => {
    h = await harness();
    const id = await newConversation(h);
    for (const [method, path] of [['GET', '/v1/conversations'], ['GET', `/v1/conversations/${id}`], ['POST', '/v1/conversations']] as const) {
      const response = await h.call(null, method, path, method === 'POST' ? {} : undefined);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: 'signed_out' });
    }
  });

  it('answers an address that only looks like an id as nothing there (404), not as an outage', async () => {
    h = await harness();
    const id = await newConversation(h);
    const fake = '-'.repeat(36);
    expect((await h.call('ana', 'GET', `/v1/conversations/${fake}`)).status).toBe(404);
    expect((await h.call('ana', 'DELETE', `/v1/attachments/${fake}`)).status).toBe(404);
    expect((await h.call('ana', 'POST', `/v1/conversations/${id}/turns/${fake}/stop`)).status).toBe(404);
    expect((await h.call('ana', 'POST', `/v1/conversations/${id}/turns/${fake}/retry`)).status).toBe(404);
  });

  it('shows another person nothing: 404 for the conversation, its turns and its request, and no list entry', async () => {
    h = await harness();
    const id = await newConversation(h);
    await turn(h, id, 'The check-in page is broken');
    expect((await h.call('ben', 'GET', `/v1/conversations/${id}`)).status).toBe(404);
    expect((await h.call('ben', 'DELETE', `/v1/conversations/${id}`)).status).toBe(404);
    expect((await h.call('ben', 'POST', `/v1/conversations/${id}/turns`, { clientKey: clientKey(), text: 'hello there' })).status).toBe(404);
    expect((await h.call('ben', 'PATCH', `/v1/conversations/${id}/request`, { revision: 1, fields: { summary: 'x' } })).status).toBe(404);
    expect((await h.call('ben', 'GET', `/v1/conversations/${id}/request/status`)).status).toBe(404);
    const reply = (await conversationOf(id)).messages[1].id as string;
    expect((await h.call('ben', 'POST', `/v1/conversations/${id}/turns/${reply}/retry`)).status).toBe(404);
    expect((await json(await h.call('ben', 'GET', '/v1/conversations'))).conversations).toEqual([]);
    // The database agrees, under Ben's own role and actor.
    const rows = await h.db.transaction({ role: 'app', actorId: 'person:synthetic-ben', audiences: ['signed-in'] },
      (tx) => tx.query('SELECT id FROM idk.messages'));
    expect(rows.rowCount).toBe(0);
  });

  it('answers 503, not signed out, while who is calling cannot be decided', async () => {
    const deps = h.deps as { authenticate: Harness['deps']['authenticate'] };
    const original = deps.authenticate;
    deps.authenticate = { ...original, person: () => Promise.reject(new IdentityUnavailableError()) };
    try {
      const during = await h.call('ana', 'GET', '/v1/conversations');
      expect(during.status).toBe(503);
      expect(await json(during)).toEqual({ error: 'unavailable' });
    } finally {
      deps.authenticate = original;
    }
    expect((await h.call('ana', 'GET', '/v1/conversations')).status).toBe(200);
  });

  it('stops reading a JSON body once it passes the limit, without holding the rest', async () => {
    let sent = 0;
    const chunk = new TextEncoder().encode('x'.repeat(64 * 1024));
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 20 * 1024 * 1024) return controller.close();
        sent += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    const response = await h.service(new Request(`${ORIGIN}/v1/conversations`, { method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, 'x-synthetic-person': 'ana' }, body: endless, duplex: 'half' } as RequestInit));
    expect(response.status).toBe(400);
    expect(sent).toBeLessThan(2 * 1024 * 1024);
  });

  it('refuses unsafe requests from another origin', async () => {
    h = await harness();
    const response = await h.call('ana', 'POST', '/v1/conversations', {}, { origin: 'https://elsewhere.example.test' });
    expect(response.status).toBe(403);
  });

  it('lists newest first and searches titles only', async () => {
    h = await harness();
    const first = await newConversation(h);
    await turn(h, first, 'The check-in page is broken');
    h.clock.t += 1000;
    const second = await newConversation(h);
    await turn(h, second, 'When does Sunday setup start?');
    const all = (await json(await h.call('ana', 'GET', '/v1/conversations'))).conversations;
    expect(all.map((c: { id: string }) => c.id)).toEqual([second, first]);
    const found = (await json(await h.call('ana', 'GET', '/v1/conversations?q=CHECK-IN'))).conversations;
    expect(found.map((c: { id: string }) => c.id)).toEqual([first]);
    // A word only in a reply, not the title, finds nothing.
    expect((await json(await h.call('ana', 'GET', '/v1/conversations?q=report'))).conversations).toEqual([]);
  });

  it('connects Basecamp one callback at a time, so a first connect from two tabs leaves no token behind', async () => {
    const seen: string[] = [];
    const original = h.db.transaction.bind(h.db);
    h.db.transaction = ((scope, work) => original(scope, (tx) => work({
      query: (text: string, values?: readonly unknown[]) => { seen.push(text); return tx.query(text, values); },
    } as typeof tx))) as typeof h.db.transaction;
    try {
      await connect(h);
    } finally {
      h.db.transaction = original;
    }
    const lock = seen.findIndex((t) => t.includes('pg_advisory_xact_lock') && t.includes('idk.basecamp-grant:'));
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(lock).toBeLessThan(seen.findIndex((t) => t.includes('FROM idk.delegated_grants')));
  });

  it('starts one turn at a time per conversation: the lock comes before the checks', async () => {
    // PGlite has one connection, so two tabs cannot race here: check that the lock comes first.
    const id = await newConversation(h);
    const seen: string[] = [];
    const original = h.db.transaction.bind(h.db);
    h.db.transaction = ((scope, work) => original(scope, (tx) => work({
      query: (text: string, values?: readonly unknown[]) => { seen.push(text); return tx.query(text, values); },
    } as typeof tx))) as typeof h.db.transaction;
    try {
      await turn(h, id, 'How do I book a room?');
    } finally {
      h.db.transaction = original;
    }
    const lock = seen.findIndex((t) => t.includes('pg_advisory_xact_lock') && t.includes('idk.turn:'));
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(lock).toBeLessThan(seen.findIndex((t) => t.includes('client_key = $3')));
    expect(lock).toBeLessThan(seen.findIndex((t) => t.includes("status = 'streaming'")));
    // The turn updates the conversation's own row, so it locks it for writing, before the turn lock:
    // a share lock held while waiting would deadlock with another turn's update.
    const row = seen.findIndex((t) => t.includes('FROM idk.conversations') && t.includes('FOR NO KEY UPDATE'));
    expect(row).toBeGreaterThanOrEqual(0);
    expect(row).toBeLessThan(lock);
    expect(seen.some((t) => t.includes('FROM idk.conversations') && t.includes('FOR SHARE'))).toBe(false);
  });

  it('treats the same clientKey as one message, and never runs the turn twice', async () => {
    h = await harness();
    const id = await newConversation(h);
    const key = clientKey();
    const first = await readSse(await h.call('ana', 'POST', `/v1/conversations/${id}/turns`, { clientKey: key, text: 'The check-in page is broken' }));
    const scopeCalls = h.model.calledWith(SCOPE_PURPOSE).length;
    const again = await readSse(await h.call('ana', 'POST', `/v1/conversations/${id}/turns`, { clientKey: key, text: 'The check-in page is broken' }));
    expect(h.model.calledWith(SCOPE_PURPOSE).length).toBe(scopeCalls);
    expect(again.find((e) => e.event === 'message')?.data).toEqual(first.find((e) => e.event === 'message')?.data);
    expect(again.at(-1)?.data).toMatchObject({ status: 'complete', replay: true });
    expect((await conversationOf(id)).messages).toHaveLength(2);
  });

  it('deletes messages and files, and says questions already sent are not taken back', async () => {
    h = await harness();
    const id = await newConversation(h);
    await turn(h, id, 'The check-in page is broken');
    const receipt = randomUUID();
    await h.db.admin(`INSERT INTO idk.gap_receipts (id, owner_id, conversation_id, sent_at, shared, shared_description, question_enc, key_id,
        digest, updated_at)
      VALUES ($2, 'person:synthetic-ana', $1, now(), 'summary', 'You shared a summary.', $3, $4, repeat('d', 64), now())`,
    [id, receipt, await h.sealer.text('synthetic question', at.receipt('question', 'person:synthetic-ana', receipt)), h.sealer.keyId]);
    const deleted = await json(await h.call('ana', 'DELETE', `/v1/conversations/${id}`));
    expect(deleted).toMatchObject({ deleted: true, sentQuestions: 1 });
    expect(deleted.note).toMatch(/not taken back/);
    expect((await h.call('ana', 'GET', `/v1/conversations/${id}`)).status).toBe(404);
    expect(await h.db.admin('SELECT id FROM idk.messages WHERE conversation_id = $1', [id])).toEqual([]);
    expect(await h.db.admin('SELECT id FROM idk.request_drafts WHERE conversation_id = $1', [id])).toEqual([]);
    expect(await h.db.admin('SELECT question_enc FROM idk.gap_receipts WHERE conversation_id = $1', [id])).toHaveLength(1);
  });
});

describe('the turn engine', () => {
  it('streams message, steps, artifact, deltas and done, and opens a draft from PR 43 templates', async () => {
    h = await harness();
    const id = await newConversation(h);
    const events = await turn(h, id, 'The check-in page is broken');
    const kinds = events.map((e) => e.event);
    expect(kinds[0]).toBe('message');
    expect(kinds).toContain('step');
    expect(kinds).toContain('artifact');
    expect(kinds).toContain('delta');
    expect(kinds.at(-1)).toBe('done');
    const conversation = await conversationOf(id);
    expect(conversation.title).toBe('The check-in page is broken');
    expect(conversation.messages[1]).toMatchObject({ from: 'idk', opened: 'synthetic-issue', card: true });
    expect(conversation.messages[1].text).toMatch(/issue report/);
    expect(conversation.artifact).toMatchObject({ revision: 1, state: 'needs_information', template: { id: 'synthetic-issue' } });
    expect(conversation.artifact.fields.find((f: { key: string }) => f.key === 'summary')).toMatchObject({ provenance: 'model-suggested' });
  });

  it('declines a turn that is not about Favor, in idk\'s own words', async () => {
    h = await harness();
    const id = await newConversation(h);
    await turn(h, id, 'Write me a poem');
    const reply = (await conversationOf(id)).messages[1];
    expect(reply.scope).toBe('unrelated');
    expect(reply.text).toBe(IDK_DECLINE_TEXT.unrelated);
    expect(reply.text).not.toMatch(/Ask Rock/);
    expect(h.model.calledWith(DRAFT_PURPOSE)).toHaveLength(0);
  });

  it('answers a question about how something works at Favor from the articles, even for someone who can file requests', async () => {
    h = await harness();
    const id = await newConversation(h);
    await turn(h, id, 'How do I book the prayer room?');
    const reply = (await conversationOf(id)).messages[1];
    expect(reply.scope).toBeUndefined();
    expect(h.model.calledWith(DRAFT_PURPOSE)).toHaveLength(0);
    // Answered from the articles, or told plainly that idk does not know yet: never drafted.
    expect(h.model.calledWith(ANSWER_PURPOSE).length > 0 || reply.text === UNKNOWN_TEXT).toBe(true);
  });

  it('tells the scope step that emails and the other request kinds belong to Tech', async () => {
    h = await harness();
    const id = await newConversation(h);
    await turn(h, id, 'The check-in page is broken');
    const [scope] = h.model.calledWith(SCOPE_PURPOSE);
    expect(scope?.system).toMatch(/Sending an email to a group, a team or the whole church is a request to Tech/);
    expect(scope?.system).toMatch(/none of the five kinds/);
  });

  it('greets a hello with fixed words and no further model call', async () => {
    h = await harness();
    const id = await newConversation(h);
    await turn(h, id, 'Hi there just testing');
    const reply = (await conversationOf(id)).messages[1];
    expect(reply.text).toBe(IDK_HELLO_TEXT.requests);
    expect(h.model.calledWith(DRAFT_PURPOSE)).toHaveLength(0);
    expect(h.model.calledWith(ANSWER_PURPOSE)).toHaveLength(0);
  });

  it('asks for the scope and draft steps with thinking off, room for their JSON, and a schema the API accepts', async () => {
    h = await harness();
    const id = await newConversation(h);
    await turn(h, id, 'The check-in page is broken');
    const [scope] = h.model.calledWith(SCOPE_PURPOSE);
    const [draft] = h.model.calledWith(DRAFT_PURPOSE);
    expect(scope).toMatchObject({ thinking: 'off' });
    expect(scope?.maxOutputTokens).toBeGreaterThanOrEqual(256);
    expect(draft).toMatchObject({ thinking: 'off' });
    // Structured outputs refuse an object without additionalProperties: false, and any length limit.
    const objects = (node: unknown): Record<string, unknown>[] => {
      if (typeof node !== 'object' || node === null) return [];
      const children = Object.values(node).flatMap(objects);
      return (node as Record<string, unknown>)['type'] === 'object' ? [node as Record<string, unknown>, ...children] : children;
    };
    for (const schema of [scope?.responseSchema, draft?.responseSchema]) {
      expect(schema).toBeDefined();
      for (const object of objects(schema)) expect(object['additionalProperties']).toBe(false);
      expect(JSON.stringify(schema)).not.toMatch(/minLength|maxLength|minimum|maximum/);
    }
    expect(scope?.responseSchema).toMatchObject({ properties: { kind: { enum: expect.arrayContaining(['question', 'hello']) } } });
    // At most 24 optional parameters per request: here there are none. Every property is required.
    for (const schema of [scope?.responseSchema, draft?.responseSchema]) {
      for (const object of objects(schema)) {
        expect([...(object['required'] as string[])].sort()).toEqual(Object.keys(object['properties'] as object).sort());
      }
    }
    // A draft's fields come as a list of key and value, and the prompt asks for that shape.
    expect(draft?.responseSchema).toMatchObject({ properties: { fields: { type: 'array' } } });
    expect(draft?.system).toContain('"fields": [{"key": "<field key>", "value": "<value>"}]');
  });

  it('writes the reply by its id, so a B3 follow-up that arrives mid-turn is never overwritten', async () => {
    h = await harness();
    const id = await newConversation(h);
    const release = h.model.holdNext(DRAFT_PURPOSE);
    const response = await h.call('ana', 'POST', `/v1/conversations/${id}/turns`, { clientKey: clientKey(), text: 'The check-in page is broken' });
    const first = await readUntil(response, (e) => e.event === 'step');
    const replyId = first.seen[0]?.data['replyId'] as string;
    // B3 comes back about an earlier question while this reply is being written.
    await sealedMessage(h.db, h.sealer, { owner: 'person:synthetic-ana', conversation: id, id: '00000000-0000-4000-8000-0000000000f1',
      role: 'assistant', body: 'B3 here: synthetic follow-up.', sentAt: new Date().toISOString(), detail: { followUp: 'g1' } });
    release();
    await first.rest();
    const messages = (await conversationOf(id)).messages as { id: string; text: string; followUp?: string }[];
    expect(messages.find((m) => m.id === '00000000-0000-4000-8000-0000000000f1')).toMatchObject({ text: 'B3 here: synthetic follow-up.', followUp: 'g1' });
    expect(messages.find((m) => m.id === replyId)?.text).toMatch(/issue report/);
  });

  it('keeps what arrived when the person presses stop, and marks the reply stopped', async () => {
    h = await harness();
    await seedArticle(h);
    const id = await newConversation(h);
    const release = h.model.holdStreamAfter(2);
    const response = await h.call('ana', 'POST', `/v1/conversations/${id}/turns`, { clientKey: clientKey(), text: 'When does Sunday setup start?' });
    const partial = await readUntil(response, (e) => e.event === 'delta');
    const replyId = partial.seen[0]?.data['replyId'] as string;
    const stopped = await h.call('ana', 'POST', `/v1/conversations/${id}/turns/${replyId}/stop`);
    expect(stopped.status).toBe(200);
    release();
    const events = await partial.rest();
    expect(events.at(-1)).toMatchObject({ event: 'done', data: { status: 'stopped' } });
    const arrived = events.filter((e) => e.event === 'delta').map((e) => e.data['text']).join('');
    const reply = (await conversationOf(id)).messages.find((m: { id: string }) => m.id === replyId);
    expect(reply).toMatchObject({ stopped: true, text: arrived });
    expect(arrived.length).toBeGreaterThan(0);
    expect(arrived.length).toBeLessThan('Sunday setup starts at seven. Bring your synthetic lanyard.'.length);
    // Stopping twice is refused, not repeated.
    expect((await h.call('ana', 'POST', `/v1/conversations/${id}/turns/${replyId}/stop`)).status).toBe(409);
  });

  it('retries into the same reply id, and replays the turn as it was asked', async () => {
    h = await harness();
    await seedArticle(h);
    const id = await newConversation(h);
    const release = h.model.holdStreamAfter(1);
    const response = await h.call('ana', 'POST', `/v1/conversations/${id}/turns`, { clientKey: clientKey(), text: 'When does Sunday setup start?' });
    const partial = await readUntil(response, (e) => e.event === 'delta');
    const replyId = partial.seen[0]?.data['replyId'] as string;
    await h.call('ana', 'POST', `/v1/conversations/${id}/turns/${replyId}/stop`);
    release();
    await partial.rest();
    const retried = await readSse(await h.call('ana', 'POST', `/v1/conversations/${id}/turns/${replyId}/retry`));
    expect(retried[0]?.data['replyId']).toBe(replyId);
    const messages = (await conversationOf(id)).messages;
    expect(messages).toHaveLength(2);
    expect(messages[1]).toMatchObject({ id: replyId, text: 'Sunday setup starts at seven. Bring your synthetic lanyard.', sources: ['sunday-setup'] });
    expect(messages[1].stopped).toBeUndefined();
  });

  it('shows a reply left writing by a request that died as interrupted, on reading and on sending again', async () => {
    h = await harness();
    const id = await newConversation(h);
    const key = clientKey();
    await readSse(await h.call('ana', 'POST', `/v1/conversations/${id}/turns`, { clientKey: key, text: 'When does Sunday setup start?' }));
    const replyId = (await json(await h.call('ana', 'GET', `/v1/conversations/${id}`))).conversation.messages[1].id as string;
    // The request writing it died: the row still says streaming, and nothing writes to it again.
    await h.db.admin(`UPDATE idk.messages SET status = 'streaming' WHERE id = $1`, [replyId]);
    expect((await json(await h.call('ana', 'GET', `/v1/conversations/${id}`))).conversation.messages[1]).toMatchObject({ streaming: true });
    h.clock.t += 6 * 60 * 1000;
    expect((await json(await h.call('ana', 'GET', `/v1/conversations/${id}`))).conversation.messages[1])
      .toMatchObject({ id: replyId, failed: true, failureCode: 'interrupted' });
    const again = await readSse(await h.call('ana', 'POST', `/v1/conversations/${id}/turns`, { clientKey: key, text: 'When does Sunday setup start?' }));
    expect(again.at(-1)).toMatchObject({ event: 'done', data: { status: 'failed', replay: true } });
  });

  it('an attempt stopped on another instance writes nothing over the retry that replaced it', async () => {
    h = await harness();
    await seedArticle(h);
    let attempts = 0;
    h.model.script(ANSWER_PURPOSE, () => (++attempts === 1
      ? 'First attempt: setup starts at seven, bring a lanyard.'
      : 'Second attempt: setup starts at seven, bring a lanyard.'));
    const id = await newConversation(h);
    const releaseFirst = h.model.holdStreamAfter(1);
    const first = await readUntil(await h.call('ana', 'POST', `/v1/conversations/${id}/turns`, { clientKey: clientKey(), text: 'When does Sunday setup start?' }),
      (e) => e.event === 'delta');
    const replyId = first.seen[0]?.data['replyId'] as string;
    // Stopped by a request that reached another instance: the row says so, but nothing here was aborted.
    await h.db.admin(`UPDATE idk.messages SET status = 'stopped', updated_at = updated_at + interval '1 millisecond' WHERE id = $1`, [replyId]);
    const releaseSecond = h.model.holdStreamAfter(1);
    const second = await readUntil(await h.call('ana', 'POST', `/v1/conversations/${id}/turns/${replyId}/retry`), (e) => e.event === 'delta');
    // The first attempt wakes up while its retry is streaming into the same reply.
    releaseFirst();
    expect((await first.rest()).at(-1)).toMatchObject({ event: 'done', data: { status: 'stopped' } });
    releaseSecond();
    expect((await second.rest()).at(-1)).toMatchObject({ event: 'done', data: { status: 'complete' } });
    const reply = (await conversationOf(id)).messages.find((m: { id: string }) => m.id === replyId);
    expect(reply).toMatchObject({ text: 'Second attempt: setup starts at seven, bring a lanyard.' });
    expect(reply.stopped).toBeUndefined();
  });

  it('retrying a stopped opening writes the opening again and keeps the draft and its edits, without re-classifying', async () => {
    h = await harness();
    const id = await newConversation(h);
    const response = await h.call('ana', 'POST', `/v1/conversations/${id}/turns`, { clientKey: clientKey(), text: 'The check-in page is broken' });
    const partial = await readUntil(response, (e) => e.event === 'artifact');
    const replyId = partial.seen[0]?.data['replyId'] as string;
    await h.call('ana', 'POST', `/v1/conversations/${id}/turns/${replyId}/stop`);
    await partial.rest();
    const draft = (await conversationOf(id)).artifact;
    await h.call('ana', 'PATCH', `/v1/conversations/${id}/request`, { revision: draft.revision, fields: { link: 'https://checkin.example.test' } });
    const scopeCalls = h.model.calledWith(SCOPE_PURPOSE).length;
    const draftCalls = h.model.calledWith(DRAFT_PURPOSE).length;
    await readSse(await h.call('ana', 'POST', `/v1/conversations/${id}/turns/${replyId}/retry`));
    expect(h.model.calledWith(SCOPE_PURPOSE).length).toBe(scopeCalls);
    expect(h.model.calledWith(DRAFT_PURPOSE).length).toBe(draftCalls);
    const after = await conversationOf(id);
    expect(after.messages[1]).toMatchObject({ id: replyId, opened: 'synthetic-issue', text: "I've set this up as an issue report. What happened when it broke?" });
    expect(after.artifact.draftId).toBe(draft.draftId);
    expect(after.artifact.fields.find((f: { key: string }) => f.key === 'link')).toMatchObject({ value: 'https://checkin.example.test', provenance: 'requester-stated' });
  });

  it('refuses a second turn while one is streaming', async () => {
    h = await harness();
    const id = await newConversation(h);
    const release = h.model.holdNext(SCOPE_PURPOSE);
    const response = await h.call('ana', 'POST', `/v1/conversations/${id}/turns`, { clientKey: clientKey(), text: 'The check-in page is broken' });
    const busy = await h.call('ana', 'POST', `/v1/conversations/${id}/turns`, { clientKey: clientKey(), text: 'Another thing' });
    expect(busy.status).toBe(409);
    release();
    await response.text();
  });
});

describe('knowledge-grounded answers', () => {
  it('records the exact revisions an answer came from, and shows its sources', async () => {
    h = await harness();
    await seedArticle(h);
    const id = await newConversation(h);
    const events = await turn(h, id, 'When does Sunday setup start?');
    expect(events.find((e) => e.event === 'sources')?.data['sources']).toEqual(['sunday-setup']);
    const reply = (await conversationOf(id)).messages[1];
    expect(reply).toMatchObject({ sources: ['sunday-setup'], text: 'Sunday setup starts at seven. Bring your synthetic lanyard.' });
    const deps = await h.db.admin<{ revision_id: string }>('SELECT revision_id FROM idk.saved_reply_dependencies WHERE message_id = $1', [reply.id]);
    expect(deps.map((d) => d.revision_id)).toEqual([REVISION]);
    expect(h.model.calledWith(ANSWER_PURPOSE)[0]?.input.some((p) => p.role === 'untrusted-record' && p.text.includes('Setup starts at seven'))).toBe(true);
  });

  describe('short follow-ups', () => {
    // A scope step that guesses "request" for every short message, and a draft step that would open
    // a request whenever it is asked: the worst case for both rules.
    const guessing = (kindForShort: string) => {
      h.model.script(SCOPE_PURPOSE, (request) => {
        const text = request.input.filter((part) => part.role === 'staff').map((part) => part.text).join(' ');
        if (/broken/i.test(text)) return JSON.stringify({ kind: 'in_scope' });
        if (/^when /i.test(text)) return JSON.stringify({ kind: 'question' });
        return JSON.stringify({ kind: kindForShort });
      });
    };

    it('answers a short follow-up to an article answer from the articles, and never starts a request', async () => {
      h = await harness();
      await seedArticle(h);
      guessing('in_scope');
      h.model.script(DRAFT_PURPOSE, JSON.stringify({ reply: 'Opened a request.', templateId: 'synthetic-issue',
        fields: { summary: 'Synthetic' }, unknowns: [] }));
      const id = await newConversation(h);
      await turn(h, id, 'When does Sunday setup start?');
      h.clock.t += 1000;
      await turn(h, id, 'And on weekdays?');
      const conversation = await conversationOf(id);
      expect(conversation.artifact).toBeNull();
      expect(h.model.calledWith(DRAFT_PURPOSE)).toHaveLength(0);
      expect(h.model.calledWith(ANSWER_PURPOSE)).toHaveLength(2);
      expect(conversation.messages[3]).toMatchObject({ sources: ['sunday-setup'] });
      // The scope step was told where the conversation stood.
      const second = h.model.calledWith(SCOPE_PURPOSE)[1];
      expect(second?.input.some((part) => part.role === 'untrusted-record' && part.text === IDK_SCOPE_STATE.answered)).toBe(true);
      expect(second?.system).toMatch(/short follow-up to that answer/);
    });

    it('keeps a short answer to idk\'s question part of the request while one is being drafted', async () => {
      h = await harness();
      guessing('question');
      const id = await newConversation(h);
      await turn(h, id, 'The check-in page is broken');
      expect((await conversationOf(id)).artifact).not.toBeNull();
      h.clock.t += 1000;
      await turn(h, id, 'Since Sunday?');
      // Read like a question, but it answers the draft's question: the draft step handles it.
      expect(h.model.calledWith(DRAFT_PURPOSE)).toHaveLength(2);
      expect(h.model.calledWith(ANSWER_PURPOSE)).toHaveLength(0);
      const second = h.model.calledWith(SCOPE_PURPOSE)[1];
      expect(second?.input.some((part) => part.role === 'untrusted-record' && part.text === IDK_SCOPE_STATE.drafting)).toBe(true);
    });

    it('leaves a longer message to the scope step, and a first message gets no note', async () => {
      h = await harness();
      await seedArticle(h);
      guessing('in_scope');
      const id = await newConversation(h);
      await turn(h, id, 'When does Sunday setup start?');
      expect(h.model.calledWith(SCOPE_PURPOSE)[0]?.input.some((part) => part.text.startsWith('Where the conversation stands'))).toBe(false);
      h.clock.t += 1000;
      await turn(h, id, 'Actually the projector in the main hall has stopped turning on every Sunday since the update last month');
      // Longer than a follow-up: the scope step's "request" stands and the draft step runs.
      expect(h.model.calledWith(DRAFT_PURPOSE)).toHaveLength(1);
    });

    it('holds the rule only for short messages, and only where the conversation is known', () => {
      expect(isShortFollowUp('And on weekdays?')).toBe(true);
      expect(isShortFollowUp('  yes  ')).toBe(true);
      expect(isShortFollowUp('')).toBe(false);
      expect(isShortFollowUp('one two three four five six seven eight nine ten eleven twelve thirteen')).toBe(false);
      expect(isShortFollowUp('first line\nsecond line')).toBe(false);
      expect(isShortFollowUp('x'.repeat(101))).toBe(false);
      const answered = { drafting: false, answered: true };
      const drafting = { drafting: true, answered: false };
      expect(routedKind('in_scope', answered, 'And on weekdays?')).toBe('question');
      expect(routedKind('question', drafting, 'Since Sunday?')).toBe('in_scope');
      // Other answers are the model's: a decline, a hello, or a question with no draft open.
      for (const kind of ['unrelated', 'other_team', 'hello', 'adjacent']) expect(routedKind(kind, answered, 'ok')).toBe(kind);
      expect(routedKind('hello', drafting, 'thanks')).toBe('hello');
      expect(routedKind('in_scope', { drafting: false, answered: false }, 'And on weekdays?')).toBe('in_scope');
      // A device-protected conversation: nothing is known here, nothing is changed.
      expect(routedKind('in_scope', null, 'And on weekdays?')).toBe('in_scope');
    });
  });

  it('withholds a saved answer once its revision is no longer readable, and keeps it from the model', async () => {
    h = await harness();
    await seedArticle(h);
    const id = await newConversation(h);
    await turn(h, id, 'When does Sunday setup start?');
    h.knowledge.readable.delete(REVISION);
    const reply = (await conversationOf(id)).messages[1];
    expect(reply.text).not.toMatch(/seven/);
    expect(reply.sources).toBeUndefined();
    h.knowledge.hits = [];
    await turn(h, id, 'And who opens the building?');
    const history = h.model.calledWith(SCOPE_PURPOSE).at(-1)?.input.map((p) => p.text).join(' ') ?? '';
    expect(history).not.toMatch(/seven/);
  });

  it('withholds saved answers when no gate is configured', async () => {
    h = await harness({ noGate: true });
    await seedArticle(h);
    const id = await newConversation(h);
    await turn(h, id, 'When does Sunday setup start?');
    expect((await conversationOf(id)).messages[1].text).not.toMatch(/seven/);
  });

  it('says idk does not know, and marks the reply uncertain so the client offers B3', async () => {
    h = await harness();
    const id = await newConversation(h);
    const events = await turn(h, id, 'Where is the synthetic projector manual?');
    expect(events.at(-1)?.data).toMatchObject({ status: 'complete', uncertain: true });
    expect((await conversationOf(id)).messages[1]).toMatchObject({ uncertain: true, text: UNKNOWN_TEXT });
  });
});


// One in-process database for every Ask case, run in order: creating one costs about a second, and
// several at once slow every other database test in the suite.
requestCases(() => db);
attachmentCases(() => db);
spendCases(() => db);
