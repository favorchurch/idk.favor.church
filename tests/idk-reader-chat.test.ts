// Reading idk from an assistant, over the composed application, the real migrations and row rules.
// Synthetic people, tokens and articles only; Rock is a table of made-up answers.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AccessMapGrant, Campus } from '../src/domain/idk/access-v2.js';
import { createModelGateway } from '../src/model-gateway/gateway.js';
import { createIdkApplication } from '../src/service/idk/compose.js';
import type { IdentityDependencies } from '../src/service/idk/identity/index.js';
import { stewardConfigFromEnv } from '../src/service/idk/steward/config.js';
import { createService, type RouteDefinition, type ServiceHandler } from '../src/service/router.js';
import { InMemoryStateStore } from '../src/testing/in-memory-state-store.js';
import { A, knowledgeHarness, LINK_HOSTS, paragraph, type Harness } from './idk-knowledge-fixture.js';
import { testCipher } from './idk-sealing-support.js';

const ORIGIN = 'https://idk-preview.example.test';
const READER = '/v1/reader/mcp';
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
/** Shaped like a sign-in token, and worth nothing: only the made-up Rock below knows it. */
const token = (who: string, alg = 'RS256') => `${encode({ alg })}.${encode({ who })}.c3ludGhldGlj`;

const staffAt = (campus: Campus): AccessMapGrant => ({ grant: 'tier-staff', principalKind: 'SecurityRole', principalGuid: `staff-${campus}`, campus });
const GRANTS: AccessMapGrant[] = [
  staffAt('MNL'), staffAt('BNE'), staffAt('SEL'),
  { grant: 'edit', principalKind: 'SecurityRole', principalGuid: 'editors', campus: 'GLB' },
  { grant: 'bots', principalKind: 'SecurityRole', principalGuid: 'bots', campus: 'GLB' },
];
interface Someone { id: string; campus: Campus | null; roles: string[]; active: boolean }
const start = (): Record<string, Someone> => ({
  ana: { id: '9001', campus: 'MNL', roles: [], active: true },
  ben: { id: '9002', campus: 'MNL', roles: ['staff-MNL', 'staff-BNE', 'staff-SEL', 'editors'], active: true },
  sel: { id: '9003', campus: 'SEL', roles: [], active: true },
  bot: { id: '9004', campus: null, roles: ['bots'], active: true },
  gone: { id: '9005', campus: 'MNL', roles: ['staff-MNL'], active: false },
});

let h: Harness;
let routes: RouteDefinition[];
let service: ServiceHandler;
let rock = start();
let rockDown = false;
let asked: string[] = [];
const clock = { ms: Date.parse('2026-12-10T08:00:00Z') };
const byId = (id: string) => Object.values(rock).find((one) => one.id === id);

function compose(extra: Partial<IdentityDependencies>) {
  return createIdkApplication({
    db: h.db, cipher: testCipher(), serviceOrigin: ORIGIN,
    identity: {
      environment: 'preview', serviceOrigin: ORIGIN,
      signIn: { authorizeUrl: () => 'https://tenant.example.test/authorize', exchange: async () => ({ ok: false }) } as never,
      sessions: new InMemoryStateStore(),
      grants: { forEnvironment: async () => [], killSwitchEngaged: async () => false },
      memberships: { activeSecurityRoles: async () => new Set<number>() },
      personStanding: { isActivePerson: async (id) => byId(id)?.active === true },
      accessMap: {
        forEnvironment: async () => GRANTS,
        familyCampus: async (id) => byId(id)?.campus ?? null,
        activePrincipals: async (id) => new Set((byId(id)?.roles ?? []).map((role) => `SecurityRole:${role}`)),
      },
      workerTokens: { verify: () => Promise.resolve(null) },
      now: () => clock.ms,
      ...extra,
    },
    gateway: createModelGateway({ env: { RI_ENVIRONMENT: 'test' } }), model: 'mock', linkHosts: LINK_HOSTS,
    templates: { list: () => Promise.resolve([]) }, steward: stewardConfigFromEnv({ IDK_SERVICE_ORIGIN: ORIGIN }), cronSecret: undefined,
  });
}

beforeAll(async () => {
  h = await knowledgeHarness();
  await h.publish(A.email, [
    { t: 'answer', text: 'Send the brief by **Tuesday noon**.[^1]' },
    { t: 'h2', text: 'When it is due', id: 'when-it-is-due' },
    paragraph('It goes out on Thursday. See [the form](https://forms.example.test/brief) or [an old page](/how-requests-work).'),
    { t: 'h3', text: 'Late briefs', id: 'late-briefs' },
    paragraph('Ask first. An <b>angle bracket</b> is only text.'.replace(/<\/?b>/g, '')),
    { t: 'h2', text: 'Who to ask', id: 'who-to-ask' },
    { t: 'campus', standard: 'Ask the communications team.', campuses: [{ name: 'Manila', text: 'Ask Pipit.' }, { name: 'Seoul', text: 'Ask Magpie.' }] },
  ], { title: 'The weekend email', summary: 'How the weekend email request works.' });
  routes = compose({
    tokenOwner: {
      async ownerOf(presented) {
        asked.push(presented);
        if (rockDown) throw new Error('synthetic outage at https://rock.example.test');
        const name = (JSON.parse(Buffer.from(presented.split('.')[1] ?? '', 'base64url').toString()) as { who: string }).who;
        const person = rock[name];
        return person === undefined ? null : { rockPersonId: person.id, displayName: 'Synthetic Person' };
      },
    },
  }).routes;
  service = createService({ environment: 'test', modelMode: 'mock', routes });
});
afterAll(async () => h.db.close());
beforeEach(() => { rock = start(); rockDown = false; asked = []; clock.ms += 120_000; });

interface Answer {
  isError?: boolean;
  content: { text: string }[];
  structuredContent?: { articles?: { article: string }[]; sections?: { id: string }[]; url?: string };
  _meta?: Record<string, { title: string; groups?: { label?: string; rows: { id: string; title: string }[] }[]; form?: { fields: { name: string; options?: { value: string }[] }[] } }>;
}
const send = (bearer: string | null, body: unknown, headers: Record<string, string> = {}, path = READER) =>
  service(new Request(`${ORIGIN}${path}`, {
    method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...(bearer === null ? {} : { authorization: `Bearer ${bearer}` }), ...headers },
  }));
async function call(who: string, name: string, args: Record<string, unknown> = {}): Promise<Answer> {
  const response = await send(token(who), { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  expect(response.status).toBe(200);
  return ((await response.json()) as { result: Answer }).result;
}
const names = (answer: Answer) => (answer.structuredContent?.articles ?? []).map((one) => one.article);
const screen = (answer: Answer) => Object.values(answer._meta ?? {})[0];

describe('searching idk from an assistant', () => {
  it('finds, narrows and lists only what this person may read', async () => {
    expect(names(await call('ana', 'idk_search', { query: 'email' }))).toEqual(['weekend-email']);
    expect(names(await call('ana', 'idk_search', { query: 'requests', kind: 'guide' }))).toEqual(['how-requests-work']);
    expect(names(await call('ana', 'idk_search'))).toEqual(['how-requests-work', 'weekend-email']);
    expect(names(await call('ben', 'idk_search'))).toContain('payroll-dates');
    // An article for Manila only is not there for someone from Seoul.
    expect(names(await call('sel', 'idk_search'))).toEqual(['weekend-email']);
  });

  it('gives nothing away about an article the person may not read: not its title, a snippet, a count or its kind', async () => {
    const answer = await call('ana', 'idk_search', { query: 'zanzibar payroll' });
    expect(names(answer)).toEqual([]);
    const said = JSON.stringify(answer);
    for (const hidden of ['Payroll dates', 'twentieth', 'policy', 'Leader notes', 'reference']) expect(said).not.toContain(hidden);
    expect(names(await call('ben', 'idk_search', { query: 'zanzibar' }))).toEqual(['leader-notes', 'payroll-dates']);
    const kinds = screen(await call('ben', 'idk_search'))?.form?.fields.find((field) => field.name === 'kind')?.options?.map((o) => o.value);
    expect(kinds).toEqual(['', 'guide', 'policy', 'reference', 'sop']);
  });

  it('answers a question asked as a sentence', async () => {
    expect(names(await call('ana', 'idk_search', { query: 'please explain the weekend email request' }))).toEqual(['weekend-email']);
  });

  it.each([
    [{ query: 'x'.repeat(301) }, 'query'], [{ query: 5 }, 'query'], [{ query: 'a\0b' }, 'query'],
    [{ kind: '<b>' }, 'kind'], [{ campus: 'NYC' }, 'campus'], [{ audience: 'staff' }, 'audience'],
  ])('refuses arguments it does not know: %j', async (args, word) => {
    const answer = await call('ana', 'idk_search', args);
    expect(answer.isError).toBe(true);
    expect(answer.content[0]?.text).toContain(word);
  });
});

describe('reading an article from an assistant', () => {
  it('opens an article, then a section with its source, and gives the address to cite', async () => {
    const opened = await call('ana', 'idk_read', { article: 'weekend-email' });
    expect(opened.content[0]?.text).toContain('Send the brief by Tuesday noon. [1]');
    expect(opened.content[0]?.text).toContain('[1] The synthetic request SOP (Decision record');
    expect(opened.content[0]?.text).not.toContain('goes out on Thursday');
    expect(opened.structuredContent?.sections?.map((s) => s.id)).toEqual(['when-it-is-due', 'late-briefs', 'who-to-ask']);

    const section = await call('ana', 'idk_read', { article: 'weekend-email', section: 'when-it-is-due' });
    const said = section.content[0]?.text ?? '';
    expect(said).toContain('The weekend email: When it is due');
    expect(said).toContain('the form (https://forms.example.test/brief)');
    expect(said).toContain(`an old page (${ORIGIN}/how-requests-work)`);
    expect(said).toContain('## Late briefs');
    expect(said).not.toContain('communications team');
    expect(section.structuredContent?.url).toBe(`${ORIGIN}/weekend-email#when-it-is-due`);
    expect(screen(section)?.title).toBe('When it is due');
  });

  it('follows an old address, and leaves out the campus notes of other campuses', async () => {
    const answer = await call('sel', 'idk_read', { article: 'sunday-email', section: 'who-to-ask' });
    expect(answer.structuredContent?.url).toBe(`${ORIGIN}/weekend-email#who-to-ask`);
    expect(answer.content[0]?.text).toContain('Ask Magpie');
    expect(JSON.stringify(answer)).not.toContain('Pipit');
  });

  it('answers the same for an article that is not there and one this person may not read', async () => {
    const hidden = await call('ana', 'idk_read', { article: 'payroll-dates' });
    expect(hidden.isError).toBe(true);
    expect(await call('ana', 'idk_read', { article: 'no-such-article' })).toEqual(hidden);
    expect(await call('ana', 'idk_read', { article: 'payroll-dates', section: 'anything' })).toEqual(hidden);
    expect((await call('ben', 'idk_read', { article: 'payroll-dates' })).content[0]?.text).toContain('twentieth');
  });

  it('refuses a section the article does not have, and a name that is not one', async () => {
    expect((await call('ana', 'idk_read', { article: 'weekend-email', section: 'nope' })).content[0]?.text).toBe('This article has no such section.');
    expect((await call('ana', 'idk_read', { article: '../secrets' })).isError).toBe(true);
    expect((await call('ana', 'idk_read')).isError).toBe(true);
  });
});

describe('who may read idk from an assistant', () => {
  const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' };

  it('needs the person’s own sign-in token, and sends Rock nothing else', async () => {
    expect((await send(null, list)).status).toBe(401);
    for (const other of ['opaque-bot-token', token('ana', 'EdDSA'), token('ana', 'none'), `${token('ana')}.extra`]) {
      expect((await send(other, list)).status, other).toBe(401);
    }
    expect(asked).toEqual([]);
    expect((await send(token('stranger'), list)).status).toBe(401);
    // A signed-in browser's cookie is not a way in.
    expect((await send(null, list, { cookie: 'idk_session=synthetic' })).status).toBe(401);
  });

  it('refuses someone Rock no longer holds as active, before any query', async () => {
    const response = await send(token('gone'), list);
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain('idk_');
  });

  it('stops at an outage, and says nothing about where', async () => {
    rockDown = true;
    const response = await send(token('ben'), list);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('rock');
  });

  it('decides again on every call: a role taken away takes its articles with it', async () => {
    expect((await call('ben', 'idk_read', { article: 'payroll-dates' })).isError).toBeUndefined();
    rock['ben'] = { id: '9002', campus: 'MNL', roles: [], active: true };
    clock.ms += 60_000;
    expect((await call('ben', 'idk_read', { article: 'payroll-dates' })).isError).toBe(true);
    expect(names(await call('ben', 'idk_search'))).not.toContain('payroll-dates');
    delete rock['ben'];
    expect((await send(token('ben'), list)).status).toBe(401);
  });

  it('gives a bot’s Rock person no more than any signed-in person', async () => {
    expect(names(await call('bot', 'idk_search'))).toEqual(['weekend-email']);
  });

  it('offers two tools that only read, and none of the bots’ or publishers’', async () => {
    const { result } = (await (await send(token('ben'), list)).json()) as { result: { tools: { name: string; annotations: { readOnlyHint: boolean } }[] } };
    expect(result.tools.map((tool) => [tool.name, tool.annotations.readOnlyHint])).toEqual([['idk_search', true], ['idk_read', true]]);
    for (const name of ['knowledge_publish', 'knowledge_search', 'sources_list']) {
      const response = await send(token('ben'), { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } });
      expect(await response.json()).toMatchObject({ error: { message: 'Unknown tool' } });
    }
  });
});

describe('the addresses', () => {
  const browser = { accept: 'text/html,application/xhtml+xml', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
  const get = (path: string, headers: Record<string, string> = {}, handler = service) => handler(new Request(`${ORIGIN}${path}`, { headers }));

  it('gives a browser the page at /mcp, and never gives an assistant a page', async () => {
    const page = await get('/mcp', browser);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(page.headers.get('cache-control')).toBe('private, no-store');
    expect(await page.text()).toContain('Codex');
    for (const headers of [{ accept: 'text/event-stream' }, {}, { ...browser, authorization: `Bearer ${token('ana')}` }]) {
      const response = await get('/mcp', headers as Record<string, string>);
      expect(response.status).toBe(405);
      expect(response.headers.get('content-type')).toContain('application/json');
    }
    expect((await get(READER, browser)).status).toBe(405);
  });

  it('is not there at all until it is switched on', async () => {
    const off = compose({}).routes;
    expect(off.map((route) => route.pattern)).not.toContain(READER);
    const handler = createService({ environment: 'test', modelMode: 'mock', routes: off });
    expect((await get('/mcp', browser, handler)).status).toBe(404);
  });
});
