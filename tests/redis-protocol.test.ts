import { describe, expect, it } from 'vitest';
import {
  chooseRedisBackend,
  createRedisProtocolClientFromEnv,
  encodeCommand,
  parseReplies,
  RedisError,
  RedisProtocolClient,
} from '../src/adapters/redis/resp-client.js';
import { UpstashStateStore, UpstashUsageLedger } from '../src/adapters/upstash/index.js';
import { FakeRedisServer } from '../src/testing/fake-redis-socket.js';
import { FakeUpstashTransport } from '../src/testing/fake-upstash-transport.js';

// Synthetic host and password. Nothing here reaches a network.
const PASSWORD = 'synthetic-redis-pass';
const URL_ = `rediss://:${PASSWORD}@redis.example.test:6380`;
const NOW = Date.parse('2026-12-02T08:00:00Z');

function setup(url = URL_) {
  const engine = new FakeUpstashTransport({ token: 'unused', now: () => NOW });
  const server = new FakeRedisServer(engine, PASSWORD);
  const client = new RedisProtocolClient({ url, connector: server.connector });
  return { engine, server, client };
}

describe('the RESP wire format', () => {
  it('reads replies split across chunks only once they are complete', () => {
    const whole = Buffer.from('+OK\r\n$5\r\nhello\r\n:3\r\n*2\r\n$1\r\na\r\n$-1\r\n');
    expect(parseReplies(whole.subarray(0, 12)).replies).toEqual(['OK']);
    const all = parseReplies(whole);
    expect(all.replies).toEqual(['OK', 'hello', 3, ['a', null]]);
    expect(all.used).toBe(whole.length);
  });

  it('counts bytes, not characters, so non-English text survives', () => {
    const encoded = encodeCommand(['SET', 'k', 'café “quoted”']);
    const [parsed] = parseReplies(encoded).replies;
    expect(parsed).toEqual(['SET', 'k', 'café “quoted”']);
  });
});

describe('Redis errors never carry the server’s own words', () => {
  it('keeps only the error code of an error reply', () => {
    const [reply] = parseReplies(Buffer.from(`-WRONGPASS invalid password ${PASSWORD} for user\r\n`)).replies;
    expect(reply).toBeInstanceOf(RedisError);
    expect((reply as RedisError).message).toBe('Redis refused the command: WRONGPASS.');
  });

  it('refuses a URL whose password is not valid percent-encoding, as a RedisError', () => {
    expect(() => new RedisProtocolClient({ url: 'rediss://:bad%ZZ@redis.example.test:6380' })).toThrow(RedisError);
  });

  it('turns a connector that throws into a RedisError without its message', async () => {
    const client = new RedisProtocolClient({
      url: URL_,
      connector: () => {
        throw new Error(`could not connect with ${PASSWORD}`);
      },
    });
    const error = await client.command(['GET', 'k']).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(RedisError);
    expect((error as Error).message).not.toContain(PASSWORD);
  });
});

describe('the native Redis client', () => {
  it('signs in once with the password and reuses the connection', async () => {
    const { client, server } = setup();
    expect(await client.command(['SET', 'a', '1'])).toBe('OK');
    expect(await client.command(['GET', 'a'])).toBe('1');
    expect(server.connections).toBe(1);
    expect(server.auths).toEqual([[PASSWORD]]);
  });

  it('signs in as a named user when the URL has one, for a scoped ACL user', async () => {
    const { client, server } = setup(`rediss://ri-preview:${PASSWORD}@redis.example.test:6380`);
    await client.command(['GET', 'a']);
    expect(server.auths).toEqual([['ri-preview', PASSWORD]]);
  });

  it('opens a new connection before a command after the old one sat idle, and not before', async () => {
    const engine = new FakeUpstashTransport({ token: 'unused', now: () => NOW });
    const server = new FakeRedisServer(engine, PASSWORD);
    let clock = NOW;
    const client = new RedisProtocolClient({ url: URL_, connector: server.connector, idleMs: 30_000, now: () => clock });
    expect(await client.command(['SET', 'a', '1'])).toBe('OK');
    clock += 10_000;
    expect(await client.command(['GET', 'a'])).toBe('1');
    expect(server.connections).toBe(1);
    clock += 31_000;
    expect(await client.command(['GET', 'a'])).toBe('1');
    expect(server.connections).toBe(2);
    expect(server.auths).toHaveLength(2);
  });

  it('answers concurrent callers in order', async () => {
    const { client } = setup();
    const results = await Promise.all([
      client.command(['SET', 'k1', 'one']),
      client.command(['SET', 'k2', 'two']),
      client.command(['GET', 'k1']),
      client.command(['GET', 'k2']),
    ]);
    expect(results).toEqual(['OK', 'OK', 'one', 'two']);
  });

  it('reconnects after a dropped connection instead of staying broken', async () => {
    const { client, server } = setup();
    server.failNextConnection = true;
    await expect(client.command(['GET', 'a'])).rejects.toBeInstanceOf(RedisError);
    expect(await client.command(['SET', 'a', '1'])).toBe('OK');
    expect(server.connections).toBe(2);
  });

  it('times out a silent connection, and the late close of that connection does not break the next one', async () => {
    const engine = new FakeUpstashTransport({ token: 'unused', now: () => NOW });
    const server = new FakeRedisServer(engine, PASSWORD);
    const client = new RedisProtocolClient({ url: URL_, connector: server.connector, timeoutMs: 20 });
    server.hangNextConnection = true;
    await expect(client.command(['GET', 'a'])).rejects.toThrow(/timed out/);
    expect(await client.command(['SET', 'a', '1'])).toBe('OK');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(await client.command(['GET', 'a'])).toBe('1');
    expect(server.connections).toBe(2);
  });

  it('refuses a wrong password without quoting it', async () => {
    const engine = new FakeUpstashTransport({ token: 'unused' });
    const server = new FakeRedisServer(engine, 'the-real-one');
    const client = new RedisProtocolClient({ url: URL_, connector: server.connector });
    const error = await client.command(['GET', 'a']).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RedisError);
    expect(String(error)).not.toContain(PASSWORD);
  });

  it('refuses plain redis:// and a URL with no password', () => {
    expect(() => new RedisProtocolClient({ url: `redis://:${PASSWORD}@redis.example.test:6379` })).toThrow(/rediss/);
    expect(() => new RedisProtocolClient({ url: 'rediss://redis.example.test:6380' })).toThrow(/no password/);
  });

  it('never lets a deployment pick a backend by accident', () => {
    expect(chooseRedisBackend({})).toBeUndefined();
    expect(chooseRedisBackend({ REDIS_URL: URL_ })).toBe('redis-protocol');
    expect(chooseRedisBackend({ UPSTASH_KV_REST_API_URL: 'https://x.example.test', UPSTASH_KV_REST_API_TOKEN: 't' })).toBe('upstash-rest');
    expect(() => chooseRedisBackend({ REDIS_URL: URL_, UPSTASH_KV_REST_API_URL: 'https://x.example.test' })).toThrow(/Set one/);
  });

  it('is built from REDIS_URL, and not at all without it', () => {
    expect(createRedisProtocolClientFromEnv({})).toBeUndefined();
    expect(createRedisProtocolClientFromEnv({ REDIS_URL: URL_ })).toBeInstanceOf(RedisProtocolClient);
  });
});

describe('the state store and usage ledger on native Redis', () => {
  it('store, expire and deduplicate exactly as they do over REST', async () => {
    const { client } = setup();
    const store = new UpstashStateStore({ client, keyPrefix: 'ri:deployed-preview:' });
    await store.set('draft:1', 'synthetic', { ttlSeconds: 60 });
    expect(await store.get('draft:1')).toBe('synthetic');
    expect(await store.setIfAbsent('filing:k', 'first', { ttlSeconds: 60 })).toBe(true);
    expect(await store.setIfAbsent('filing:k', 'second', { ttlSeconds: 60 })).toBe(false);
    expect(await store.get('filing:k')).toBe('first');
  });

  it('loses its arming marker together with its records, so a wiped store fails closed', async () => {
    const first = setup();
    const ledger = new UpstashUsageLedger({ client: first.client, keyPrefix: 'ri:deployed-preview:' });
    expect(await ledger.armedMarker()).toBeNull();
    await ledger.arm('synthetic-armed-2026-12');
    expect(await ledger.armedMarker()).toBe('synthetic-armed-2026-12');
    const markerSet = first.engine.requests.find((r) => r.command[0] === 'SET');
    expect(markerSet?.command).toEqual(['SET', 'ri:deployed-preview:model-usage:armed', 'synthetic-armed-2026-12']);
    // A restart without persistence is a fresh, empty server.
    const restarted = setup();
    const after = new UpstashUsageLedger({ client: restarted.client, keyPrefix: 'ri:deployed-preview:' });
    expect(await after.armedMarker()).toBeNull();
  });

  it('keeps usage records the spend guard can read back', async () => {
    const { client } = setup();
    const ledger = new UpstashUsageLedger({ client, keyPrefix: 'ri:deployed-preview:', now: () => NOW });
    await ledger.record({
      purpose: 'ask-rock.scope',
      model: 'model-a',
      environment: 'deployed-preview',
      providerKind: 'mock',
      outcome: 'completed',
      failure: null,
      inputTokens: 10,
      outputTokens: 5,
      cacheReadInputTokens: 0,
      cacheWriteInputTokens: 0,
      latencyMs: 100,
      stopReason: 'end',
      at: new Date(NOW - 1000).toISOString(),
    });
    const records = await ledger.recordsBetween(new Date(NOW - 60_000), new Date(NOW));
    expect(records).toHaveLength(1);
  });
});
