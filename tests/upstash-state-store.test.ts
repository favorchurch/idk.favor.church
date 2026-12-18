import { describe, expect, it } from 'vitest';
import {
  createUpstashStateStoreFromEnv,
  UpstashError,
  UpstashStateStore,
  type UpstashTransport,
} from '../src/adapters/upstash/index.js';
import { StateStoreUnavailableError } from '../src/ports/state-store.js';
import { FakeUpstashTransport } from '../src/testing/fake-upstash-transport.js';

const TOKEN = 'synthetic-token-9f3a1c';
const URL_ = 'https://synthetic-db.example.test';

function storeOver(fake: FakeUpstashTransport, extra: { keyPrefix?: string; timeoutMs?: number } = {}) {
  return new UpstashStateStore({ url: URL_, token: TOKEN, transport: fake.transport, ...extra });
}

const respond =
  (status: number, body: string): UpstashTransport =>
  () =>
    Promise.resolve(new Response(body, { status }));

describe('the Redis commands the Upstash adapter sends', () => {
  it('sends GET key', async () => {
    const fake = new FakeUpstashTransport({ token: TOKEN });
    await storeOver(fake).get('a');
    expect(fake.requests.map((request) => request.command)).toEqual([['GET', 'a']]);
  });

  it('sends SET key value, with EX seconds only when asked', async () => {
    const fake = new FakeUpstashTransport({ token: TOKEN });
    const store = storeOver(fake);
    await store.set('a', 'v');
    await store.set('b', 'v', { ttlSeconds: 90 });
    expect(fake.requests.map((request) => request.command)).toEqual([
      ['SET', 'a', 'v'],
      ['SET', 'b', 'v', 'EX', '90'],
    ]);
  });

  it('sends setIfAbsent as one atomic SET ... NX, never a GET followed by a SET', async () => {
    const fake = new FakeUpstashTransport({ token: TOKEN });
    const store = storeOver(fake);
    await store.setIfAbsent('a', 'v');
    await store.setIfAbsent('b', 'v', { ttlSeconds: 30 });
    expect(fake.requests.map((request) => request.command)).toEqual([
      ['SET', 'a', 'v', 'NX'],
      ['SET', 'b', 'v', 'NX', 'EX', '30'],
    ]);
  });

  it('sends DEL key', async () => {
    const fake = new FakeUpstashTransport({ token: TOKEN });
    await storeOver(fake).delete('a');
    expect(fake.requests.map((request) => request.command)).toEqual([['DEL', 'a']]);
  });

  it('posts to the configured URL with the token as a bearer credential, and only there', async () => {
    const fake = new FakeUpstashTransport({ token: TOKEN });
    await storeOver(fake).get('a');
    expect(fake.requests[0]?.url).toBe(`${URL_}/`);
    expect(fake.requests[0]?.authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.stringify(fake.requests[0]?.command)).not.toContain(TOKEN);
  });

  it('never follows a redirect, which would send the command on to another address', async () => {
    const seen: RequestInit[] = [];
    const fake = new FakeUpstashTransport({ token: TOKEN });
    const store = new UpstashStateStore({ url: URL_, token: TOKEN, transport: (url, init) => {
      seen.push(init);
      return fake.transport(url, init);
    } });
    await store.set('a', 'b');
    expect(seen[0]?.redirect).toBe('error');
  });

  it('prefixes every key, so two environments cannot read each other', async () => {
    const fake = new FakeUpstashTransport({ token: TOKEN });
    const preview = storeOver(fake, { keyPrefix: 'ri:deployed-preview:' });
    const other = storeOver(fake, { keyPrefix: 'ri:deployed-production:' });
    await preview.set('k', 'preview value');
    expect(fake.requests[0]?.command).toEqual(['SET', 'ri:deployed-preview:k', 'preview value']);
    await expect(other.get('k')).resolves.toBeNull();
    await expect(preview.get('k')).resolves.toBe('preview value');
  });
});

describe('the Upstash adapter never leaks its token', () => {
  const failures: Array<[string, UpstashTransport]> = [
    ['the transport throws an error that quotes the request', () => Promise.reject(new Error(`fetch failed: Bearer ${TOKEN}`))],
    ['the server rejects the call and echoes the credential', respond(401, JSON.stringify({ error: `bad token ${TOKEN}` }))],
    ['the server answers with a Redis error', respond(200, JSON.stringify({ error: `ERR ${TOKEN}` }))],
    ['the server answers with something that is not JSON', respond(502, `gateway error for ${TOKEN}`)],
  ];

  it.each(failures)('when %s', async (_name, transport) => {
    const store = new UpstashStateStore({ url: URL_, token: TOKEN, transport });
    for (const call of [
      () => store.get('k'),
      () => store.set('k', 'v'),
      () => store.setIfAbsent('k', 'v'),
      () => store.delete('k'),
      () => store.applyIfUnchanged({ expect: [{ key: 'k', value: null }], write: [{ key: 'k', value: 'v' }] }),
    ]) {
      const error = await call().then(
        () => undefined,
        (caught: unknown) => caught,
      );
      // Every failure reaches the service as "storage unavailable", never as a raw transport error.
      expect(error).toBeInstanceOf(StateStoreUnavailableError);
      const thrown = error as StateStoreUnavailableError;
      expect(thrown.message).not.toContain(TOKEN);
      expect(thrown.stack ?? '').not.toContain(TOKEN);
      expect(thrown.cause).toBeUndefined();
      expect(JSON.stringify(thrown, Object.getOwnPropertyNames(thrown))).not.toContain(TOKEN);
    }
  });

  it('says what failed without the credential, and still redacts one a server echoes', async () => {
    const store = new UpstashStateStore({
      url: URL_,
      token: TOKEN,
      transport: respond(401, JSON.stringify({ error: `Unauthorized ${TOKEN}` })),
    });
    await expect(store.get('k')).rejects.toThrow('Upstash GET failed (HTTP 401): Unauthorized [redacted]');
  });

  it('refuses a missing token or a URL that would send it in the clear', () => {
    const transport = respond(200, '{}');
    expect(() => new UpstashStateStore({ url: URL_, token: '  ', transport })).toThrow(UpstashError);
    for (const url of ['http://synthetic-db.example.test', 'not a url', 'ftp://synthetic-db.example.test']) {
      const attempt = () => new UpstashStateStore({ url, token: TOKEN, transport });
      expect(attempt).toThrow(UpstashError);
      expect(attempt).not.toThrow(TOKEN);
    }
    expect(() => new UpstashStateStore({ url: 'http://localhost:8079', token: TOKEN, transport })).not.toThrow();
  });
});

describe('the Upstash adapter on odd answers', () => {
  it('treats an answer of the wrong type as an error rather than a value', async () => {
    const wrongType = (result: unknown) =>
      new UpstashStateStore({
        url: URL_,
        token: TOKEN,
        transport: respond(200, JSON.stringify({ result })),
      });
    await expect(wrongType(42).get('k')).rejects.toThrow(UpstashError);
    await expect(wrongType('not OK').set('k', 'v')).rejects.toThrow(UpstashError);
    await expect(wrongType(1).setIfAbsent('k', 'v')).rejects.toThrow(UpstashError);
    // An unexpected reply is storage being unavailable to the routes, answered 503 rather than a crash.
    await expect(wrongType(42).get('k')).rejects.toBeInstanceOf(StateStoreUnavailableError);
  });

  it('gives each request a timeout', async () => {
    let signal: AbortSignal | null | undefined;
    const store = new UpstashStateStore({
      url: URL_,
      token: TOKEN,
      timeoutMs: 1234,
      transport: (_url, init) => {
        signal = init.signal;
        return Promise.resolve(new Response(JSON.stringify({ result: null })));
      },
    });
    await store.get('k');
    expect(signal).toBeInstanceOf(AbortSignal);
  });
});

describe('createUpstashStateStoreFromEnv', () => {
  const fake = new FakeUpstashTransport({ token: TOKEN });
  const names = { url: 'UPSTASH_KV_REST_API_URL', token: 'UPSTASH_KV_REST_API_TOKEN' };

  it('builds no store when neither variable is set', () => {
    expect(createUpstashStateStoreFromEnv({}, { transport: fake.transport })).toBeUndefined();
    expect(createUpstashStateStoreFromEnv({ [names.url]: ' ', [names.token]: '' }, { transport: fake.transport })).toBeUndefined();
  });

  it('builds a working store when both are set, using the names rock-mcp uses', async () => {
    const store = createUpstashStateStoreFromEnv(
      { [names.url]: URL_, [names.token]: TOKEN },
      { transport: fake.transport, keyPrefix: 'p:' },
    );
    await store?.set('k', 'v');
    expect(fake.requests.at(-1)?.command).toEqual(['SET', 'p:k', 'v']);
  });

  it('refuses a half-configured deployment, naming the missing variable and nothing secret', () => {
    expect(() => createUpstashStateStoreFromEnv({ [names.token]: TOKEN }, { transport: fake.transport })).toThrow(
      /UPSTASH_KV_REST_API_URL is not set/,
    );
    expect(() => createUpstashStateStoreFromEnv({ [names.url]: URL_ }, { transport: fake.transport })).toThrow(
      /UPSTASH_KV_REST_API_TOKEN is not set/,
    );
    expect(() => createUpstashStateStoreFromEnv({ [names.token]: TOKEN }, { transport: fake.transport })).not.toThrow(
      TOKEN,
    );
  });
});

describe('errors from a client the adapter did not write', () => {
  it.each([
    ['a plain error', new TypeError(`socket failed for ${TOKEN}`)],
    ['a storage error it wrote itself', new StateStoreUnavailableError(`connection failed: ${TOKEN}`)],
    ['an error whose name carries it', Object.assign(new Error('x'), { name: `Err ${TOKEN}` })],
  ])('keep nothing of %s, since it might quote a credential', async (_name, thrown) => {
    const store = new UpstashStateStore({ client: { command: () => Promise.reject(thrown) } });
    const error = await store.get('k').then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(StateStoreUnavailableError);
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain(TOKEN);
  });

  it('refuses a REST URL that carries a user name or password', () => {
    expect(
      () => new UpstashStateStore({ url: `https://user:${TOKEN}@db.example.test`, token: TOKEN, transport: () => Promise.reject(new Error('unused')) }),
    ).toThrow(/must not carry/);
  });

  it('refuses an unexpected reply to DEL', async () => {
    const store = new UpstashStateStore({ client: { command: () => Promise.resolve('not deleted') } });
    await expect(store.delete('k')).rejects.toBeInstanceOf(StateStoreUnavailableError);
  });
});
