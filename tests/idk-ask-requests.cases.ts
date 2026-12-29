import { beforeAll, describe, expect, it } from 'vitest';
import type { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import { DRAFT_PURPOSE } from '../src/service/ask-rock/prompts.js';
import { filingModeFromEnv } from '../src/service/idk/ask/config.js';
import type { IdkAskTemplate } from '../src/service/idk/ask/dependencies.js';
import { safeReturnPath } from '../src/service/idk/ask/connections.js';
import {
  clientKey,
  confirmedDraft,
  connect,
  fakeAuthorizer,
  harness as makeHarness,
  issueTemplate,
  json,
  newConversation,
  readUntil,
  turn,
  type Harness,
} from './idk-ask-support.js';

let h: Harness;
let db: PgliteDatabase;
const harness = (options: Parameters<typeof makeHarness>[0] = {}) => makeHarness({ ...options, db });

/** Waits for something another request is doing, a few milliseconds at a time. */
async function until(test: () => boolean): Promise<void> {
  for (let tries = 0; !test(); tries++) {
    if (tries > 400) throw new Error('Timed out waiting.');
    await new Promise((done) => setTimeout(done, 5));
  }
}

const artifactOf = async (id: string) => (await json(await h.call('ana', 'GET', `/v1/conversations/${id}`))).conversation.artifact;
const FIRST_SUBMISSION = 'synthetic-submission-one';
const submit = (id: string, artifact: { revision?: unknown; fingerprint?: unknown }, idempotencyKey = FIRST_SUBMISSION) =>
  h.call('ana', 'POST', `/v1/conversations/${id}/request/submit`, { revision: artifact.revision, fingerprint: artifact.fingerprint, idempotencyKey });

/** Registered by tests/idk-ask.test.ts, which owns the one database these run against. */
export function requestCases(shared: () => PgliteDatabase): void {
beforeAll(() => { db = shared(); });
describe('drafting and confirming', () => {
  it('reaches ready for review, and a confirmation names destination, acting-as and files', async () => {
    h = await harness();
    const { artifact, confirmed } = await confirmedDraft(h);
    expect(artifact.state).toBe('ready_for_review');
    expect(confirmed.destination).toEqual({ provider: 'basecamp', project: 'Synthetic Tech', list: 'Synthetic issues' });
    expect(confirmed.actingAs).toEqual({ displayName: 'Ana in Synthetic Basecamp' });
    expect(confirmed.files).toEqual([]);
  });

  it('any edit bumps the revision and voids the confirmation, so the old one cannot be filed', async () => {
    h = await harness();
    const { id, artifact } = await confirmedDraft(h);
    const edited = await json(await h.call('ana', 'PATCH', `/v1/conversations/${id}/request`,
      { revision: artifact.revision, fields: { link: 'https://checkin.example.test' } }));
    expect(edited.artifact.revision).toBe(artifact.revision + 1);
    expect(edited.artifact.fingerprint).not.toBe(artifact.fingerprint);
    const stale = await submit(id, artifact);
    expect(stale.status).toBe(409);
    expect(await json(stale)).toMatchObject({ error: 'not_confirmed' });
    // Confirming the old revision is refused too; the new one can be confirmed.
    expect((await h.call('ana', 'POST', `/v1/conversations/${id}/request/confirm`, { revision: artifact.revision, fingerprint: artifact.fingerprint })).status).toBe(409);
    expect((await h.call('ana', 'POST', `/v1/conversations/${id}/request/confirm`,
      { revision: edited.artifact.revision, fingerprint: edited.artifact.fingerprint })).status).toBe(200);
    expect(h.filing.requests).toHaveLength(0);
  });

  it('a turn that changes the draft also voids the confirmation', async () => {
    h = await harness();
    const { id, artifact } = await confirmedDraft(h);
    await turn(h, id, 'Actually it shows an error on every device');
    expect((await submit(id, artifact)).status).toBe(409);
  });

  it('refuses edits to an attestation and to keys the template does not have', async () => {
    h = await harness();
    const id = await newConversation(h);
    await turn(h, id, 'The check-in page is broken');
    const artifact = await artifactOf(id);
    for (const fields of [{ 'head-approved': 'yes' }, { invented: 'x' }]) {
      expect((await h.call('ana', 'PATCH', `/v1/conversations/${id}/request`, { revision: artifact.revision, fields })).status).toBe(422);
    }
  });

  it('refuses to confirm without a delegated connection, and says reconnect', async () => {
    h = await harness();
    const id = await newConversation(h);
    await turn(h, id, 'The check-in page is broken');
    await turn(h, id, 'It shows an error on load');
    const artifact = await artifactOf(id);
    const response = await h.call('ana', 'POST', `/v1/conversations/${id}/request/confirm`, { revision: artifact.revision, fingerprint: artifact.fingerprint });
    expect(response.status).toBe(409);
    expect(await json(response)).toMatchObject({ error: 'not_connected', action: 'reconnect' });
  });
});

describe('filing', () => {
  it('says plainly that filing is not switched on, and sends nothing', async () => {
    h = await harness({ filing: 'disabled' });
    const { id, artifact } = await confirmedDraft(h);
    const response = await submit(id, artifact);
    expect(response.status).toBe(503);
    expect(await json(response)).toMatchObject({ error: 'filing_disabled' });
    expect(h.filing.requests).toHaveLength(0);
    expect(filingModeFromEnv({})).toBe('disabled');
    expect(() => filingModeFromEnv({ IDK_FILING: 'on' })).toThrow();
  });

  it('files once, with a read-back receipt, as the person, with the stable dedupe key', async () => {
    h = await harness();
    const { id, artifact } = await confirmedDraft(h);
    const filed = await json(await submit(id, artifact));
    expect(filed.artifact).toMatchObject({ state: 'submitted', receipt: { reference: 'https://requests.example.test/todos/9000' } });
    expect(h.filing.requests).toHaveLength(1);
    expect(h.filing.requests[0]).toMatchObject({ accessToken: 'synthetic-token-good-code', title: 'The check-in page is broken',
      target: { account: '1000001', container: '2000002', list: '3000003' } });
    expect(h.filing.requests[0]?.dedupeKey).toMatch(/^[a-f0-9]{64}$/);
  });

  it('asks for a new confirmation when Basecamp was connected again after the request was confirmed', async () => {
    h = await harness();
    const { id, artifact } = await confirmedDraft(h);
    // Connected again, perhaps as someone else, a second after the confirmation.
    await h.db.admin(`UPDATE idk.delegated_grants SET display_name = 'Someone else in Synthetic Basecamp',
      granted_at = (SELECT confirmed_at FROM idk.request_drafts WHERE conversation_id = $1) + interval '1 second'
      WHERE provider = 'basecamp'`, [id]);
    const refused = await submit(id, artifact);
    expect(refused.status).toBe(409);
    expect(await json(refused)).toMatchObject({ error: 'not_confirmed' });
    expect(h.filing.requests).toHaveLength(0);
    h.clock.t += 2000;
    const again = await json(await h.call('ana', 'POST', `/v1/conversations/${id}/request/confirm`,
      { revision: artifact.revision, fingerprint: artifact.fingerprint }));
    expect(again.actingAs).toEqual({ displayName: 'Someone else in Synthetic Basecamp' });
    expect((await submit(id, artifact)).status).toBe(200);
    expect(h.filing.requests).toHaveLength(1);
  });

  it('files once for a duplicate submit with the same idempotency key, even while the first is in flight', async () => {
    h = await harness();
    const { id, artifact } = await confirmedDraft(h);
    let release!: () => void;
    h.filing.heldFile = new Promise((resolve) => { release = resolve; });
    const first = submit(id, artifact, 'idempotency-key-same');
    await new Promise((resolve) => setTimeout(resolve, 50));
    const second = await json(await submit(id, artifact, 'idempotency-key-same'));
    expect(second.filing).toBe('pending');
    release();
    await first;
    const third = await json(await submit(id, artifact, 'idempotency-key-same'));
    expect(third.filing).toBe('filed');
    // Another key for the same draft is refused: it is already filed.
    expect((await submit(id, artifact, 'idempotency-key-other')).status).toBe(409);
    expect(h.filing.requests).toHaveLength(1);
  });

  it('asks for a status check on a filing left pending by a request that died, instead of showing it as filing forever', async () => {
    h = await harness();
    const { id, artifact } = await confirmedDraft(h);
    // The send never answers, as when the function that ran it was stopped.
    h.filing.heldFile = new Promise(() => {});
    void submit(id, artifact, 'idempotency-key-abandoned');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await artifactOf(id)).toMatchObject({ state: 'submitting' });
    h.clock.t += 16 * 60 * 1000;
    expect(await artifactOf(id)).toMatchObject({ state: 'action_required', problem: { action: 'check_status' } });
  });

  it('a late turn cannot change a request that is being filed or was filed', async () => {
    h = await harness();
    const { id, artifact } = await confirmedDraft(h);
    // A turn starts and takes its claim, then waits on the model while the person files.
    const release = h.model.holdNext(DRAFT_PURPOSE);
    const late = await h.call('ana', 'POST', `/v1/conversations/${id}/turns`, { clientKey: clientKey(), text: 'Change it: it shows an error only on tablets' });
    const partial = await readUntil(late, (e) => e.event === 'step');
    expect((await submit(id, artifact)).status).toBe(200);
    release();
    await partial.rest();
    const after = await artifactOf(id);
    expect(after).toMatchObject({ state: 'submitted', revision: artifact.revision });
    expect(after.fields.find((f: { key: string }) => f.key === 'details').value).toBe('It shows a synthetic error on load');
  });

  it('a late turn whose claim went stale when the person confirmed writes nothing', async () => {
    h = await harness();
    const id = await newConversation(h);
    await turn(h, id, 'The check-in page is broken');
    await turn(h, id, 'It shows an error on load');
    await connect(h);
    const ready = await artifactOf(id);
    const release = h.model.holdNext(DRAFT_PURPOSE);
    const late = await h.call('ana', 'POST', `/v1/conversations/${id}/turns`, { clientKey: clientKey(), text: 'It shows an error on tablets' });
    const partial = await readUntil(late, (e) => e.event === 'step');
    expect((await h.call('ana', 'POST', `/v1/conversations/${id}/request/confirm`, { revision: ready.revision, fingerprint: ready.fingerprint })).status).toBe(200);
    release();
    await partial.rest();
    // Still the confirmed revision: the late turn's proposal was dropped, and it can be filed.
    expect((await artifactOf(id)).revision).toBe(ready.revision);
    expect((await submit(id, ready)).status).toBe(200);
  });

  it('an uncertain filing blocks refiling, and a negative lookup alone does not unblock it', async () => {
    h = await harness();
    const { id, artifact } = await confirmedDraft(h);
    h.filing.next = 'uncertain-before-create';
    const sent = await json(await submit(id, artifact));
    expect(sent.artifact).toMatchObject({ state: 'action_required', problem: { action: 'check_status' } });
    // Another submission, even with a fresh key, is refused while uncertain.
    const again = await submit(id, artifact, 'idempotency-key-0002');
    expect(again.status).toBe(409);
    expect(await json(again)).toMatchObject({ error: 'filing_unresolved', action: 'check_status' });
    // The search finds nothing, inside the window: still blocked.
    const status = await json(await h.call('ana', 'GET', `/v1/conversations/${id}/request/status`));
    expect(status.filing).toBe('uncertain');
    expect((await submit(id, artifact, 'idempotency-key-0003')).status).toBe(409);
    // An incomplete search after the window does not unblock it either.
    h.clock.t += 2 * 60 * 60 * 1000;
    h.filing.lookup = 'unknown';
    expect((await json(await h.call('ana', 'GET', `/v1/conversations/${id}/request/status`))).filing).toBe('uncertain');
    // After the window AND a complete negative search: failed, and it may be filed again.
    h.filing.lookup = 'honest';
    const settled = await json(await h.call('ana', 'GET', `/v1/conversations/${id}/request/status`));
    expect(settled.filing).toBe('failed');
    expect(settled.artifact.problem.action).toBe('retry');
    const refiled = await json(await submit(id, artifact, 'idempotency-key-0004'));
    expect(refiled.artifact.state).toBe('submitted');
    // Every attempt at the same content carried the same dedupe key.
    expect(new Set(h.filing.requests.map((r) => r.dedupeKey)).size).toBe(1);
  });

  it('reconciles an uncertain filing that did land into filed, from the record read back', async () => {
    h = await harness();
    const { id, artifact } = await confirmedDraft(h);
    h.filing.next = 'uncertain-after-create';
    await submit(id, artifact);
    const status = await json(await h.call('ana', 'GET', `/v1/conversations/${id}/request/status`));
    expect(status.filing).toBe('filed');
    expect(status.artifact).toMatchObject({ state: 'submitted', receipt: { reference: 'https://requests.example.test/todos/9000' } });
    expect(h.filing.requests).toHaveLength(1);
  });

  it('looks for an uncertain filing where it was sent, after the request list changed', async () => {
    h = await harness();
    const { id, artifact } = await confirmedDraft(h);
    h.filing.next = 'uncertain-after-create';
    await submit(id, artifact);
    // The template now files to another list. The request already sent is still in the first one.
    const moved = { ...issueTemplate(), filingTarget: { account: '1000001', container: '2000002', list: '3000004' } };
    (h.deps.templates as { list: () => Promise<IdkAskTemplate[]> }).list = () => Promise.resolve([moved]);
    h.clock.t += 2 * 60 * 60 * 1000;
    const status = await json(await h.call('ana', 'GET', `/v1/conversations/${id}/request/status`));
    expect(status.filing).toBe('filed');
    expect(h.filing.requests).toHaveLength(1);
  });

  it('a lookup that started before a retry does not mark the retry failed', async () => {
    h = await harness();
    const { id, artifact } = await confirmedDraft(h);
    h.filing.next = 'uncertain-before-create';
    await submit(id, artifact);
    h.clock.t += 2 * 60 * 60 * 1000;
    // One check starts and waits on its search.
    let releaseFind!: () => void;
    h.filing.heldFind = new Promise((done) => { releaseFind = done; });
    const slowCheck = h.call('ana', 'GET', `/v1/conversations/${id}/request/status`);
    await until(() => h.filing.heldFind === null);
    // Another check settles it failed, and the person files again; that filing is on its way.
    expect((await json(await h.call('ana', 'GET', `/v1/conversations/${id}/request/status`))).filing).toBe('failed');
    let releaseFile!: () => void;
    h.filing.heldFile = new Promise((done) => { releaseFile = done; });
    const retry = submit(id, artifact, 'idempotency-key-0002');
    await until(() => h.filing.requests.length === 2);
    // The slow check finishes. It read the old attempt, so it changes nothing.
    releaseFind();
    await slowCheck;
    expect((await submit(id, artifact, 'idempotency-key-0003')).status).toBe(409);
    releaseFile();
    expect((await json(await retry)).artifact.state).toBe('submitted');
    expect(h.filing.requests).toHaveLength(2);
  });

  it('refuses a key already used for another request, instead of answering with that request’s filing', async () => {
    h = await harness();
    const first = await confirmedDraft(h);
    expect((await json(await submit(first.id, first.artifact, 'idempotency-key-shared'))).artifact.state).toBe('submitted');
    const second = await confirmedDraft(h);
    const reused = await submit(second.id, second.artifact, 'idempotency-key-shared');
    expect(reused.status).toBe(409);
    expect((await json(reused)).error).toBe('idempotency_key_reused');
    expect(h.filing.requests).toHaveLength(1);
    expect((await json(await submit(second.id, second.artifact, 'idempotency-key-own'))).artifact.state).toBe('submitted');
    expect(h.filing.requests).toHaveLength(2);
  });

  it('a definitive failure can be filed again with the same content', async () => {
    h = await harness();
    const { id, artifact } = await confirmedDraft(h);
    h.filing.next = 'fail';
    const failed = await json(await submit(id, artifact));
    // Nothing was created, so the request is ready to file again, with the reason beside it.
    expect(failed.artifact).toMatchObject({ state: 'ready_for_review', problem: { action: 'retry' } });
    const read = await artifactOf(id);
    expect(read).toMatchObject({ state: 'ready_for_review', problem: { action: 'retry' } });
    // The page confirms again before filing, and that works.
    const confirmed = await h.call('ana', 'POST', `/v1/conversations/${id}/request/confirm`, { revision: read.revision, fingerprint: read.fingerprint });
    expect(confirmed.status).toBe(200);
    const again = await json(await submit(id, artifact, 'idempotency-key-0005'));
    expect(again.artifact.state).toBe('submitted');
  });
});

describe('the delegated connection', () => {
  it('connects through a single-use state bound to the person, keeping tokens only in the secret store', async () => {
    h = await harness();
    expect((await json(await h.call('ana', 'GET', '/v1/connections/basecamp'))).status).toBe('not_connected');
    const started = await json(await h.call('ana', 'POST', '/v1/connections/basecamp/start', { return: '/ask' }));
    const url = new URL(started.authorizeUrl as string);
    const state = url.searchParams.get('state') ?? '';
    expect(url.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/);
    // Ben cannot finish Ana's sign-in.
    const stolen = await h.call('ben', 'GET', `/v1/connections/basecamp/callback?code=good-code&state=${state}`);
    expect(stolen.headers.get('location')).toBe('/?connection=failed');
    const done = await h.call('ana', 'GET', `/v1/connections/basecamp/callback?code=good-code&state=${state}`);
    expect(done.status).toBe(303);
    expect(done.headers.get('location')).toBe('/ask?connection=connected');
    // The verifier sent at exchange is the one behind the challenge.
    const verifier = fakeAuthorizer.exchanged.at(-1)?.codeVerifier ?? '';
    const { createHash } = await import('node:crypto');
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(url.searchParams.get('code_challenge'));
    // A state is used once.
    const replay = await h.call('ana', 'GET', `/v1/connections/basecamp/callback?code=good-code&state=${state}`);
    expect(replay.headers.get('location')).toBe('/?connection=failed');
    expect(await json(await h.call('ana', 'GET', '/v1/connections/basecamp'))).toEqual({ status: 'connected', account: 'Ana in Synthetic Basecamp' });
    const grant = await h.db.admin<{ secret_ref: string }>(`SELECT secret_ref FROM idk.delegated_grants WHERE owner_id = 'person:synthetic-ana'`);
    expect(JSON.stringify(grant)).not.toContain('synthetic-token');
    expect(h.secrets.values.get(grant[0]?.secret_ref ?? '')).toContain('synthetic-token-good-code');
    await h.call('ana', 'DELETE', '/v1/connections/basecamp');
    expect((await json(await h.call('ana', 'GET', '/v1/connections/basecamp'))).status).toBe('not_connected');
    expect(h.secrets.values.has(grant[0]?.secret_ref ?? '')).toBe(false);
  });

  it('shows the connection as not connected once its token is gone, so the person connects again', async () => {
    h = await harness();
    await connect(h);
    expect((await json(await h.call('ana', 'GET', '/v1/connections/basecamp'))).status).toBe('connected');
    const grant = await h.db.admin<{ secret_ref: string }>(`SELECT secret_ref FROM idk.delegated_grants WHERE owner_id = 'person:synthetic-ana'`);
    // The token ran out and was purged; the grant row is still there.
    h.secrets.values.delete(grant[0]?.secret_ref ?? '');
    expect((await json(await h.call('ana', 'GET', '/v1/connections/basecamp'))).status).toBe('reconnect_required');
  });

  it('returns a canceled connection to the original settings section, with the result in the query', async () => {
    h = await harness();
    const started = await json(await h.call('ana', 'POST', '/v1/connections/basecamp/start', {
      return: '/you?tab=account&connection=failed#basecamp',
    }));
    const state = new URL(started.authorizeUrl as string).searchParams.get('state') ?? '';
    const canceled = await h.call('ana', 'GET', `/v1/connections/basecamp/callback?error=access_denied&state=${state}`);
    expect(canceled.headers.get('location')).toBe('/you?tab=account&connection=denied#basecamp');
    expect((await json(await h.call('ana', 'GET', '/v1/connections/basecamp'))).status).toBe('not_connected');
  });

  it('lets a request that waited for the connection be filed once the person connects again', async () => {
    h = await harness();
    const { id, artifact } = await confirmedDraft(h);
    const grant = await h.db.admin<{ secret_ref: string }>(`SELECT secret_ref FROM idk.delegated_grants WHERE owner_id = 'person:synthetic-ana'`);
    h.secrets.values.delete(grant[0]?.secret_ref ?? '');
    const refused = await json(await submit(id, artifact));
    expect(refused.artifact).toMatchObject({ state: 'action_required', problem: { action: 'reconnect' } });
    await connect(h);
    const after = await artifactOf(id);
    expect(after).toMatchObject({ state: 'ready_for_review', problem: null });
    expect((await json(await submit(id, artifact, 'idempotency-key-0006'))).artifact.state).toBe('submitted');
  });

  it('returns only to same-origin paths', () => {
    expect(safeReturnPath('/ask?x=1')).toBe('/ask?x=1');
    expect(safeReturnPath('//evil.example.test')).toBe('/');
    expect(safeReturnPath('https://evil.example.test')).toBe('/');
  });
});
}
