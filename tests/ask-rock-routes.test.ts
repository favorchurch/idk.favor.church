import { describe, expect, it } from 'vitest';
import { createModelGateway, ModelAccessError, ModelProviderError, ModelSpendLimitError, type ModelGateway } from '../src/model-gateway/gateway.js';
import { MockModelProvider } from '../src/model-gateway/mock-provider.js';
import {
  AskRockDraftResponseSchema,
  AskRockReadinessSchema,
  AskRockTurnEventSchema,
  createAskRockRoutes,
  DECLINE_TEXT,
  DRAFT_PURPOSE,
  SCOPE_PURPOSE,
  type AskRockArtifact,
  type AskRockCaller,
  type AskRockDependencies,
  type AskRockTurnEvent,
} from '../src/service/ask-rock/index.js';
import { createService } from '../src/service/router.js';
import { InMemoryAskRockFiler, StaticTemplateCatalog, syntheticIssueTemplate } from '../src/testing/ask-rock-doubles.js';
import { InMemoryStateStore } from '../src/testing/in-memory-state-store.js';
import { StateStoreUnavailableError, type StateStore } from '../src/ports/state-store.js';

const ORIGIN = 'https://rock-page.example.test';
const HOST = 'https://ask.example.test';
const ALEX: AskRockCaller = { kind: 'internal', viewer: { rockPersonId: '9001', displayName: 'Alex Synthetic' } };
const SAM: AskRockCaller = { kind: 'internal', viewer: { rockPersonId: '9002', displayName: 'Sam Synthetic' } };

const DRAFT_ANSWER = JSON.stringify({
  reply: 'Thanks. Where does this happen?',
  templateId: 'synthetic-issue',
  fields: { summary: 'Team page shows last week', details: 'It still lists last week’s roster.', 'head-approved': 'yes' },
  unknowns: [{ key: 'link', question: 'Which page is it?' }],
});

interface Harness {
  call: (path: string, init?: { method?: string; body?: unknown; origin?: string | null }) => Promise<Response>;
  setCaller: (caller: AskRockCaller) => void;
  mock: MockModelProvider;
  filer: InMemoryAskRockFiler;
  catalog: StaticTemplateCatalog;
}

function harness(
  options: {
    script?: Record<string, string>;
    gateway?: ModelGateway | null;
    filer?: boolean;
    verified?: boolean;
    store?: StateStore;
    now?: () => number;
    identify?: () => Promise<AskRockCaller>;
  } = {},
): Harness {
  let caller: AskRockCaller = ALEX;
  let id = 0;
  const mock = new MockModelProvider(
    options.script ?? { [SCOPE_PURPOSE]: '{"kind":"in_scope"}', [DRAFT_PURPOSE]: DRAFT_ANSWER },
  );
  const gateway =
    options.gateway === undefined ? createModelGateway({ env: { RI_ENVIRONMENT: 'test' }, mockProvider: mock }) : options.gateway;
  const filer = new InMemoryAskRockFiler(() => Date.parse('2026-12-02T08:00:00Z'));
  const catalog = new StaticTemplateCatalog([
    syntheticIssueTemplate(
      options.verified === false
        ? {}
        : { destination: { provider: 'basecamp', project: 'Synthetic sandbox', list: 'Synthetic list', verified: true } },
    ),
  ]);
  const deps: AskRockDependencies = {
    environment: 'test',
    allowedOrigin: ORIGIN,
    store: options.store ?? new InMemoryStateStore(),
    identify: options.identify ?? (() => Promise.resolve(caller)),
    templates: catalog,
    gateway,
    model: 'synthetic-model',
    filer: options.filer === false ? null : filer,
    now: options.now ?? (() => Date.parse('2026-12-02T08:00:00Z')),
    newId: () => `id-${String((id += 1))}`,
  };
  const handler = createService({ environment: 'test', modelMode: 'mock', routes: createAskRockRoutes(deps) });
  return {
    mock,
    filer,
    catalog,
    setCaller: (next) => {
      caller = next;
    },
    call: (path, init = {}) => {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      const origin = init.origin === undefined ? ORIGIN : init.origin;
      if (origin !== null) headers['origin'] = origin;
      return handler(
        new Request(`${HOST}/v1/ask-rock${path}`, {
          method: init.method ?? 'GET',
          headers,
          ...(init.body === undefined || init.method === undefined || init.method === 'GET' ? {} : { body: JSON.stringify(init.body) }),
        }),
      );
    },
  };
}

/** Read an event stream the way the page does, and check every event against the contract. */
async function events(response: Response): Promise<AskRockTurnEvent[]> {
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  const text = await response.text();
  return text
    .split('\n\n')
    .filter((block) => block.trim() !== '')
    .map((block) => {
      const name = /^event: (.+)$/m.exec(block)?.[1];
      const data = /^data: (.+)$/m.exec(block)?.[1] ?? '{}';
      return AskRockTurnEventSchema.parse({ event: name, data: JSON.parse(data) });
    });
}

const turn = (h: Harness, message: string, clientTurnId = 'turn-1', conversationId: string | null = null) =>
  h.call('/turns', { method: 'POST', body: { conversationId, clientTurnId, message } });

async function startDraft(h: Harness): Promise<AskRockArtifact> {
  const list = await events(await turn(h, 'The team page shows last week'));
  const update = list.find((event) => event.event === 'artifact.updated');
  if (update?.event !== 'artifact.updated') throw new Error('no artifact');
  return update.data.artifact;
}

const edit = (h: Harness, artifact: AskRockArtifact, key: string, value: string, baseRevision = artifact.revision) =>
  h.call(`/drafts/${artifact.draftId}/fields/${key}`, { method: 'PATCH', body: { value, baseRevision } });

describe('who may call Ask Rock', () => {
  const paths: Array<[string, string]> = [
    ['GET', '/readiness'],
    ['POST', '/turns'],
    ['GET', '/drafts/id-1'],
    ['PATCH', '/drafts/id-1/fields/summary'],
    ['POST', '/drafts/id-1/submissions'],
  ];

  it.each(paths)('answers 401 to %s %s when nobody is signed in, and 403 to someone who cannot see internal Rock', async (method, path) => {
    const h = harness();
    h.setCaller({ kind: 'anonymous' });
    expect((await h.call(path, { method, body: {} })).status).toBe(401);
    h.setCaller({ kind: 'no_internal_access' });
    expect((await h.call(path, { method, body: {} })).status).toBe(403);
  });

  it('answers the Rock page origin’s preflight with credentials allowed', async () => {
    const response = await harness().call('/turns', { method: 'OPTIONS' });
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(response.headers.get('access-control-allow-credentials')).toBe('true');
  });

  it('refuses any other origin, and a change with no origin at all, before identifying anyone', async () => {
    const h = harness();
    expect((await h.call('/readiness', { origin: 'https://elsewhere.example.test' })).status).toBe(403);
    expect((await h.call('/turns', { method: 'POST', origin: null, body: {} })).status).toBe(403);
    expect(h.mock.calls).toHaveLength(0);
  });
});

describe('readiness', () => {
  it('says who is signed in, that replies are scripted in mock mode, and what is not set up', async () => {
    const response = await harness({ filer: false }).call('/readiness');
    const body = AskRockReadinessSchema.parse(await response.json());
    expect(body.viewer).toEqual({ displayName: 'Alex Synthetic' });
    expect(body.conversation.status).toBe('available');
    expect(body.conversation.reason).toMatch(/scripted/);
    expect(body.connectors.basecamp.status).toBe('unavailable');
    expect(body.history.supported).toBe(false);
  });

  it('says conversation is off when the deployment has no gateway', async () => {
    const body = AskRockReadinessSchema.parse(await (await harness({ gateway: null }).call('/readiness')).json());
    expect(body.conversation.status).toBe('unavailable');
  });
});

describe('a turn', () => {
  it('streams the contract’s events in order, and the draft it built', async () => {
    const h = harness();
    const list = await events(await turn(h, 'The team page shows last week'));
    expect(list.map((event) => event.event)).toEqual([
      'turn.started',
      'activity',
      'activity',
      'activity',
      'activity',
      'artifact.updated',
      'message.delta',
      'turn.completed',
    ]);
    const artifact = list.find((event) => event.event === 'artifact.updated');
    expect(artifact?.event === 'artifact.updated' && artifact.data.artifact.state).toBe('needs_information');
  });

  it('never lets a model state an attestation for the requester', async () => {
    const artifact = await startDraft(harness());
    const attestation = artifact.fields.find((field) => field.key === 'head-approved');
    expect(attestation?.value).toBe('');
    expect(attestation?.provenance).toBeNull();
  });

  it('marks what the model wrote as a suggestion, never as the requester’s words', async () => {
    const artifact = await startDraft(harness());
    expect(artifact.fields.find((field) => field.key === 'summary')?.provenance).toBe('model-suggested');
  });

  it('declines an unrelated message in one fixed line, with a scope notice, no draft and no drafting call', async () => {
    const h = harness({ script: { [SCOPE_PURPOSE]: '{"kind":"unrelated"}' } });
    const list = await events(await turn(h, 'Write my sermon intro'));
    expect(list.map((event) => event.event)).toEqual([
      'turn.started',
      'activity',
      'activity',
      'message.delta',
      'scope',
      'turn.completed',
    ]);
    expect(list).toContainEqual({ event: 'message.delta', data: { text: DECLINE_TEXT.unrelated } });
    expect(list).toContainEqual({ event: 'scope', data: { kind: 'unrelated' } });
    expect(h.mock.calls.map((call) => call.purpose)).toEqual([SCOPE_PURPOSE]);
  });

  it('answers a retried turn once, from what the first attempt said, without another model call', async () => {
    const h = harness();
    const first = await (await turn(h, 'The team page shows last week')).text();
    const callsAfterFirst = h.mock.calls.length;
    const second = await (await turn(h, 'The team page shows last week')).text();
    expect(second).toBe(first);
    expect(h.mock.calls).toHaveLength(callsAfterFirst);
  });

  it('fails retryably when the model’s answer cannot be read, and lets the same turn be tried again', async () => {
    const h = harness({ script: { [SCOPE_PURPOSE]: 'not json' } });
    const list = await events(await turn(h, 'Hello'));
    expect(list.at(-1)).toMatchObject({ event: 'turn.failed', data: { code: 'reply_unreadable', retryable: true } });
    await turn(h, 'Hello');
    expect(h.mock.calls).toHaveLength(2);
  });

  it('tells the person they can file by hand when the monthly limit is reached', async () => {
    const gateway: ModelGateway = {
      access: { mode: 'mock', environment: 'test' } as ModelGateway['access'],
      complete: () =>
        Promise.reject(new ModelSpendLimitError(120, 120, new Date('2026-11-23T00:00:00Z'), new Date('2026-12-23T00:00:00Z'))),
    };
    const list = await events(await turn(harness({ gateway }), 'The team page shows last week'));
    expect(list.at(-1)).toMatchObject({ event: 'turn.failed', data: { code: 'spend_limit', retryable: false } });
  });

  it('tells the person Ask Rock is busy when the model is rate limited, and lets them retry', async () => {
    const gateway: ModelGateway = {
      access: { mode: 'mock', environment: 'test' } as ModelGateway['access'],
      complete: () => Promise.reject(new ModelProviderError('rate_limited', true, 429)),
    };
    const list = await events(await turn(harness({ gateway }), 'The team page shows last week'));
    expect(list.at(-1)).toMatchObject({ event: 'turn.failed', data: { code: 'busy', retryable: true } });
  });

  it('says plainly when the gateway refuses (for example an unarmed ledger), and does not invite retries', async () => {
    const gateway: ModelGateway = {
      access: { mode: 'mock', environment: 'test' } as ModelGateway['access'],
      complete: () => Promise.reject(new ModelAccessError('The usage ledger is not armed.')),
    };
    const list = await events(await turn(harness({ gateway }), 'The team page shows last week'));
    expect(list.at(-1)).toMatchObject({ event: 'turn.failed', data: { code: 'model_unavailable', retryable: false } });
  });

  it('frees a turn whose store failed mid-way, so the same turn can be retried', async () => {
    const inner = new InMemoryStateStore();
    let failConversationReads = true;
    const store: StateStore = {
      get: (key) =>
        failConversationReads && key.startsWith('ask-rock:conversation:')
          ? Promise.reject(new Error('store timed out'))
          : inner.get(key),
      set: (key, value, options) => inner.set(key, value, options),
      setIfAbsent: (key, value, options) => inner.setIfAbsent(key, value, options),
      delete: (key) => inner.delete(key),
      applyIfUnchanged: (change) => inner.applyIfUnchanged(change),
    };
    const h = harness({ store });
    const list = await events(await turn(h, 'The team page shows last week'));
    const conversationId = list[0]?.event === 'turn.started' ? list[0].data.conversationId : '';
    await expect(turn(h, 'More detail', 'turn-2', conversationId)).rejects.toThrow(/store timed out/);
    failConversationReads = false;
    const retried = await events(await turn(h, 'More detail', 'turn-2', conversationId));
    expect(retried.at(-1)?.event).toBe('turn.completed');
  });

  it('goes on with a turn whose claim was stored though the store timed out answering', async () => {
    const inner = new InMemoryStateStore();
    let timeOutOnce = true;
    const store: StateStore = {
      get: (key) => inner.get(key),
      set: (key, value, options) => inner.set(key, value, options),
      setIfAbsent: async (key, value, options) => {
        const stored = await inner.setIfAbsent(key, value, options);
        if (timeOutOnce && key.startsWith('ask-rock:turn:')) {
          timeOutOnce = false;
          throw new Error('store timed out');
        }
        return stored;
      },
      delete: (key) => inner.delete(key),
      applyIfUnchanged: (change) => inner.applyIfUnchanged(change),
    };
    const h = harness({ store });
    const list = await events(await turn(h, 'The team page shows last week'));
    expect(list.at(-1)?.event).toBe('turn.completed');
  });

  it('answers 422, not a crash, for a draft whose template has been retired', async () => {
    const h = harness();
    const artifact = await startDraft(h);
    h.catalog.templates = [];
    const response = await h.call(`/drafts/${artifact.draftId}`);
    expect(response.status).toBe(422);
  });

  it('does not ask again about a field the requester has answered themselves', async () => {
    const h = harness();
    const first = await events(await turn(h, 'The team page shows last week'));
    const started = first[0];
    const conversationId = started?.event === 'turn.started' ? started.data.conversationId : '';
    const update = first.find((e) => e.event === 'artifact.updated');
    if (update?.event !== 'artifact.updated') throw new Error('no artifact');
    // The person answers the open question by editing the field.
    const ready = AskRockDraftResponseSchema.parse(await (await edit(h, update.data.artifact, 'link', 'https://site.example.test/team')).json()).artifact;
    expect(ready.state).toBe('ready_for_review');
    // The model's next answer still asks about it, as one written before the edit would.
    const next = await events(await turn(h, 'One more detail', 'turn-2', conversationId));
    const after = next.find((e) => e.event === 'artifact.updated');
    if (after?.event !== 'artifact.updated') throw new Error('no artifact');
    expect(after.data.artifact.state).toBe('ready_for_review');
  });

  it('keeps a conversation on its new draft after the model switches template', async () => {
    const answers = [
      DRAFT_ANSWER,
      JSON.stringify({ ...JSON.parse(DRAFT_ANSWER), templateId: 'synthetic-other' }),
      JSON.stringify({ ...JSON.parse(DRAFT_ANSWER), templateId: 'synthetic-other', reply: 'Noted.' }),
    ];
    const base = createModelGateway({
      env: { RI_ENVIRONMENT: 'test' },
      mockProvider: new MockModelProvider({ [SCOPE_PURPOSE]: '{"kind":"in_scope"}', [DRAFT_PURPOSE]: DRAFT_ANSWER }),
    });
    const gateway: ModelGateway = {
      ...base,
      async complete(request) {
        const result = await base.complete(request);
        return request.purpose === DRAFT_PURPOSE ? { ...result, text: answers.shift() ?? DRAFT_ANSWER } : result;
      },
    };
    const h = harness({ gateway });
    h.catalog.templates = [...h.catalog.templates, syntheticIssueTemplate({ id: 'synthetic-other', label: 'Another kind' })];
    const artifactOf = (list: AskRockTurnEvent[]) => {
      const update = list.find((e) => e.event === 'artifact.updated');
      if (update?.event !== 'artifact.updated') throw new Error('no artifact');
      return update.data.artifact;
    };
    const first = await events(await turn(h, 'The team page shows last week'));
    const started = first[0];
    const conversationId = started?.event === 'turn.started' ? started.data.conversationId : '';
    const switched = artifactOf(await events(await turn(h, 'Actually it is another kind', 'turn-2', conversationId)));
    const followUp = artifactOf(await events(await turn(h, 'One more detail', 'turn-3', conversationId)));
    expect(switched.draftId).not.toBe(artifactOf(first).draftId);
    expect(followUp.draftId).toBe(switched.draftId);
  });

  it('does not continue someone else’s conversation', async () => {
    const h = harness();
    const list = await events(await turn(h, 'The team page shows last week'));
    const started = list[0];
    const conversationId = started?.event === 'turn.started' ? started.data.conversationId : '';
    h.setCaller(SAM);
    const theirs = await events(await turn(h, 'Show me', 'turn-2', conversationId));
    expect(theirs.at(-1)).toMatchObject({ event: 'turn.failed', data: { code: 'conversation_not_found' } });
  });
});

describe('editing and reading a draft', () => {
  it('makes an edited value the requester’s own, and a later turn does not overwrite it', async () => {
    const h = harness();
    const artifact = await startDraft(h);
    const edited = AskRockDraftResponseSchema.parse(await (await edit(h, artifact, 'summary', 'My own words')).json());
    expect(edited.artifact.fields.find((field) => field.key === 'summary')).toMatchObject({
      value: 'My own words',
      provenance: 'requester-stated',
    });
    expect(edited.artifact.revision).toBe(artifact.revision + 1);
  });

  it('refuses an edit made against an older revision', async () => {
    const h = harness();
    const artifact = await startDraft(h);
    await edit(h, artifact, 'summary', 'First');
    expect((await edit(h, artifact, 'details', 'Second')).status).toBe(412);
  });

  it('refuses to edit an attestation in place', async () => {
    const h = harness();
    const artifact = await startDraft(h);
    expect((await edit(h, artifact, 'head-approved', 'yes')).status).toBe(422);
  });

  it('hides another person’s draft as if it did not exist', async () => {
    const h = harness();
    const artifact = await startDraft(h);
    h.setCaller(SAM);
    expect((await h.call(`/drafts/${artifact.draftId}`)).status).toBe(404);
    expect((await edit(h, artifact, 'summary', 'Taken over')).status).toBe(404);
  });
});

async function readyDraft(h: Harness): Promise<AskRockArtifact> {
  const artifact = await startDraft(h);
  const response = await edit(h, artifact, 'link', 'https://site.example.test/team');
  const ready = AskRockDraftResponseSchema.parse(await response.json()).artifact;
  expect(ready.state).toBe('ready_for_review');
  return ready;
}

const submit = (h: Harness, artifact: AskRockArtifact, fingerprint = artifact.contentFingerprint) =>
  h.call(`/drafts/${artifact.draftId}/submissions`, { method: 'POST', body: { confirmedContentFingerprint: fingerprint } });

describe('submitting', () => {
  it('files the confirmed content once and answers with the verified receipt', async () => {
    const h = harness();
    const ready = await readyDraft(h);
    const body = AskRockDraftResponseSchema.parse(await (await submit(h, ready)).json());
    expect(body.artifact.state).toBe('submitted');
    expect(body.artifact.receipt).toMatchObject({ verified: true, url: 'https://requests.example.test/synthetic/1' });
    expect([...h.filer.filed.values()][0]).toMatchObject({ title: 'Team page shows last week', viewer: { rockPersonId: '9001' } });
  });

  it('refuses to file a draft its conversation has moved on from, so one conversation never files two', async () => {
    const store = new InMemoryStateStore();
    const h = harness({ store });
    const ready = await readyDraft(h);
    // A template switch started a newer draft, and the conversation now points at it.
    const stored = JSON.parse((await store.get(`ask-rock:draft:${ready.draftId}`)) ?? '{}') as { conversationId: string };
    const key = `ask-rock:conversation:${stored.conversationId}`;
    const conversation = JSON.parse((await store.get(key)) ?? '{}') as Record<string, unknown>;
    await store.set(key, JSON.stringify({ ...conversation, draftId: 'synthetic-newer-draft' }));
    const refused = await submit(h, ready);
    expect(refused.status).toBe(409);
    expect(h.filer.calls).toBe(0);
  });

  it('never says to file by hand a request already sent, when its template has since been retired', async () => {
    const h = harness();
    const ready = await readyDraft(h);
    expect((await submit(h, ready)).status).toBe(200);
    h.catalog.templates = [];
    const read = await h.call(`/drafts/${ready.draftId}`);
    expect(read.status).toBe(409);
    const body = await read.json() as { message: string };
    expect(body.message).toMatch(/already sent/);
    expect(body.message).not.toMatch(/by hand/);
    // Sending it again files nothing.
    expect((await submit(h, ready)).status).not.toBe(200);
    expect(h.filer.calls).toBe(1);
  });

  it('files once when the same confirmation is sent twice', async () => {
    const h = harness();
    const ready = await readyDraft(h);
    await submit(h, ready);
    const again = AskRockDraftResponseSchema.parse(await (await submit(h, ready)).json());
    expect(again.artifact.state).toBe('submitted');
    expect(h.filer.calls).toBe(1);
  });

  it('refuses a confirmation of content that has since changed, and files nothing', async () => {
    const h = harness();
    const ready = await readyDraft(h);
    await edit(h, ready, 'details', 'Changed after review');
    expect((await submit(h, ready)).status).toBe(409);
    expect(h.filer.calls).toBe(0);
  });

  it('files nothing when filing is not set up here, and says so', async () => {
    const h = harness({ filer: false });
    const ready = await readyDraft(h);
    const response = await submit(h, ready);
    expect(response.status).toBe(422);
    expect(((await response.json()) as { message: string }).message).toMatch(/Nothing was filed/);
  });

  it('files nothing while the destination is unverified, and never shows the draft as ready', async () => {
    const h = harness({ verified: false });
    const artifact = await startDraft(h);
    const after = AskRockDraftResponseSchema.parse(
      await (await edit(h, artifact, 'link', 'https://site.example.test/team')).json(),
    ).artifact;
    expect(after.state).toBe('needs_information');
    expect((await submit(h, after)).status).toBe(422);
    expect(h.filer.calls).toBe(0);
  });

  it('treats a dropped filing as unknown, offers only "check status", and a read resolves it from the request system', async () => {
    const h = harness();
    const ready = await readyDraft(h);
    h.filer.failNext = 'after-filing';
    const unclear = AskRockDraftResponseSchema.parse(await (await submit(h, ready)).json()).artifact;
    expect(unclear.state).toBe('action_required');
    expect(unclear.problem?.action).toBe('check_status');
    // A second submit while unknown never files again.
    await submit(h, ready);
    expect(h.filer.calls).toBe(1);
    const read = AskRockDraftResponseSchema.parse(await (await h.call(`/drafts/${ready.draftId}`)).json()).artifact;
    expect(read.state).toBe('submitted');
  });

  it('never reworks a draft whose filing outcome is unknown, so it cannot be filed twice', async () => {
    const h = harness();
    const first = await events(await turn(h, 'The team page shows last week'));
    const started = first[0];
    const conversationId = started?.event === 'turn.started' ? started.data.conversationId : '';
    const artifact = first.find((e) => e.event === 'artifact.updated');
    if (artifact?.event !== 'artifact.updated') throw new Error('no artifact');
    const ready = AskRockDraftResponseSchema.parse(
      await (await edit(h, artifact.data.artifact, 'link', 'https://site.example.test/team')).json(),
    ).artifact;
    h.filer.failNext = 'after-filing';
    await submit(h, ready);
    const next = await events(await turn(h, 'Also the date is wrong', 'turn-2', conversationId));
    expect(next.some((e) => e.event === 'artifact.updated')).toBe(false);
    await submit(h, ready);
    expect(h.filer.calls).toBe(1);
  });

  it('tells the model a sent request cannot change, instead of showing it as the draft to edit', async () => {
    const base = createModelGateway({
      env: { RI_ENVIRONMENT: 'test' },
      mockProvider: new MockModelProvider({ [SCOPE_PURPOSE]: '{"kind":"in_scope"}', [DRAFT_PURPOSE]: DRAFT_ANSWER }),
    });
    const drafting: string[][] = [];
    const gateway: ModelGateway = {
      ...base,
      complete(request) {
        if (request.purpose === DRAFT_PURPOSE) drafting.push(request.input.map((part) => part.text));
        return base.complete(request);
      },
    };
    const h = harness({ gateway });
    const first = await events(await turn(h, 'The team page shows last week'));
    const conversationId = first[0]?.event === 'turn.started' ? first[0].data.conversationId : '';
    const created = first.find((e) => e.event === 'artifact.updated');
    if (created?.event !== 'artifact.updated') throw new Error('no artifact');
    const ready = AskRockDraftResponseSchema.parse(
      await (await edit(h, created.data.artifact, 'link', 'https://site.example.test/team')).json(),
    ).artifact;
    expect((await submit(h, ready)).status).toBe(200);

    const next = await events(await turn(h, 'Also the date is wrong', 'turn-2', conversationId));
    expect(next.at(-1)?.event).toBe('turn.completed');
    expect(next.some((e) => e.event === 'artifact.updated')).toBe(false);
    const seen = drafting.at(-1) ?? [];
    expect(seen.some((text) => text.includes('already been sent'))).toBe(true);
    expect(seen.some((text) => text.startsWith('The current draft'))).toBe(false);
    expect(h.filer.calls).toBe(1);
  });

  it('does not say a request changed when it was sent while the turn was answering', async () => {
    const base = createModelGateway({
      env: { RI_ENVIRONMENT: 'test' },
      mockProvider: new MockModelProvider({ [SCOPE_PURPOSE]: '{"kind":"in_scope"}', [DRAFT_PURPOSE]: DRAFT_ANSWER }),
    });
    let sendMeanwhile: (() => Promise<void>) | null = null;
    const gateway: ModelGateway = {
      ...base,
      async complete(request) {
        const result = await base.complete(request);
        if (request.purpose === DRAFT_PURPOSE && sendMeanwhile !== null) {
          const send = sendMeanwhile;
          sendMeanwhile = null;
          await send();
        }
        return result;
      },
    };
    const h = harness({ gateway });
    const first = await events(await turn(h, 'The team page shows last week'));
    const conversationId = first[0]?.event === 'turn.started' ? first[0].data.conversationId : '';
    const created = first.find((e) => e.event === 'artifact.updated');
    if (created?.event !== 'artifact.updated') throw new Error('no artifact');
    const ready = AskRockDraftResponseSchema.parse(
      await (await edit(h, created.data.artifact, 'link', 'https://site.example.test/team')).json(),
    ).artifact;
    sendMeanwhile = async () => { expect((await submit(h, ready)).status).toBe(200); };

    const next = await events(await turn(h, 'Also the date is wrong', 'turn-2', conversationId));
    expect(next.at(-1)?.event).toBe('turn.completed');
    expect(next.some((e) => e.event === 'artifact.updated')).toBe(false);
    const said = next.flatMap((e) => (e.event === 'message.delta' ? [e.data.text] : [])).join('');
    expect(said).toContain('sent or closed while I was answering');
    expect(said).not.toContain('Where does this happen?');
    expect(h.filer.calls).toBe(1);
  });

  it('keeps only the turns it reads back in a stored conversation', async () => {
    const store = new InMemoryStateStore();
    const h = harness({ store });
    const first = await events(await turn(h, 'The team page shows last week'));
    const conversationId = first[0]?.event === 'turn.started' ? first[0].data.conversationId : '';
    for (let i = 2; i <= 15; i += 1) {
      const list = await events(await turn(h, `More detail, part ${String(i)}`, `turn-${String(i)}`, conversationId));
      expect(list.at(-1)?.event).toBe('turn.completed');
    }
    const raw = await store.get(`ask-rock:conversation:${conversationId}`);
    const stored = JSON.parse(raw ?? '{}') as { messages: { role: string; text: string }[] };
    expect(stored.messages).toHaveLength(24);
    expect(stored.messages[0]).toEqual({ role: 'staff', text: 'More detail, part 4' });
    expect(stored.messages.at(-2)).toEqual({ role: 'staff', text: 'More detail, part 15' });
  });

  it('keeps a filing whose outcome is unclear unresolved until it is older than any filing call, so an edit cannot file twice', async () => {
    let t = Date.parse('2026-12-02T08:00:00Z');
    const h = harness({ now: () => t });
    const ready = await readyDraft(h);
    // The call dropped before the request system showed anything: a check straight away finds nothing yet.
    h.filer.failNext = 'before-filing';
    await submit(h, ready);
    const soon = AskRockDraftResponseSchema.parse(await (await h.call(`/drafts/${ready.draftId}`)).json()).artifact;
    expect(soon.problem?.action).toBe('check_status');
    expect((await edit(h, soon, 'link', 'https://site.example.test/other')).status).toBe(409);
    // Long after, nothing arrived: it may be sent again.
    t += 16 * 60 * 1000;
    const later = AskRockDraftResponseSchema.parse(await (await h.call(`/drafts/${ready.draftId}`)).json()).artifact;
    expect(later.state).toBe('ready_for_review');
    expect(h.filer.calls).toBe(1);
  });

  it('answers with the receipt when the request was filed but its record could not be saved, never "file it yourself"', async () => {
    const t = Date.parse('2026-12-02T08:00:00Z');
    const inner = new InMemoryStateStore(() => t);
    let failSaves = false;
    const store: StateStore = {
      get: (key) => inner.get(key),
      set: (key, value, options) => inner.set(key, value, options),
      setIfAbsent: (key, value, options) => inner.setIfAbsent(key, value, options),
      delete: (key) => inner.delete(key),
      applyIfUnchanged: (change) => (failSaves ? Promise.reject(new StateStoreUnavailableError('synthetic outage')) : inner.applyIfUnchanged(change)),
    };
    const h = harness({ store });
    const ready = await readyDraft(h);
    // The claim is written, the filing runs, and then the store goes away.
    const file = h.filer.file.bind(h.filer);
    h.filer.file = async (input) => {
      const receipt = await file(input);
      failSaves = true;
      return receipt;
    };
    const response = await submit(h, ready);
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(text).not.toMatch(/the usual way/);
    expect(AskRockDraftResponseSchema.parse(JSON.parse(text)).artifact.state).toBe('submitted');
    expect(h.filer.calls).toBe(1);
  });

  it('never reopens a draft while its filing call is still running', async () => {
    const h = harness();
    const ready = await readyDraft(h);
    let release: () => void = () => undefined;
    h.filer.holdNext = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inFlight = submit(h, ready);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const during = AskRockDraftResponseSchema.parse(await (await h.call(`/drafts/${ready.draftId}`)).json()).artifact;
    expect(during.state).not.toBe('ready_for_review');
    await submit(h, ready);
    release();
    await inFlight;
    expect(h.filer.calls).toBe(1);
  });

  it('never lets a turn that was answering during a submission reopen the draft, so it cannot be filed twice', async () => {
    // A turn reads the draft, waits on the model, and meanwhile the person submits. The turn's
    // answer changes the content; saving it over the submitted draft would let it be filed again.
    let hold: Promise<void> | null = null;
    let release: () => void = () => undefined;
    let entered: () => void = () => undefined;
    const enteredModel = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const base = createModelGateway({
      env: { RI_ENVIRONMENT: 'test' },
      mockProvider: new MockModelProvider({ [SCOPE_PURPOSE]: '{"kind":"in_scope"}', [DRAFT_PURPOSE]: DRAFT_ANSWER }),
    });
    const changed = JSON.stringify({ ...JSON.parse(DRAFT_ANSWER), fields: { summary: 'A different summary' } });
    const gateway: ModelGateway = {
      ...base,
      async complete(request) {
        const result = await base.complete(request);
        if (request.purpose !== DRAFT_PURPOSE || hold === null) return result;
        entered();
        await hold;
        return { ...result, text: changed };
      },
    };
    const h = harness({ gateway });
    const first = await events(await turn(h, 'The team page shows last week'));
    const started = first[0];
    const conversationId = started?.event === 'turn.started' ? started.data.conversationId : '';
    const artifact = first.find((e) => e.event === 'artifact.updated');
    if (artifact?.event !== 'artifact.updated') throw new Error('no artifact');
    const ready = AskRockDraftResponseSchema.parse(
      await (await edit(h, artifact.data.artifact, 'link', 'https://site.example.test/team')).json(),
    ).artifact;

    hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const answering = turn(h, 'Also the date is wrong', 'turn-2', conversationId);
    // The turn has read the draft and is waiting on the model.
    await enteredModel;
    await submit(h, ready);
    release();
    await events(await answering);

    const after = AskRockDraftResponseSchema.parse(await (await h.call(`/drafts/${ready.draftId}`)).json()).artifact;
    expect(after.state).toBe('submitted');
    await submit(h, after);
    expect(h.filer.calls).toBe(1);
  });

  it('keeps a submission that lands between an edit reading the draft and saving it, and refuses the stale edit', async () => {
    const store = new InMemoryStateStore();
    const h = harness({ store });
    const ready = await readyDraft(h);
    // The edit reads the draft, then a submission files it before the edit saves. The edit's
    // copy is stale: saving it would reopen a sent draft. It must lose, and nothing files twice.
    const originalGet = store.get.bind(store);
    let fired = false;
    const seen: { during: Response | null } = { during: null };
    store.get = async (key: string) => {
      const value = await originalGet(key);
      if (!fired && key === `ask-rock:draft:${ready.draftId}`) {
        fired = true;
        seen.during = await submit(h, ready);
      }
      return value;
    };
    const edited = await edit(h, ready, 'details', 'Changed after the read');
    store.get = originalGet;
    expect(seen.during?.status).toBe(200);
    expect(h.filer.calls).toBe(1);
    expect(edited.status).toBe(412);
    const after = AskRockDraftResponseSchema.parse(await (await h.call(`/drafts/${ready.draftId}`)).json()).artifact;
    expect(after.state).toBe('submitted');
    await submit(h, after);
    expect(h.filer.calls).toBe(1);
  });

  it('never lets a slow status check overwrite a draft that was settled, edited and filed meanwhile', async () => {
    let t = Date.parse('2026-12-02T08:00:00Z');
    const h = harness({ now: () => t });
    const ready = await readyDraft(h);
    h.filer.failNext = 'before-filing';
    await submit(h, ready);
    // Past the time any filing call can run, so a read may settle it.
    t += 16 * 60 * 1000;
    // Read B asks the request system and is slow to hear back.
    const find = h.filer.find.bind(h.filer);
    let releaseB: () => void = () => undefined;
    const holdB = new Promise<void>((resolve) => {
      releaseB = resolve;
    });
    let slowOnce = true;
    h.filer.find = async (key: string) => {
      if (slowOnce) {
        slowOnce = false;
        await holdB;
      }
      return find(key);
    };
    const readB = h.call(`/drafts/${ready.draftId}`);
    // Read A settles the dropped filing; the person edits and files the new content.
    const readA = AskRockDraftResponseSchema.parse(await (await h.call(`/drafts/${ready.draftId}`)).json()).artifact;
    expect(readA.state).toBe('ready_for_review');
    const edited = AskRockDraftResponseSchema.parse(await (await edit(h, readA, 'details', 'It lists the old roster.')).json()).artifact;
    expect(AskRockDraftResponseSchema.parse(await (await submit(h, edited)).json()).artifact.state).toBe('submitted');
    releaseB();
    await readB;
    const after = AskRockDraftResponseSchema.parse(await (await h.call(`/drafts/${ready.draftId}`)).json()).artifact;
    expect(after.state).toBe('submitted');
    await submit(h, ready);
    await submit(h, after);
    expect(h.filer.filed.size).toBe(1);
  });

  it('lets the person try again when a read shows the dropped filing never arrived', async () => {
    let t = Date.parse('2026-12-02T08:00:00Z');
    const h = harness({ now: () => t });
    const ready = await readyDraft(h);
    h.filer.failNext = 'before-filing';
    await submit(h, ready);
    t += 16 * 60 * 1000;
    const read = AskRockDraftResponseSchema.parse(await (await h.call(`/drafts/${ready.draftId}`)).json()).artifact;
    expect(read.state).toBe('ready_for_review');
    const retried = AskRockDraftResponseSchema.parse(await (await submit(h, read)).json()).artifact;
    expect(retried.state).toBe('submitted');
    expect(h.filer.filed.size).toBe(1);
  });
});

describe('fencing and recovery', () => {
  /** A gateway whose next draft answer waits until released, and whose answers can switch template. */
  function gatedGateway(answerText: () => string) {
    const gate: { hold: Promise<void> | null; entered: () => void } = { hold: null, entered: () => undefined };
    const base = createModelGateway({
      env: { RI_ENVIRONMENT: 'test' },
      mockProvider: new MockModelProvider({ [SCOPE_PURPOSE]: '{"kind":"in_scope"}', [DRAFT_PURPOSE]: DRAFT_ANSWER }),
    });
    const gateway: ModelGateway = {
      ...base,
      async complete(request) {
        const result = await base.complete(request);
        if (request.purpose !== DRAFT_PURPOSE) return result;
        // The answer is fixed when the call starts, as a real model's would be.
        const text = answerText();
        const waitFor = gate.hold;
        gate.hold = null;
        if (waitFor !== null) {
          gate.entered();
          await waitFor;
        }
        return { ...result, text };
      },
    };
    const arm = () => {
      let release: () => void = () => undefined;
      const entered = new Promise<void>((resolve) => {
        gate.entered = resolve;
      });
      gate.hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      return { entered, release: () => release() };
    };
    return { gateway, arm };
  }

  it('never starts a new draft on a template switch over a draft that was sent meanwhile', async () => {
    let text = DRAFT_ANSWER;
    const { gateway, arm } = gatedGateway(() => text);
    const h = harness({ gateway });
    h.catalog.templates = [...h.catalog.templates, syntheticIssueTemplate({ id: 'synthetic-other', label: 'Another kind' })];
    const first = await events(await turn(h, 'The team page shows last week'));
    const conversationId = first[0]?.event === 'turn.started' ? first[0].data.conversationId : '';
    const created = first.find((e) => e.event === 'artifact.updated');
    if (created?.event !== 'artifact.updated') throw new Error('no artifact');
    const ready = AskRockDraftResponseSchema.parse(
      await (await edit(h, created.data.artifact, 'link', 'https://site.example.test/team')).json(),
    ).artifact;

    // The turn reads the draft, then the model switches template while the person submits.
    text = JSON.stringify({ ...JSON.parse(DRAFT_ANSWER), templateId: 'synthetic-other' });
    const gate = arm();
    const answering = turn(h, 'Actually it is another kind', 'turn-2', conversationId);
    await gate.entered;
    expect((await submit(h, ready)).status).toBe(200);
    gate.release();
    const list = await events(await answering);

    // No second draft exists to be sent as another request.
    expect(list.some((e) => e.event === 'artifact.updated')).toBe(false);
    expect(h.filer.calls).toBe(1);
  });

  it('refuses a turn id sent again with a different message, rather than replaying the other answer', async () => {
    const h = harness();
    const first = await events(await turn(h, 'The team page shows last week'));
    expect(first.at(-1)?.event).toBe('turn.completed');
    // The same message is a retry, answered with what that turn said.
    expect(await events(await turn(h, 'The team page shows last week'))).toEqual(first);
    // Another message under the same id is not.
    const other = await events(await turn(h, 'Something else entirely'));
    expect(other).toEqual([{ event: 'turn.failed', data: expect.objectContaining({ code: 'turn_id_reused', retryable: false }) }]);
  });

  it('lets a run that outlived its claim land nothing once a retry of the same turn took over', async () => {
    let t = Date.parse('2026-12-02T08:00:00Z');
    const store = new InMemoryStateStore(() => t);
    const { gateway, arm } = gatedGateway(() => DRAFT_ANSWER);
    const h = harness({ gateway, store, now: () => t });
    const gate = arm();
    const stale = turn(h, 'The team page shows last week', 'turn-1');
    await gate.entered;
    // The first run is still waiting on the model when its claim lapses; a retry takes over and finishes.
    t += 5 * 60 * 1000;
    const retry = await events(await turn(h, 'The team page shows last week', 'turn-1'));
    expect(retry.at(-1)?.event).toBe('turn.completed');
    gate.release();
    const late = await events(await stale);
    expect(late.at(-1)).toMatchObject({ event: 'turn.failed', data: { code: 'turn_in_progress' } });
    expect(late.some((e) => e.event === 'artifact.updated')).toBe(false);
    // The turn is answered once: every later retry replays the run that landed.
    const replay = await events(await turn(h, 'The team page shows last week', 'turn-1'));
    expect(replay).toEqual(retry);
  });

  it('never switches template over a draft edited while the model was answering', async () => {
    let text = DRAFT_ANSWER;
    const { gateway, arm } = gatedGateway(() => text);
    const h = harness({ gateway });
    h.catalog.templates = [...h.catalog.templates, syntheticIssueTemplate({ id: 'synthetic-other', label: 'Another kind' })];
    const first = await events(await turn(h, 'The team page shows last week'));
    const conversationId = first[0]?.event === 'turn.started' ? first[0].data.conversationId : '';
    const created = first.find((e) => e.event === 'artifact.updated');
    if (created?.event !== 'artifact.updated') throw new Error('no artifact');
    text = JSON.stringify({ ...JSON.parse(DRAFT_ANSWER), templateId: 'synthetic-other' });
    const gate = arm();
    const answering = turn(h, 'Actually it is another kind', 'turn-2', conversationId);
    await gate.entered;
    expect((await edit(h, created.data.artifact, 'link', 'https://site.example.test/team')).status).toBe(200);
    gate.release();
    const list = await events(await answering);
    // The model decided on the draft as it was before the edit, so its switch is not applied.
    expect(list.at(-1)).toMatchObject({ event: 'turn.failed', data: { code: 'draft_busy', retryable: true } });
    expect(list.some((e) => e.event === 'artifact.updated')).toBe(false);
  });

  it('leaves no draft change behind from a turn that lost to another turn in the same conversation', async () => {
    let text = DRAFT_ANSWER;
    const { gateway, arm } = gatedGateway(() => text);
    const h = harness({ gateway });
    const first = await events(await turn(h, 'The team page shows last week'));
    const conversationId = first[0]?.event === 'turn.started' ? first[0].data.conversationId : '';
    const created = first.find((e) => e.event === 'artifact.updated');
    if (created?.event !== 'artifact.updated') throw new Error('no artifact');

    text = JSON.stringify({ ...JSON.parse(DRAFT_ANSWER), fields: { summary: 'From the slow turn' } });
    const gate = arm();
    const slow = turn(h, 'Slow message', 'turn-slow', conversationId);
    await gate.entered;
    text = JSON.stringify({ ...JSON.parse(DRAFT_ANSWER), fields: { summary: 'From the fast turn' } });
    const fast = await events(await turn(h, 'Fast message', 'turn-fast', conversationId));
    expect(fast.at(-1)?.event).toBe('turn.completed');
    gate.release();
    const slowEvents = await events(await slow);
    expect(slowEvents.at(-1)).toMatchObject({ event: 'turn.failed', data: { code: 'conversation_busy' } });
    // The losing turn said nothing about a draft, and wrote nothing to it.
    expect(slowEvents.some((e) => e.event === 'artifact.updated')).toBe(false);
    const after = AskRockDraftResponseSchema.parse(
      await (await h.call(`/drafts/${created.data.artifact.draftId}`)).json(),
    ).artifact;
    expect(after.fields.find((f) => f.key === 'summary')?.value).toBe('From the fast turn');
  });

  it('reopens a submission abandoned mid-filing only after it is stale, and only when nothing arrived', async () => {
    let t = Date.parse('2026-12-02T08:00:00Z');
    const h = harness({ now: () => t });
    const ready = await readyDraft(h);
    // The filing call never returns, as when the function running it was killed.
    h.filer.holdNext = new Promise<void>(() => undefined);
    void submit(h, ready);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.filer.calls).toBe(1);

    t += 14 * 60 * 1000;
    const young = AskRockDraftResponseSchema.parse(await (await h.call(`/drafts/${ready.draftId}`)).json()).artifact;
    expect(young.state).not.toBe('ready_for_review');
    await submit(h, ready);
    expect(h.filer.calls).toBe(1);

    t += 2 * 60 * 1000;
    const reopened = AskRockDraftResponseSchema.parse(await (await h.call(`/drafts/${ready.draftId}`)).json()).artifact;
    expect(reopened.state).toBe('ready_for_review');
    const sent = AskRockDraftResponseSchema.parse(await (await submit(h, reopened)).json()).artifact;
    expect(sent.state).toBe('submitted');
    expect(h.filer.calls).toBe(2);
    expect(h.filer.filed.size).toBe(1);
  });

  it('records a stale submission as sent when the request system has it, and never files it again', async () => {
    let t = Date.parse('2026-12-02T08:00:00Z');
    const h = harness({ now: () => t });
    const ready = await readyDraft(h);
    let release: () => void = () => undefined;
    h.filer.holdNext = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inFlight = submit(h, ready);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The filing lands in the request system, but its answer never reaches the draft in time.
    release();
    t += 16 * 60 * 1000;
    const read = AskRockDraftResponseSchema.parse(await (await h.call(`/drafts/${ready.draftId}`)).json()).artifact;
    await inFlight;
    const after = AskRockDraftResponseSchema.parse(await (await h.call(`/drafts/${ready.draftId}`)).json()).artifact;
    expect([read.state, after.state]).toContain('submitted');
    expect(after.state).toBe('submitted');
    await submit(h, after);
    expect(h.filer.filed.size).toBe(1);
  });

  it('refuses the slower of two turns answering in the same conversation, so neither message is lost silently', async () => {
    let hold: Promise<void> | null = null;
    let release: () => void = () => undefined;
    let entered: () => void = () => undefined;
    const enteredModel = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const base = createModelGateway({
      env: { RI_ENVIRONMENT: 'test' },
      mockProvider: new MockModelProvider({ [SCOPE_PURPOSE]: '{"kind":"in_scope"}', [DRAFT_PURPOSE]: DRAFT_ANSWER }),
    });
    const gateway: ModelGateway = {
      ...base,
      async complete(request) {
        const result = await base.complete(request);
        if (request.purpose !== DRAFT_PURPOSE || hold === null) return result;
        const waitFor = hold;
        hold = null;
        entered();
        await waitFor;
        return result;
      },
    };
    const h = harness({ gateway });
    const first = await events(await turn(h, 'The team page shows last week'));
    const conversationId = first[0]?.event === 'turn.started' ? first[0].data.conversationId : '';
    hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = turn(h, 'Slow message', 'turn-slow', conversationId);
    await enteredModel;
    const fast = await events(await turn(h, 'Fast message', 'turn-fast', conversationId));
    expect(fast.at(-1)?.event).toBe('turn.completed');
    release();
    const slowEvents = await events(await slow);
    expect(slowEvents.at(-1)).toMatchObject({ event: 'turn.failed', data: { code: 'conversation_busy', retryable: true } });
    // Refused as retryable, so the same turn can be sent again and now lands after the fast one.
    const retried = await events(await turn(h, 'Slow message', 'turn-slow', conversationId));
    expect(retried.at(-1)?.event).toBe('turn.completed');
  });

  it('answers a storage outage with a retryable failure the page can show, not a crash', async () => {
    let t = Date.parse('2026-12-02T08:00:00Z');
    const inner = new InMemoryStateStore(() => t);
    let down = false;
    const fail = () => Promise.reject(new StateStoreUnavailableError('synthetic outage'));
    const store: StateStore = {
      get: (key) => (down && !key.startsWith('ask-rock:turn:') ? fail() : inner.get(key)),
      set: (key, value, options) => (down ? fail() : inner.set(key, value, options)),
      setIfAbsent: (key, value, options) => inner.setIfAbsent(key, value, options),
      delete: (key) => inner.delete(key),
      applyIfUnchanged: (change) => (down ? fail() : inner.applyIfUnchanged(change)),
    };
    const h = harness({ store });
    const ready = await readyDraft(h);
    down = true;
    const read = await h.call(`/drafts/${ready.draftId}`);
    expect(read.status).toBe(503);
    expect(await read.json()).toMatchObject({ error: 'storage_unavailable' });
    expect((await submit(h, ready)).status).toBe(503);
    expect(h.filer.calls).toBe(0);
    const conversation = await events(await turn(h, 'Another request', 'turn-down'));
    expect(conversation.at(-1)).toMatchObject({ event: 'turn.failed', data: { code: 'storage_unavailable', retryable: true } });
    down = false;
    // The outage also kept the turn's claim from being released, so it lapses on its own, in minutes.
    const early = await events(await turn(h, 'Another request', 'turn-down'));
    expect(early.at(-1)).toMatchObject({ event: 'turn.failed', data: { code: 'turn_in_progress', retryable: true } });
    t += 5 * 60 * 1000;
    const retried = await events(await turn(h, 'Another request', 'turn-down'));
    expect(retried.at(-1)?.event).toBe('turn.completed');
  });
});

describe('an outage while checking who is asking, and a damaged record', () => {
  it('answers 503 with the page’s headers when storage or Rock cannot check the sign-in', async () => {
    for (const [failure, code] of [
      [new StateStoreUnavailableError('synthetic outage'), 'storage_unavailable'],
      [new Error('synthetic Rock timeout'), 'unavailable'],
    ] as const) {
      const h = harness({ identify: () => Promise.reject(failure) });
      const response = await h.call('/readiness');
      expect(response.status).toBe(503);
      expect(response.headers.get('access-control-allow-origin')).toBe(ORIGIN);
      const body = await response.json() as { error: string; message: string };
      expect(body.error).toBe(code);
      expect(body.message).not.toContain('synthetic');
    }
  });

  it('reads a stored record that is not JSON as no record, never as a crash', async () => {
    const store = new InMemoryStateStore();
    await store.set('ask-rock:draft:synthetic-damaged', '{not json');
    const h = harness({ store });
    expect((await h.call('/drafts/synthetic-damaged')).status).toBe(404);
  });
});

describe('a request and its conversation lapse together', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const clockedHarness = () => {
    const clock = { t: Date.parse('2026-12-02T08:00:00Z') };
    const store = new InMemoryStateStore(() => clock.t);
    return { clock, h: harness({ store, now: () => clock.t }) };
  };
  const started = async (h: Harness, message: string, clientTurnId: string, conversationId: string | null = null) => {
    const list = await events(await turn(h, message, clientTurnId, conversationId));
    const first = list[0];
    return { list, conversationId: first?.event === 'turn.started' ? first.data.conversationId : null };
  };

  it('keeps the conversation while its request is being edited, so sending it later still works', async () => {
    const { clock, h } = clockedHarness();
    const ready = await readyDraft(h);
    clock.t += 20 * DAY;
    const edited = AskRockDraftResponseSchema.parse(await (await edit(h, ready, 'link', 'https://site.example.test/team-2')).json()).artifact;
    clock.t += 15 * DAY;
    const sent = await submit(h, edited);
    expect(sent.status).toBe(200);
    expect(h.filer.filed.size).toBe(1);
  });

  it('ends a conversation whose request has lapsed, rather than starting a second request in it', async () => {
    const { clock, h } = clockedHarness();
    const { list, conversationId } = await started(h, 'The team page shows last week', 'turn-a');
    const update = list.find((event) => event.event === 'artifact.updated');
    if (update?.event !== 'artifact.updated') throw new Error('no artifact');
    const ready = AskRockDraftResponseSchema.parse(
      await (await edit(h, update.data.artifact, 'link', 'https://site.example.test/team')).json()).artifact;
    expect((await submit(h, ready)).status).toBe(200);
    // A sent request is never reworked, so turns keep the conversation alive but not the request.
    clock.t += 29 * DAY;
    await started(h, 'Any news?', 'turn-b', conversationId);
    clock.t += 2 * DAY;
    const { list: after } = await started(h, 'The team page shows last week again', 'turn-c', conversationId);
    expect(after.at(-1)).toMatchObject({ event: 'turn.failed', data: { code: 'conversation_not_found' } });
    expect(after.some((event) => event.event === 'artifact.updated')).toBe(false);
    expect(h.filer.filed.size).toBe(1);
  });
});
