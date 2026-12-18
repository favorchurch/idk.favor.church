// Shared fixtures for the idk Ask tests. Synthetic people, templates and articles only. No network:
// the model is a scripted mock, filing and OAuth are fakes, storage is in memory.
import { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import { MemoryObjectStore } from '../src/adapters/storage/memory-object-store.js';
import { createModelGateway } from '../src/model-gateway/gateway.js';
import { ModelAbortedError } from '../src/model-gateway/errors.js';
import { streamPieces } from '../src/model-gateway/mock-provider.js';
import type { ModelProvider, ModelRequest, ModelResult, ModelStreamOptions } from '../src/model-gateway/types.js';
import type {
  DelegatedAuthorizer,
  FilingLookup,
  FilingOutcome,
  FilingProvider,
  FilingTarget,
  FilingRequest,
  SecretStore,
} from '../src/ports/idk/filing.js';
import type { Capability, PersonContext, RequestAuthenticator } from '../src/ports/idk/request-context.js';
import { DRAFT_PURPOSE, SCOPE_PURPOSE } from '../src/service/ask-rock/prompts.js';
import type { AskDependencies, IdkAskTemplate } from '../src/service/idk/ask/dependencies.js';
import type { KnowledgeHit } from '../src/service/idk/ask/knowledge.js';
import { ANSWER_PURPOSE } from '../src/service/idk/ask/prompts.js';
import { createAskRoutes } from '../src/service/idk/ask/routes.js';
import { createService, type ServiceHandler } from '../src/service/router.js';
import { syntheticIssueTemplate } from '../src/testing/ask-rock-doubles.js';
import type { AesGcmEnvelopeCipher } from '../src/adapters/crypto/aes-gcm-envelope.js';
import { Sealer } from '../src/service/idk/sealing.js';
import { testCipher } from './idk-sealing-support.js';

export const ORIGIN = 'https://idk.example.test';
export const START = Date.parse('2026-12-10T08:00:00.000Z');

const ALL: Capability[] = ['read-signed-in', 'ask', 'request'];
export const PEOPLE: Record<string, PersonContext> = {
  ana: {
    kind: 'person', principal: { kind: 'person', id: 'person:synthetic-ana' }, displayName: 'Ana Synthetic', firstName: 'Ana',
    capabilities: new Set(ALL), audiences: ['signed-in'],
  },
  ben: {
    kind: 'person', principal: { kind: 'person', id: 'person:synthetic-ben' }, displayName: 'Ben Synthetic', firstName: 'Ben',
    capabilities: new Set([...ALL, 'operate']), audiences: ['signed-in'],
  },
};

/** Who is calling, from a test header. A stand-in for the identity lane's session. */
export const fakeAuthenticator: RequestAuthenticator = {
  person: (request) => Promise.resolve(PEOPLE[request.headers.get('x-synthetic-person') ?? ''] ?? null),
  worker: () => Promise.resolve(null),
};

export function issueTemplate(): IdkAskTemplate {
  return {
    ...syntheticIssueTemplate(),
    destination: { provider: 'basecamp', project: 'Synthetic Tech', list: 'Synthetic issues', verified: true },
    filingTarget: { account: '1000001', container: '2000002', list: '3000003' },
  };
}

interface Hold { promise: Promise<void>; release: () => void }
function hold(): Hold {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

/**
 * A scripted mock model. Answers by purpose, or by a function of the request. A test can hold the
 * next call of a purpose, or hold a stream after some pieces, to act while a turn is mid-flight.
 */
export class ScriptedModel implements ModelProvider {
  readonly kind = 'mock' as const;
  readonly calls: ModelRequest[] = [];
  readonly scripts = new Map<string, (request: ModelRequest) => string>();
  readonly #holds = new Map<string, Hold>();
  #streamHold: { after: number; hold: Hold } | null = null;

  script(purpose: string, answer: string | ((request: ModelRequest) => string)): this {
    this.scripts.set(purpose, typeof answer === 'string' ? () => answer : answer);
    return this;
  }

  /** Hold the next call of `purpose` until released. */
  holdNext(purpose: string): () => void {
    const h = hold();
    this.#holds.set(purpose, h);
    return h.release;
  }

  /** Hold the next stream after `after` pieces have been delivered. */
  holdStreamAfter(after: number): () => void {
    const h = hold();
    this.#streamHold = { after, hold: h };
    return h.release;
  }

  calledWith(purpose: string): ModelRequest[] {
    return this.calls.filter((call) => call.purpose === purpose);
  }

  async complete(request: ModelRequest): Promise<ModelResult> {
    this.calls.push(request);
    const h = this.#holds.get(request.purpose);
    if (h !== undefined) {
      this.#holds.delete(request.purpose);
      await h.promise;
    }
    return this.#result(request);
  }

  async stream(request: ModelRequest, options: ModelStreamOptions): Promise<ModelResult> {
    this.calls.push(request);
    const result = this.#result(request);
    const pending = this.#streamHold;
    this.#streamHold = null;
    for (const [index, piece] of streamPieces(result.text, 12).entries()) {
      if (pending !== null && index === pending.after) await pending.hold.promise;
      if (options.signal?.aborted === true) throw new ModelAbortedError();
      await options.onDelta(piece);
    }
    return result;
  }

  #result(request: ModelRequest): ModelResult {
    const script = this.scripts.get(request.purpose);
    const text = script === undefined ? JSON.stringify({ mock: true, purpose: request.purpose }) : script(request);
    return { text, stopReason: 'end', usage: { inputTokens: 10, outputTokens: 10 } };
  }
}

/** The staff member's words in this turn. */
export const said = (request: ModelRequest) => request.input.filter((part) => part.role === 'staff').map((part) => part.text).join(' ');

/** The default script: issue reports open a draft; questions go to knowledge. */
export function defaultModel(): ScriptedModel {
  return new ScriptedModel()
    .script(SCOPE_PURPOSE, (request) => {
      const text = said(request);
      if (/poem/i.test(text)) return JSON.stringify({ kind: 'unrelated' });
      if (/^(hi|hello)\b/i.test(text)) return JSON.stringify({ kind: 'hello' });
      if (/^how do (i|we)\b/i.test(text)) return JSON.stringify({ kind: 'question' });
      return JSON.stringify({ kind: 'in_scope' });
    })
    .script(DRAFT_PURPOSE, (request) => {
      const text = said(request);
      if (/broken/i.test(text)) {
        return JSON.stringify({
          reply: "I've set this up as an issue report. What happened when it broke?",
          templateId: 'synthetic-issue',
          fields: { summary: 'The check-in page is broken' },
          unknowns: [{ key: 'details', question: 'What happened?' }],
        });
      }
      if (/error/i.test(text)) {
        return JSON.stringify({
          reply: 'Thanks. Review it and confirm when it looks right.',
          templateId: 'synthetic-issue',
          fields: { details: 'It shows a synthetic error on load' },
          unknowns: [],
        });
      }
      return JSON.stringify({ reply: 'Let me look that up.', templateId: null, fields: {}, unknowns: [] });
    })
    .script(ANSWER_PURPOSE, 'Sunday setup starts at seven. Bring your synthetic lanyard.');
}

export class MemorySecrets implements SecretStore {
  readonly values = new Map<string, string>();
  #n = 0;
  put(value: string): Promise<string> {
    this.#n += 1;
    const ref = `secret-ref-${String(this.#n)}`;
    this.values.set(ref, value);
    return Promise.resolve(ref);
  }
  get(ref: string): Promise<string | null> {
    return Promise.resolve(this.values.get(ref) ?? null);
  }
  remove(ref: string): Promise<void> {
    this.values.delete(ref);
    return Promise.resolve();
  }
}

const receiptOf = (record: { reference: string; url: string; filedAt: string }) =>
  ({ reference: record.reference, url: record.url, filedAt: record.filedAt });

/** A request system in memory. `next` decides the next filing's outcome; records persist by dedupe key. */
export class FakeFiling implements FilingProvider {
  readonly requests: FilingRequest[] = [];
  readonly records = new Map<string, { reference: string; url: string; filedAt: string; list: string }>();
  next: 'file' | 'fail' | 'uncertain-after-create' | 'uncertain-before-create' = 'file';
  lookup: 'honest' | 'unknown' = 'honest';
  heldFile: Promise<void> | null = null;
  /** Holds the next lookup only. */
  heldFind: Promise<void> | null = null;

  async file(request: FilingRequest): Promise<FilingOutcome> {
    this.requests.push(request);
    if (this.heldFile !== null) await this.heldFile;
    const mode = this.next;
    this.next = 'file';
    if (mode === 'fail') return { kind: 'failed', code: 'rejected' };
    if (mode === 'uncertain-before-create') return { kind: 'uncertain', code: 'status_504' };
    const record = this.records.get(request.dedupeKey) ?? {
      reference: String(9000 + this.records.size), url: `https://requests.example.test/todos/${String(9000 + this.records.size)}`,
      filedAt: new Date(START).toISOString(), list: request.target.list,
    };
    this.records.set(request.dedupeKey, record);
    return mode === 'uncertain-after-create' ? { kind: 'uncertain', code: 'status_504' } : { kind: 'filed', ...receiptOf(record) };
  }

  async find(input: { dedupeKey: string; target: FilingTarget }): Promise<FilingLookup> {
    const held = this.heldFind;
    this.heldFind = null;
    if (held !== null) await held;
    if (this.lookup === 'unknown') return { kind: 'unknown' };
    // A record is found only in the list it was filed in.
    const record = this.records.get(input.dedupeKey);
    if (record === undefined || record.list !== input.target.list) return { kind: 'absent' };
    return { kind: 'found', ...receiptOf(record) };
  }
}

export const fakeAuthorizer: DelegatedAuthorizer & { exchanged: { code: string; codeVerifier: string }[] } = {
  exchanged: [],
  authorizationUrl: ({ state, codeChallenge, redirectUri }) =>
    `https://auth.example.test/authorize?state=${encodeURIComponent(state)}&code_challenge=${codeChallenge}&redirect_uri=${encodeURIComponent(redirectUri)}`,
  exchange(input) {
    this.exchanged.push({ code: input.code, codeVerifier: input.codeVerifier });
    if (input.code === 'bad-code') return Promise.reject(new Error('synthetic refusal'));
    return Promise.resolve({
      tokens: { accessToken: `synthetic-token-${input.code}`, refreshToken: null, expiresAt: null },
      account: { ref: '1000001', displayName: 'Ana in Synthetic Basecamp' },
      scopes: [],
    });
  },
};

/** One migrated database per test file, emptied between tests: creating one costs about a second. */
export async function sharedDatabase(): Promise<PgliteDatabase> {
  return PgliteDatabase.create();
}

export async function emptyDatabase(db: PgliteDatabase): Promise<void> {
  const tables = await db.admin<{ name: string }>(
    `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables WHERE schemaname = 'idk'`);
  await db.admin(`TRUNCATE ${tables.map((table) => table.name).join(', ')} CASCADE`);
}

export interface Harness {
  readonly db: PgliteDatabase;
  readonly service: ServiceHandler;
  readonly model: ScriptedModel;
  readonly objects: MemoryObjectStore;
  readonly secrets: MemorySecrets;
  readonly filing: FakeFiling;
  readonly clock: { t: number };
  readonly knowledge: { hits: KnowledgeHit[]; readable: Set<string> };
  readonly deps: AskDependencies;
  /** This run's environment key (random) and the service's sealer over it. */
  readonly cipher: AesGcmEnvelopeCipher;
  readonly sealer: Sealer;
  call(person: string | null, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Response>;
}

export async function harness(
  options: { filing?: 'enabled' | 'disabled'; db?: PgliteDatabase; noGate?: boolean; cipher?: AesGcmEnvelopeCipher } = {},
): Promise<Harness> {
  const db = options.db ?? await PgliteDatabase.create();
  const cipher = options.cipher ?? testCipher();
  const sealer = new Sealer(cipher);
  const model = defaultModel();
  const objects = new MemoryObjectStore();
  const secrets = new MemorySecrets();
  const filing = new FakeFiling();
  const clock = { t: START };
  const knowledge = { hits: [] as KnowledgeHit[], readable: new Set<string>() };
  const deps: AskDependencies = {
    db,
    authenticate: fakeAuthenticator,
    serviceOrigin: ORIGIN,
    gateway: createModelGateway({ env: { RI_ENVIRONMENT: 'test' }, mockProvider: model }),
    model: 'claude-sonnet-5-5',
    templates: { list: () => Promise.resolve([issueTemplate()]) },
    objects,
    scanner: { scan: () => Promise.resolve('clean') },
    sealer,
    secrets,
    filing: options.filing === 'disabled' ? { mode: 'disabled' } : { mode: 'enabled', provider: filing, reconcileWindowMs: 60 * 60 * 1000 },
    connections: { authorizer: fakeAuthorizer, redirectUri: `${ORIGIN}/v1/connections/basecamp/callback` },
    knowledge: { retrieve: () => Promise.resolve(knowledge.hits) },
    ...(options.noGate === true ? {} : {
      savedAnswers: {
        readable: ({ dependencies }) =>
          Promise.resolve(dependencies.length > 0 && dependencies.every((dep) => knowledge.readable.has(dep.revisionId))),
      },
    }),
    now: () => clock.t,
  };
  const service = createService({ environment: 'test', modelMode: 'mock', routes: createAskRoutes(deps) });
  return {
    db, service, model, objects, secrets, filing, clock, knowledge, deps, cipher, sealer,
    call(person, method, path, body, headers = {}) {
      const init: RequestInit & { headers: Record<string, string> } = { method, headers: { ...headers } };
      if (person !== null) init.headers['x-synthetic-person'] = person;
      if (method !== 'GET' && method !== 'HEAD') init.headers['origin'] ??= ORIGIN;
      if (body instanceof Uint8Array) {
        init.body = body;
      } else if (body !== undefined) {
        init.body = JSON.stringify(body);
        init.headers['content-type'] = 'application/json';
      }
      return service(new Request(`${ORIGIN}${path}`, init));
    },
  };
}

export interface SseEvent { event: string; data: Record<string, unknown> }

export function parseSse(text: string): SseEvent[] {
  return text.split('\n\n').filter((chunk) => chunk.trim() !== '').map((chunk) => {
    const event = /^event: (.+)$/m.exec(chunk)?.[1] ?? '';
    const data = /^data: (.+)$/m.exec(chunk)?.[1] ?? '{}';
    return { event, data: JSON.parse(data) as Record<string, unknown> };
  });
}

export async function readSse(response: Response): Promise<SseEvent[]> {
  return parseSse(await response.text());
}

/** Read a stream until an event matches, returning what arrived and a way to read the rest. */
export async function readUntil(response: Response, until: (event: SseEvent) => boolean) {
  if (response.body === null) throw new Error('A stream was expected.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (parseSse(text.slice(0, text.lastIndexOf('\n\n') + 2)).some(until)) break;
  }
  return {
    seen: parseSse(text.slice(0, text.lastIndexOf('\n\n') + 2)),
    async rest(): Promise<SseEvent[]> {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
      }
      return parseSse(text);
    },
  };
}

/** A response body as tests read it: synthetic JSON, inspected by property. Typed as `JSON.parse` returns it. */
export type Body = ReturnType<typeof JSON.parse>;

export async function json(response: Response): Promise<Body> {
  return JSON.parse(await response.text());
}

export async function newConversation(h: Harness, person = 'ana'): Promise<string> {
  const created = await json(await h.call(person, 'POST', '/v1/conversations', {}));
  return created.conversation.id as string;
}

let keySeq = 0;
export const clientKey = () => `client-key-${String((keySeq += 1)).padStart(6, '0')}`;

export async function turn(h: Harness, conversationId: string, text: string, attachmentIds: string[] = [], person = 'ana') {
  return readSse(await h.call(person, 'POST', `/v1/conversations/${conversationId}/turns`, { clientKey: clientKey(), text, attachmentIds }));
}

/** Connect Ana's delegated account through the start and callback routes. */
export async function connect(h: Harness, person = 'ana'): Promise<void> {
  const started = await json(await h.call(person, 'POST', '/v1/connections/basecamp/start', { return: '/ask' }));
  const state = new URL(started.authorizeUrl as string).searchParams.get('state') ?? '';
  await h.call(person, 'GET', `/v1/connections/basecamp/callback?code=good-code&state=${encodeURIComponent(state)}`);
}

/** A conversation with a complete, ready draft, connected and confirmed. Returns ids and the confirmed artifact. */
export async function confirmedDraft(h: Harness) {
  const id = await newConversation(h);
  await turn(h, id, 'The check-in page is broken');
  await turn(h, id, 'It shows an error on load');
  await connect(h);
  const before = (await json(await h.call('ana', 'GET', `/v1/conversations/${id}`))).conversation.artifact;
  const confirmed = await json(await h.call('ana', 'POST', `/v1/conversations/${id}/request/confirm`,
    { revision: before.revision, fingerprint: before.fingerprint }));
  return { id, artifact: confirmed.artifact as Body, confirmed };
}
