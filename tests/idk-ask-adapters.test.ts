import { describe, expect, it } from 'vitest';
import { BasecampFilingProvider, dedupeMarker, RequestNotSent, type HttpTransport } from '../src/adapters/basecamp/filing.js';
import { LaunchpadAuthorizer } from '../src/adapters/basecamp/oauth.js';
import type { FilingRequest } from '../src/ports/idk/filing.js';

// Synthetic ids and hosts only. Every exchange goes through a fake transport; nothing reaches a network.
const KEY = 'a'.repeat(64);
const API = 'https://bc.example.test';
const target = { account: '1000001', container: '2000002', list: '3000003' };
const filing: FilingRequest = {
  dedupeKey: KEY, target, title: 'Synthetic issue <b>', accessToken: 'synthetic-token',
  fields: [{ label: 'What happened', value: 'It <script> broke' }],
  files: [{ name: 'log.txt', mediaType: 'text/plain', bytes: new TextEncoder().encode('synthetic') }],
};
const todo = (id: number, key = KEY) => ({ id, app_url: `${API}/todos/${String(id)}`, created_at: '2026-12-10T08:00:00Z', description: `<div>${dedupeMarker(key)}</div>` });

type Route = (request: Parameters<HttpTransport>[0]) => { status: number; body?: unknown; headers?: Record<string, string> } | 'throw' | 'not-sent';
function transport(route: Route): HttpTransport & { seen: Parameters<HttpTransport>[0][] } {
  const seen: Parameters<HttpTransport>[0][] = [];
  const fn = (request: Parameters<HttpTransport>[0]) => {
    seen.push(request);
    const answer = route(request);
    if (answer === 'throw') return Promise.reject(new Error('synthetic timeout'));
    if (answer === 'not-sent') return Promise.reject(new RequestNotSent('synthetic dns failure'));
    return Promise.resolve({ status: answer.status, headers: answer.headers ?? {}, body: answer.body === undefined ? '' : JSON.stringify(answer.body) });
  };
  return Object.assign(fn, { seen });
}
const provider = (t: HttpTransport) => new BasecampFilingProvider({ transport: t, userAgent: 'idk synthetic test', apiBase: API });

describe('the Basecamp filing adapter', () => {
  it('uploads files, creates the to-do with the dedupe marker, and reports filed only from the read-back record', async () => {
    const t = transport((r) => r.url.includes('/attachments.json') ? { status: 201, body: { attachable_sgid: 'sgid-1' } }
      : r.method === 'POST' ? { status: 201, body: { id: 77 } } : { status: 200, body: todo(77) });
    expect(await provider(t).file(filing)).toEqual({ kind: 'filed', reference: '77', url: `${API}/todos/77`, filedAt: '2026-12-10T08:00:00Z' });
    const created = t.seen.find((r) => r.url.endsWith('/todolists/3000003/todos.json'));
    const body = JSON.parse(created?.body as string) as { content: string; description: string };
    expect(body.content).toBe('Synthetic issue <b>');
    expect(body.description).toContain('&lt;script&gt;');
    expect(body.description).toContain('<bc-attachment sgid="sgid-1">');
    expect(body.description).toContain(dedupeMarker(KEY));
    expect(created?.headers['authorization']).toBe('Bearer synthetic-token');
  });

  it('is uncertain after a server error or silence once the create was sent, or when the read-back fails', async () => {
    const upload = { status: 201, body: { attachable_sgid: 's' } };
    for (const create of [{ status: 504 }, { status: 500 }, 'throw' as const]) {
      const t = transport((r) => r.url.includes('/attachments.json') ? upload : create);
      expect((await provider(t).file(filing)).kind).toBe('uncertain');
    }
    const unreadable = transport((r) => r.url.includes('/attachments.json') ? upload : r.method === 'POST' ? { status: 201, body: { id: 5 } } : { status: 500 });
    expect(await provider(unreadable).file(filing)).toEqual({ kind: 'uncertain', code: 'read_back_failed' });
  });

  it('fails definitively when Basecamp refuses, or the request never left', async () => {
    const upload = { status: 201, body: { attachable_sgid: 's' } };
    const cases: [Route, string][] = [
      [(r) => r.url.includes('/attachments.json') ? upload : { status: 422 }, 'rejected'],
      [(r) => r.url.includes('/attachments.json') ? upload : { status: 401 }, 'unauthorized'],
      [(r) => r.url.includes('/attachments.json') ? upload : { status: 429 }, 'rate_limited'],
      [(r) => r.url.includes('/attachments.json') ? upload : 'not-sent', 'not_sent'],
      [() => ({ status: 500 }), 'rejected'],
    ];
    for (const [route, code] of cases) expect(await provider(transport(route)).file(filing)).toEqual({ kind: 'failed', code });
  });

  it('finds a filed record by its dedupe key across pages and completed to-dos, and says absent only after a complete search', async () => {
    const pages = transport((r) => {
      if (r.url.endsWith('/todos.json')) return { status: 200, body: [todo(1, 'b'.repeat(64))], headers: { Link: `<${API}/page2>; rel="next"` } };
      if (r.url === `${API}/page2`) return { status: 200, body: [] };
      if (r.url.endsWith('?completed=true')) return { status: 200, body: [todo(9)] };
      return { status: 200, body: todo(9) };
    });
    expect(await provider(pages).find({ dedupeKey: KEY, target, accessToken: 't' })).toMatchObject({ kind: 'found', reference: '9' });
    const none = transport(() => ({ status: 200, body: [] }));
    expect(await provider(none).find({ dedupeKey: KEY, target, accessToken: 't' })).toEqual({ kind: 'absent' });
    const broken = transport((r) => r.url.endsWith('?completed=true') ? 'throw' : { status: 200, body: [] });
    expect(await provider(broken).find({ dedupeKey: KEY, target, accessToken: 't' })).toEqual({ kind: 'unknown' });
    // A next page on another host is not followed: the person's token would go with it.
    const elsewhere = transport((r) => r.url.endsWith('/todos.json')
      ? { status: 200, body: [], headers: { Link: '<https://elsewhere.example.test/page2>; rel="next"' } } : { status: 200, body: [] });
    expect(await provider(elsewhere).find({ dedupeKey: KEY, target, accessToken: 't' })).toEqual({ kind: 'unknown' });
    // A full page whose next link was lost: Basecamp counted more than were read, so it is not absent.
    const cut = transport((r) => r.url.endsWith('/todos.json')
      ? { status: 200, body: [todo(1, 'b'.repeat(64))], headers: { 'X-Total-Count': '51' } } : { status: 200, body: [] });
    expect(await provider(cut).find({ dedupeKey: KEY, target, accessToken: 't' })).toEqual({ kind: 'unknown' });
    const counted = transport((r) => r.url.includes('/todos.json')
      ? { status: 200, body: [todo(1, 'b'.repeat(64))], headers: { 'X-Total-Count': '1' } } : { status: 200, body: [] });
    expect(await provider(counted).find({ dedupeKey: KEY, target, accessToken: 't' })).toEqual({ kind: 'absent' });
    expect(elsewhere.seen.some((r) => r.url.startsWith('https://elsewhere.example.test'))).toBe(false);
  });

  it('finds a filed record someone archived or trashed in Basecamp, and an unreadable archive search is not a negative', async () => {
    for (const status of ['archived', 'trashed']) {
      const moved = transport((r) => {
        if (r.url.endsWith(`?status=${status}`)) return { status: 200, body: [todo(9)] };
        if (r.url.endsWith('todos.json') || r.url.endsWith('?completed=true') || r.url.includes('?status=')) return { status: 200, body: [] };
        return { status: 200, body: todo(9) };
      });
      expect(await provider(moved).find({ dedupeKey: KEY, target, accessToken: 't' })).toMatchObject({ kind: 'found', reference: '9' });
    }
    const unreadable = transport((r) => r.url.endsWith('?status=trashed') ? { status: 500 } : { status: 200, body: [] });
    expect(await provider(unreadable).find({ dedupeKey: KEY, target, accessToken: 't' })).toEqual({ kind: 'unknown' });
  });
});

describe('the Launchpad authorizer', () => {
  const options = (t: HttpTransport) => ({
    transport: t, clientId: 'synthetic-client', clientSecret: () => Promise.resolve('synthetic-secret'),
    accountId: '1000001', userAgent: 'idk synthetic test', launchpadBase: 'https://launchpad.example.test',
  });

  it('builds the authorization address with state and an S256 challenge', () => {
    const url = new URL(new LaunchpadAuthorizer(options(transport(() => ({ status: 500 })))).authorizationUrl(
      { state: 's1', codeChallenge: 'c1', redirectUri: 'https://idk.example.test/cb' }));
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ type: 'web_server', state: 's1', code_challenge: 'c1', code_challenge_method: 'S256' });
  });

  it('exchanges a code and names the person, and refuses someone without the configured account', async () => {
    const t = transport((r) => r.url.endsWith('/authorization/token')
      ? { status: 200, body: { access_token: 'at', refresh_token: 'rt', expires_in: 1209600 } }
      : { status: 200, body: { identity: { first_name: 'Ana', last_name: 'Synthetic' }, accounts: [{ id: 1000001, product: 'bc3' }] } });
    const result = await new LaunchpadAuthorizer(options(t)).exchange({ code: 'c', codeVerifier: 'v', redirectUri: 'https://idk.example.test/cb' });
    expect(result.account).toEqual({ ref: '1000001', displayName: 'Ana Synthetic' });
    expect(result.tokens).toMatchObject({ accessToken: 'at', refreshToken: 'rt' });
    const other = transport((r) => r.url.endsWith('/authorization/token')
      ? { status: 200, body: { access_token: 'at' } }
      : { status: 200, body: { identity: {}, accounts: [{ id: 42, product: 'bc3' }] } });
    await expect(new LaunchpadAuthorizer(options(other)).exchange({ code: 'c', codeVerifier: 'v', redirectUri: 'x' })).rejects.toThrow();
  });
});
