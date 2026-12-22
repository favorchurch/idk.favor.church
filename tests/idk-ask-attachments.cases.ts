import { beforeAll, describe, expect, it } from 'vitest';
import type { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import { SCOPE_PURPOSE } from '../src/service/ask-rock/prompts.js';
import { KEPT_FOR_MS, purgeExpiredAttachments } from '../src/service/idk/attachments/index.js';
import {
  connect,
  harness as makeHarness,
  json,
  newConversation,
  readSse,
  START,
  turn,
  type Harness,
} from './idk-ask-support.js';

let h: Harness;
let db: PgliteDatabase;
const harness = () => makeHarness({ db });

const TEXT = new TextEncoder().encode('Synthetic error log: the check-in page shows code 500.');
const DAY = 24 * 60 * 60 * 1000;

async function upload(conversationId: string, bytes = TEXT, type = 'text/plain', person = 'ana'): Promise<string> {
  const reserved = await json(await h.call(person, 'POST', '/v1/attachments', { conversationId, name: 'error-log.txt', type, size: bytes.byteLength }));
  const stored = await h.call(person, 'PUT', `/v1/attachments/${reserved.id as string}/content`, bytes);
  expect(stored.status).toBe(200);
  return reserved.id as string;
}

/** Registered by tests/idk-ask.test.ts, which owns the one database these run against. */
export function attachmentCases(shared: () => PgliteDatabase): void {
beforeAll(() => { db = shared(); });
describe('attachments', () => {
  it('sets the 30 days when the file is stored, and checks size, type and bytes', async () => {
    h = await harness();
    const id = await newConversation(h);
    const reserved = await json(await h.call('ana', 'POST', '/v1/attachments', { conversationId: id, name: 'a.txt', type: 'text/plain', size: 10 }));
    expect(reserved.keptUntil).toBe(new Date(START + KEPT_FOR_MS).toISOString());
    expect(reserved.uploadUrl).toBe(`/v1/attachments/${reserved.id as string}/content`);
    expect((await h.call('ana', 'POST', '/v1/attachments', { conversationId: id, name: 'big.pdf', type: 'application/pdf', size: 10 * 1024 * 1024 + 1 })).status).toBe(422);
    expect((await h.call('ana', 'POST', '/v1/attachments', { conversationId: id, name: 'x.svg', type: 'image/svg+xml', size: 10 })).status).toBe(422);
    // Bytes that are not what the type claims are rejected, and never stored.
    const fake = await json(await h.call('ana', 'POST', '/v1/attachments', { conversationId: id, name: 'p.png', type: 'image/png', size: 4 }));
    expect((await h.call('ana', 'PUT', `/v1/attachments/${fake.id as string}/content`, new Uint8Array([1, 2, 3, 4]))).status).toBe(422);
    expect(h.objects.objects.size).toBe(0);
  });

  it('stores a file once when it is uploaded twice at once, and the stored file opens', async () => {
    h = await harness();
    const id = await newConversation(h);
    const reserved = await json(await h.call('ana', 'POST', '/v1/attachments', { conversationId: id, name: 'error-log.txt', type: 'text/plain', size: TEXT.byteLength }));
    const put = () => h.call('ana', 'PUT', `/v1/attachments/${reserved.id as string}/content`, TEXT);
    const answers = await Promise.all([put(), put()]);
    const bodies = await Promise.all(answers.map(async (r) => ({ status: r.status, body: await r.json() as unknown })));
    // One stores it; the other is told it is already stored, not a server error.
    expect(bodies.map((b) => b.status).sort()).toEqual([200, 422]);
    expect(bodies.find((b) => b.status === 422)?.body).toEqual({ error: 'already_uploaded' });
    const read = await h.call('ana', 'GET', `/v1/attachments/${reserved.id as string}`);
    expect(read.status).toBe(200);
    expect(new Uint8Array(await read.arrayBuffer())).toEqual(TEXT);
  });

  it('takes at most five files on one message, as the composer sends', async () => {
    h = await harness();
    const id = await newConversation(h);
    const six = await Promise.all(Array.from({ length: 6 }, () => upload(id)));
    const refused = await h.call('ana', 'POST', `/v1/conversations/${id}/turns`, { clientKey: 'client-key-six', text: 'six files', attachmentIds: six });
    expect(refused.status).toBe(400);
  });

  it('keeps a file deleted during its upload on the purge list when its bytes could not be removed', async () => {
    h = await harness();
    const id = await newConversation(h);
    const reserved = await json(await h.call('ana', 'POST', '/v1/attachments', { conversationId: id, name: 'error-log.txt', type: 'text/plain', size: TEXT.byteLength }));
    const file = reserved.id as string;
    const put = h.objects.put.bind(h.objects);
    // Deleted while the upload is on its way, and the store then fails to remove what the upload wrote.
    h.objects.put = async (key, bytes, type) => {
      expect((await h.call('ana', 'DELETE', `/v1/attachments/${file}`)).status).toBeLessThan(300);
      h.objects.failRemovals = true;
      return put(key, bytes, type);
    };
    try {
      expect((await h.call('ana', 'PUT', `/v1/attachments/${file}/content`, TEXT)).status).toBe(404);
    } finally {
      h.objects.put = put;
      h.objects.failRemovals = false;
    }
    expect(h.objects.objects.size).toBe(1);
    const [row] = await db.admin<{ cleanup_verified_at: unknown }>('SELECT cleanup_verified_at FROM idk.attachments WHERE id = $1', [file]);
    expect(row?.cleanup_verified_at).toBeNull();
    await purgeExpiredAttachments(db, h.objects, START + DAY);
    expect(h.objects.objects.size).toBe(0);
  });

  it('lets a file be uploaded again after storing it failed part way', async () => {
    h = await harness();
    const id = await newConversation(h);
    const reserved = await json(await h.call('ana', 'POST', '/v1/attachments', { conversationId: id, name: 'error-log.txt', type: 'text/plain', size: TEXT.byteLength }));
    const put = h.objects.put.bind(h.objects);
    h.objects.put = () => Promise.reject(new Error('synthetic storage outage'));
    const failed = await h.call('ana', 'PUT', `/v1/attachments/${reserved.id as string}/content`, TEXT);
    expect(failed.status).toBeGreaterThanOrEqual(500);
    h.objects.put = put;
    expect((await h.call('ana', 'PUT', `/v1/attachments/${reserved.id as string}/content`, TEXT)).status).toBe(200);
  });

  it('downloads only for its owner and only inside its 30 days', async () => {
    h = await harness();
    const id = await newConversation(h);
    const file = await upload(id);
    const mine = await h.call('ana', 'GET', `/v1/attachments/${file}`);
    expect(mine.status).toBe(200);
    expect(new Uint8Array(await mine.arrayBuffer())).toEqual(TEXT);
    expect((await h.call('ben', 'GET', `/v1/attachments/${file}`)).status).toBe(404);
    expect((await h.call('ben', 'DELETE', `/v1/attachments/${file}`)).status).toBe(404);
    expect((await h.call('ben', 'POST', '/v1/attachments', { conversationId: id, name: 'b.txt', type: 'text/plain', size: 3 })).status).toBe(404);
    h.clock.t = START + KEPT_FOR_MS;
    expect((await h.call('ana', 'GET', `/v1/attachments/${file}`)).status).toBe(404);
  });

  it('sends a file to the model only while it is inside its 30 days, including on retry', async () => {
    h = await harness();
    const id = await newConversation(h);
    const file = await upload(id);
    h.model.script(SCOPE_PURPOSE, 'not json');
    await turn(h, id, 'Here is the log for the broken page', [file]);
    expect(h.model.calledWith(SCOPE_PURPOSE)[0]?.input.some((part) => part.text.includes('code 500'))).toBe(true);
    const reply = (await json(await h.call('ana', 'GET', `/v1/conversations/${id}`))).conversation.messages[1];
    expect(reply.failed).toBe(true);
    h.clock.t = START + KEPT_FOR_MS + DAY;
    h.model.script(SCOPE_PURPOSE, '{"kind":"in_scope"}');
    await readSse(await h.call('ana', 'POST', `/v1/conversations/${id}/turns/${reply.id as string}/retry`));
    const retried = h.model.calledWith(SCOPE_PURPOSE).at(-1);
    expect(retried?.input.some((part) => part.text.includes('code 500') || part.text.includes('error-log.txt'))).toBe(false);
    // And an expired file cannot be sent with a new message.
    const another = await h.call('ana', 'POST', `/v1/conversations/${id}/turns`, { clientKey: 'client-key-expired', text: 'again', attachmentIds: [file] });
    expect(another.status).toBe(422);
  });

  it('takes a file named twice in one message as that file once', async () => {
    h = await harness();
    const id = await newConversation(h);
    const file = await upload(id);
    const sent = await h.call('ana', 'POST', `/v1/conversations/${id}/turns`,
      { clientKey: 'client-key-twice', text: 'Here is the log', attachmentIds: [file, file.toUpperCase()] });
    expect(sent.status).toBe(200);
    await readSse(sent);
    const mine = (await json(await h.call('ana', 'GET', `/v1/conversations/${id}`))).conversation.messages[0];
    expect(mine.attachments.map((a: { id: string }) => a.id)).toEqual([file]);
  });

  it('rechecks expiry on the server at the moment of filing: an expired file is not sent, the draft says so, the confirmation is void', async () => {
    h = await harness();
    const id = await newConversation(h);
    const file = await upload(id);
    await turn(h, id, 'The check-in page is broken', [file]);
    await turn(h, id, 'It shows an error on load');
    await connect(h);
    const ready = (await json(await h.call('ana', 'GET', `/v1/conversations/${id}`))).conversation.artifact;
    expect(ready.attachments.map((a: { id: string }) => a.id)).toEqual([file]);
    const confirmed = await json(await h.call('ana', 'POST', `/v1/conversations/${id}/request/confirm`, { revision: ready.revision, fingerprint: ready.fingerprint }));
    expect(confirmed.files).toHaveLength(1);
    h.clock.t = START + KEPT_FOR_MS;
    const sent = await h.call('ana', 'POST', `/v1/conversations/${id}/request/submit`,
      { revision: ready.revision, fingerprint: ready.fingerprint, idempotencyKey: 'idempotency-key-file' });
    expect(sent.status).toBe(409);
    const body = await json(sent);
    expect(body.error).toBe('attachment_expired');
    expect(body.artifact.attachments).toEqual([]);
    expect(body.artifact.revision).toBe(ready.revision + 1);
    expect(body.artifact.problem.message).toMatch(/30 days/);
    expect(h.filing.requests).toHaveLength(0);
    // The old confirmation cannot be used.
    expect((await h.call('ana', 'POST', `/v1/conversations/${id}/request/submit`,
      { revision: ready.revision, fingerprint: ready.fingerprint, idempotencyKey: 'idempotency-key-file2' })).status).toBe(409);
  });

  it('keeps a request whose filing may have reached Basecamp as it was sent, with its status check, when a file comes off', async () => {
    h = await harness();
    const id = await newConversation(h);
    const file = await upload(id);
    await turn(h, id, 'The check-in page is broken', [file]);
    await turn(h, id, 'It shows an error on load');
    await connect(h);
    const ready = (await json(await h.call('ana', 'GET', `/v1/conversations/${id}`))).conversation.artifact;
    await h.call('ana', 'POST', `/v1/conversations/${id}/request/confirm`, { revision: ready.revision, fingerprint: ready.fingerprint });
    h.filing.next = 'uncertain-after-create';
    const sent = await json(await h.call('ana', 'POST', `/v1/conversations/${id}/request/submit`,
      { revision: ready.revision, fingerprint: ready.fingerprint, idempotencyKey: 'idempotency-key-uncertain' }));
    expect(sent.artifact).toMatchObject({ state: 'action_required', problem: { action: 'check_status' } });
    expect((await h.call('ana', 'DELETE', `/v1/attachments/${file}`)).status).toBe(200);
    const after = (await json(await h.call('ana', 'GET', `/v1/conversations/${id}`))).conversation.artifact;
    expect(after).toMatchObject({ state: 'action_required', problem: { action: 'check_status' }, revision: ready.revision });
  });

  it('a file store that fails at the moment of filing leaves a plain failure that can be filed again now', async () => {
    h = await harness();
    const id = await newConversation(h);
    const file = await upload(id);
    await turn(h, id, 'The check-in page is broken', [file]);
    await turn(h, id, 'It shows an error on load');
    await connect(h);
    const ready = (await json(await h.call('ana', 'GET', `/v1/conversations/${id}`))).conversation.artifact;
    await h.call('ana', 'POST', `/v1/conversations/${id}/request/confirm`, { revision: ready.revision, fingerprint: ready.fingerprint });
    const get = h.objects.get.bind(h.objects);
    h.objects.get = () => Promise.reject(new Error('synthetic store outage'));
    const sent = await h.call('ana', 'POST', `/v1/conversations/${id}/request/submit`,
      { revision: ready.revision, fingerprint: ready.fingerprint, idempotencyKey: 'idempotency-key-store-1' });
    h.objects.get = get;
    expect(sent.status).toBe(200);
    const body = await json(sent);
    expect(body.filing).toBe('failed');
    expect(body.artifact).toMatchObject({ state: 'ready_for_review', problem: { action: 'retry' } });
    expect(h.filing.requests).toHaveLength(0);
    const again = await json(await h.call('ana', 'POST', `/v1/conversations/${id}/request/submit`,
      { revision: ready.revision, fingerprint: ready.fingerprint, idempotencyKey: 'idempotency-key-store-2' }));
    expect(again.artifact.state).toBe('submitted');
    expect(h.filing.requests).toHaveLength(1);
  });

  it('takes the key off every file past its 30 days, even ones a run has no time to delete', async () => {
    h = await harness();
    const id = await newConversation(h);
    const files = [await upload(id), await upload(id), await upload(id)];
    expect(await purgeExpiredAttachments(h.db, h.objects, START + KEPT_FOR_MS, 1)).toEqual({ verified: 1, retry: 0 });
    const keys = await h.db.admin<{ bytes_header: unknown }>('SELECT bytes_header FROM idk.attachments WHERE id = ANY($1::uuid[])', [files]);
    expect(keys).toHaveLength(3);
    expect(keys.every((row) => row.bytes_header === null)).toBe(true);
    expect(await purgeExpiredAttachments(h.db, h.objects, START + KEPT_FOR_MS, 5)).toEqual({ verified: 2, retry: 0 });
  });

  it('purges expired files and their derivatives, records verified cleanup, and retries what it could not verify', async () => {
    h = await harness();
    const id = await newConversation(h);
    const file = await upload(id);
    const key = (await h.db.admin<{ object_key: string }>('SELECT object_key FROM idk.attachments WHERE id = $1', [file]))[0]?.object_key ?? '';
    await h.objects.put('derived/preview-1', new Uint8Array([1]), 'image/png');
    await h.db.admin(`INSERT INTO idk.attachment_objects (attachment_id, object_key, kind) VALUES ($1, 'derived/preview-1', 'preview')`, [file]);
    expect(await purgeExpiredAttachments(h.db, h.objects, START + DAY)).toEqual({ verified: 0, retry: 0 });
    h.objects.failRemovals = true;
    expect(await purgeExpiredAttachments(h.db, h.objects, START + KEPT_FOR_MS)).toEqual({ verified: 0, retry: 1 });
    expect((await h.db.admin<{ cleanup_verified_at: unknown }>('SELECT cleanup_verified_at FROM idk.attachments WHERE id = $1', [file]))[0]?.cleanup_verified_at).toBeNull();
    h.objects.failRemovals = false;
    expect(await purgeExpiredAttachments(h.db, h.objects, START + KEPT_FOR_MS)).toEqual({ verified: 1, retry: 0 });
    expect(h.objects.objects.has(key)).toBe(false);
    expect(h.objects.objects.has('derived/preview-1')).toBe(false);
    const row = (await h.db.admin<{ state: string; cleanup_verified_at: Date | null }>('SELECT state, cleanup_verified_at FROM idk.attachments WHERE id = $1', [file]))[0];
    expect(row?.state).toBe('purged');
    expect(row?.cleanup_verified_at).not.toBeNull();
    expect(await h.db.admin('SELECT * FROM idk.attachment_objects WHERE attachment_id = $1', [file])).toEqual([]);
  });

  it('removes a file now when its owner asks, and with its conversation', async () => {
    h = await harness();
    const id = await newConversation(h);
    const first = await upload(id);
    const second = await upload(id);
    expect((await h.call('ana', 'DELETE', `/v1/attachments/${first}`)).status).toBe(200);
    expect((await h.call('ana', 'GET', `/v1/attachments/${first}`)).status).toBe(404);
    expect(h.objects.objects.size).toBe(1);
    await h.call('ana', 'DELETE', `/v1/conversations/${id}`);
    expect(h.objects.objects.size).toBe(0);
    const states = await h.db.admin<{ state: string }>('SELECT state FROM idk.attachments WHERE id = ANY($1::uuid[])', [[first, second]]);
    expect(states.map((s) => s.state)).toEqual(['purged', 'purged']);
  });

  it('deletes a removed file’s name with its key; a file that only expired keeps its name', async () => {
    h = await harness();
    const id = await newConversation(h);
    const removed = await upload(id);
    const expired = await upload(id);
    expect((await h.call('ana', 'DELETE', `/v1/attachments/${removed}`)).status).toBe(200);
    expect(await purgeExpiredAttachments(h.db, h.objects, START + KEPT_FOR_MS)).toEqual({ verified: 1, retry: 0 });
    const names = async () => Object.fromEntries((await h.db.admin<{ id: string; named: boolean }>(
      'SELECT id, name_enc IS NOT NULL AS named FROM idk.attachments WHERE id = ANY($1::uuid[])', [[removed, expired]]))
      .map((row) => [row.id, row.named]));
    expect(await names()).toEqual({ [removed]: false, [expired]: true });
    // Deleting the conversation takes the expired file's name too, though its bytes were already gone.
    await h.call('ana', 'DELETE', `/v1/conversations/${id}`);
    expect(await names()).toEqual({ [removed]: false, [expired]: false });
  });
});
}
