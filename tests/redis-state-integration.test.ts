import { describe, expect, it } from 'vitest';
import { RedisProtocolClient } from '../src/adapters/redis/resp-client.js';
import { UpstashStateStore, UpstashUsageLedger } from '../src/adapters/upstash/index.js';
import { createModelGateway } from '../src/model-gateway/gateway.js';
import { MockModelProvider } from '../src/model-gateway/mock-provider.js';
import type { SignInProvider } from '../src/ports/sign-in.js';
import {
  AskRockDraftResponseSchema,
  createAskRockRoutes,
  createService,
  createSessions,
  DRAFT_PURPOSE,
  SCOPE_PURPOSE,
  SESSION_COOKIE,
  type AskRockArtifact,
} from '../src/service/index.js';
import { InMemoryAskRockFiler, StaticTemplateCatalog, syntheticIssueTemplate } from '../src/testing/ask-rock-doubles.js';
import { FakeRedisServer } from '../src/testing/fake-redis-socket.js';
import { FakeUpstashTransport } from '../src/testing/fake-upstash-transport.js';

/**
 * Ask Rock's whole state on one Redis, through the native-protocol client,
 * with two service instances standing in for two serverless instances. Every
 * value is synthetic and every model call is the mock. Also measures how many
 * Redis commands each step costs, for the cost projection in the handoff.
 */

const PASSWORD = 'synthetic-redis-pass';
const URL_ = `rediss://:${PASSWORD}@redis.example.test:6380`;
const SERVICE = 'https://ask.example.test';
const PAGE = 'https://rock-page.example.test';
const NOW = Date.parse('2026-12-02T08:00:00Z');
const DRAFT_ANSWER = JSON.stringify({
  reply: 'Thanks. Where does this happen?',
  templateId: 'synthetic-issue',
  fields: { summary: 'Team page shows last week', details: 'It still lists last week’s roster.', 'head-approved': 'yes' },
  unknowns: [{ key: 'link', question: 'Which page is it?' }],
});

const signIn: SignInProvider = {
  authorizeUrl: ({ state }) => `https://tenant.example.test/authorize?state=${state}`,
  exchange: () =>
    Promise.resolve({
      ok: true,
      identity: { rockPersonId: '9001', subject: 'auth0|synthetic', expiresAt: new Date(NOW + 3_600_000) },
      displayName: 'Alex Synthetic',
    }),
};

function instance(server: FakeRedisServer, environment: 'deployed-preview' | 'test', name: string) {
  const client = new RedisProtocolClient({ url: URL_, connector: server.connector });
  const prefix = `ri:${environment}:`;
  const store = new UpstashStateStore({ client, keyPrefix: prefix });
  const ledger = new UpstashUsageLedger({ client, keyPrefix: prefix, now: () => NOW });
  let n = 0;
  const sessions = createSessions({
    store,
    signIn,
    access: { canSeeInternalRock: () => Promise.resolve(true) },
    serviceOrigin: SERVICE,
    pageOrigin: PAGE,
    now: () => NOW,
    random: (bytes) => Buffer.alloc(bytes, `${name}${String((n += 1))}`),
  });
  const filer = new InMemoryAskRockFiler(() => NOW);
  const gateway = createModelGateway({
    env: { RI_ENVIRONMENT: 'test' },
    mockProvider: new MockModelProvider({ [SCOPE_PURPOSE]: '{"kind":"in_scope"}', [DRAFT_PURPOSE]: DRAFT_ANSWER }),
    recordUsage: ledger.record,
    onUsageRecordingError: (error) => {
      throw error;
    },
    now: () => NOW,
  });
  let id = 0;
  const routes = createAskRockRoutes({
    environment: 'test',
    allowedOrigin: PAGE,
    store,
    identify: sessions.identify,
    templates: new StaticTemplateCatalog([
      syntheticIssueTemplate({ destination: { provider: 'basecamp', project: 'Synthetic sandbox', list: 'Synthetic list', verified: true } }),
    ]),
    gateway,
    model: 'synthetic-model',
    filer,
    now: () => NOW,
    newId: () => `${name}-${String((id += 1))}`,
  });
  const handler = createService({ environment: 'test', modelMode: 'mock', routes: [...sessions.routes, ...routes] });
  let cookie = '';
  const call = (path: string, init: { method?: string; body?: unknown } = {}) =>
    handler(
      new Request(`${SERVICE}${path}`, {
        method: init.method ?? 'GET',
        headers: { origin: PAGE, 'content-type': 'application/json', ...(cookie === '' ? {} : { cookie }) },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      }),
    );
  return {
    ledger,
    filer,
    call,
    useCookie: (value: string) => {
      cookie = value;
    },
    async signInNow(): Promise<string> {
      const login = await call('/v1/auth/login?returnTo=' + encodeURIComponent(`${PAGE}/ask-rock`));
      const state = new URL(login.headers.get('location') ?? '').searchParams.get('state') ?? '';
      const previous = cookie;
      cookie = login.headers.getSetCookie()[0]?.split(';')[0] ?? '';
      const back = await call(`/v1/auth/callback?code=synthetic&state=${state}`);
      cookie = previous;
      return (back.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`)) ?? '').split(';')[0] ?? '';
    },
  };
}

async function artifactFrom(response: Response): Promise<AskRockArtifact> {
  const text = await response.text();
  const line = text.split('\n\n').find((block) => block.startsWith('event: artifact.updated'));
  const data = /^data: (.+)$/m.exec(line ?? '')?.[1] ?? '{}';
  return (JSON.parse(data) as { artifact: AskRockArtifact }).artifact;
}

function setup() {
  const engine = new FakeUpstashTransport({ token: 'unused', now: () => NOW });
  const server = new FakeRedisServer(engine, PASSWORD);
  const count = () => engine.requests.length;
  // Upstash bills a script as one command plus one for every redis.call it runs. The
  // conditional write runs one GET per expectation and, when it applies, one SET or DEL per
  // write: counted here at its most, as if every script applied.
  const billed = () =>
    engine.requests.reduce((total, { command }) => {
      if (command[0] !== 'EVAL') return total + 1;
      return total + 1 + Number(command[3 + Number(command[2])]) + Number(command[4 + Number(command[2])]);
    }, 0);
  return { engine, server, count, billed };
}

describe('Ask Rock state on Redis, across two instances', () => {
  it('signs in on one instance and is recognised on the other', async () => {
    const { server } = setup();
    const a = instance(server, 'deployed-preview', 'a');
    const b = instance(server, 'deployed-preview', 'b');
    const cookie = await a.signInNow();
    expect(cookie).toMatch(new RegExp(`^${SESSION_COOKIE}=`));
    b.useCookie(cookie);
    expect((await b.call('/v1/ask-rock/readiness')).status).toBe(200);
  });

  it('keeps the conversation and draft where any instance can continue them, with an expiry', async () => {
    const { server, engine } = setup();
    const a = instance(server, 'deployed-preview', 'a');
    const b = instance(server, 'deployed-preview', 'b');
    const cookie = await a.signInNow();
    a.useCookie(cookie);
    b.useCookie(cookie);
    const artifact = await artifactFrom(
      await a.call('/v1/ask-rock/turns', {
        method: 'POST',
        body: { conversationId: null, clientTurnId: 'turn-1', message: 'The team page shows last week' },
      }),
    );
    const read = await b.call(`/v1/ask-rock/drafts/${artifact.draftId}`);
    expect(read.status).toBe(200);
    // Every write of conversation, draft and session state carries an expiry; none is kept forever.
    const stateWrites = engine.requests.filter((r) => r.command[0] === 'SET');
    expect(stateWrites.length).toBeGreaterThan(0);
    expect(stateWrites.every((r) => r.command.includes('EX'))).toBe(true);
  });

  it('files once when the same confirmation reaches two instances', async () => {
    const { server } = setup();
    const a = instance(server, 'deployed-preview', 'a');
    const b = instance(server, 'deployed-preview', 'b');
    const cookie = await a.signInNow();
    a.useCookie(cookie);
    b.useCookie(cookie);
    const artifact = await artifactFrom(
      await a.call('/v1/ask-rock/turns', {
        method: 'POST',
        body: { conversationId: null, clientTurnId: 'turn-1', message: 'The team page shows last week' },
      }),
    );
    const edited = AskRockDraftResponseSchema.parse(
      await (
        await a.call(`/v1/ask-rock/drafts/${artifact.draftId}/fields/link`, {
          method: 'PATCH',
          body: { value: 'https://site.example.test/team', baseRevision: artifact.revision },
        })
      ).json(),
    ).artifact;
    const body = { confirmedContentFingerprint: edited.contentFingerprint };
    const first = await a.call(`/v1/ask-rock/drafts/${artifact.draftId}/submissions`, { method: 'POST', body });
    const second = await b.call(`/v1/ask-rock/drafts/${artifact.draftId}/submissions`, { method: 'POST', body });
    expect(first.status).toBe(200);
    expect(AskRockDraftResponseSchema.parse(await second.json()).artifact.state).toBe('submitted');
    expect(a.filer.calls + b.filer.calls).toBe(1);
  });

  it('records model usage durably, readable from either instance', async () => {
    const { server } = setup();
    const a = instance(server, 'deployed-preview', 'a');
    const b = instance(server, 'deployed-preview', 'b');
    a.useCookie(await a.signInNow());
    await a.call('/v1/ask-rock/turns', {
      method: 'POST',
      body: { conversationId: null, clientTurnId: 'turn-1', message: 'The team page shows last week' },
    });
    const records = await b.ledger.recordsBetween(new Date(NOW - 60_000), new Date(NOW + 1));
    expect(records.map((r) => r.purpose)).toEqual([SCOPE_PURPOSE, DRAFT_PURPOSE]);
  });

  it('keeps environments apart on a shared Redis', async () => {
    const { server } = setup();
    const preview = instance(server, 'deployed-preview', 'p');
    const test = instance(server, 'test', 't');
    const cookie = await preview.signInNow();
    test.useCookie(cookie);
    expect((await test.call('/v1/ask-rock/readiness')).status).toBe(401);
  });
});

describe('Redis commands per step (the cost projection’s inputs)', () => {
  it('stays within a fixed budget for sign-in, a turn, a read, an edit and a filing', async () => {
    const { server, count, billed } = setup();
    const a = instance(server, 'deployed-preview', 'a');
    const steps: Record<string, number> = {};
    const billedSteps: Record<string, number> = {};
    let before = count();
    let billedBefore = billed();
    const mark = (name: string) => {
      steps[name] = count() - before;
      billedSteps[name] = billed() - billedBefore;
      before = count();
      billedBefore = billed();
    };
    const cookie = await a.signInNow();
    a.useCookie(cookie);
    mark('signIn');
    await a.call('/v1/ask-rock/readiness');
    mark('readiness');
    const artifact = await artifactFrom(
      await a.call('/v1/ask-rock/turns', {
        method: 'POST',
        body: { conversationId: null, clientTurnId: 'turn-1', message: 'The team page shows last week' },
      }),
    );
    mark('turn');
    await a.call(`/v1/ask-rock/drafts/${artifact.draftId}`);
    mark('draftRead');
    const edited = AskRockDraftResponseSchema.parse(
      await (
        await a.call(`/v1/ask-rock/drafts/${artifact.draftId}/fields/link`, {
          method: 'PATCH',
          body: { value: 'https://site.example.test/team', baseRevision: artifact.revision },
        })
      ).json(),
    ).artifact;
    mark('edit');
    await a.call(`/v1/ask-rock/drafts/${artifact.draftId}/submissions`, {
      method: 'POST',
      body: { confirmedContentFingerprint: edited.contentFingerprint },
    });
    mark('submit');
    // Printed for the handoff; the assertions below are the budget.
    console.info('redis-commands-per-step', JSON.stringify(steps));
    console.info('upstash-billed-commands-per-step', JSON.stringify(billedSteps));
    expect(steps['signIn']).toBeLessThanOrEqual(4);
    expect(steps['readiness']).toBeLessThanOrEqual(2);
    // Mock mode: no spend check. Live adds one ZRANGEBYSCORE and one GET (the arming marker) per model call.
    expect(steps['turn']).toBeLessThanOrEqual(7);
    expect(steps['draftRead']).toBeLessThanOrEqual(2);
    // No lock: an edit reads its draft and its conversation and writes both in one conditional write
    // (the conversation again, unchanged, so the two lapse together); a submission reads its
    // conversation (so a draft the conversation moved on from is never filed), then claims and
    // records the filing with two conditional writes.
    expect(steps['edit']).toBeLessThanOrEqual(4);
    expect(steps['submit']).toBeLessThanOrEqual(5);
    // What the free plan's 500,000 commands a month are spent on, scripts counted as Upstash bills them.
    expect(billedSteps['turn']).toBeLessThanOrEqual(13);
    expect(billedSteps['edit']).toBeLessThanOrEqual(8);
    expect(billedSteps['submit']).toBeLessThanOrEqual(12);
  });
});
