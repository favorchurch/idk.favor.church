import type { Duplex } from 'node:stream';
import { connect as tlsConnect } from 'node:tls';
import type { RedisCommandClient } from '../upstash/rest-client.js';
import { StateStoreUnavailableError } from '../../ports/state-store.js';

/**
 * Redis's own protocol (RESP2) over TLS, for a Redis that is not Upstash and
 * has no REST interface, such as Favor's self-hosted `rediss://` instance. It
 * implements the same `RedisCommandClient` as the Upstash REST client, so the
 * state store and the usage ledger run on it unchanged.
 *
 * One connection, opened on first use and reused while the runtime stays
 * warm. Commands are sent one at a time and answered in order. Any failure
 * drops the connection; the next command opens a fresh one. No dependency:
 * the protocol is small, and this keeps the password inside this file.
 */

/** Carries what failed, never the password or the URL. */
export class RedisError extends StateStoreUnavailableError {
  override readonly name = 'RedisError';
}

export type RedisConnector = (target: { host: string; port: number }) => Duplex;

export interface RedisProtocolOptions {
  /** `REDIS_URL`. Must be `rediss://`: the password travels on this connection. */
  readonly url: string;
  /** Tests pass an in-memory stream. Defaults to a verified TLS connection. */
  readonly connector?: RedisConnector;
  /** Give up on a command after this long. Defaults to 5 seconds. */
  readonly timeoutMs?: number;
  /**
   * A connection unused for this long is closed and a new one opened before the next command.
   * A serverless instance that slept, or a network that drops idle connections, leaves a socket
   * that only fails once a command is sent; opening afresh first means no command is ever sent
   * twice. Defaults to 30 seconds.
   */
  readonly idleMs?: number;
  /** Tests pass a clock. */
  readonly now?: () => number;
}

type Reply = string | number | null | Reply[] | RedisError;

/** Parses as many complete replies as `buffer` holds. Returns them and the bytes used. */
export function parseReplies(buffer: Buffer): { replies: Reply[]; used: number } {
  const replies: Reply[] = [];
  let offset = 0;
  for (;;) {
    const parsed = parseOne(buffer, offset);
    if (parsed === null) break;
    replies.push(parsed.reply);
    offset = parsed.next;
  }
  return { replies, used: offset };
}

function parseOne(buffer: Buffer, offset: number): { reply: Reply; next: number } | null {
  const end = buffer.indexOf('\r\n', offset);
  if (end === -1) return null;
  const type = String.fromCharCode(buffer[offset] ?? 0);
  const line = buffer.toString('utf8', offset + 1, end);
  const next = end + 2;
  switch (type) {
    case '+':
      return { reply: line, next };
    case '-':
      // Only Redis's error code (NOPERM, WRONGPASS, OOM...): the rest is the server's own words,
      // which a server or a proxy could fill with anything, a credential included.
      return { reply: new RedisError(`Redis refused the command: ${/^[A-Z]{2,20}\b/.exec(line)?.[0] ?? 'error'}.`), next };
    case ':':
      return { reply: Number(line), next };
    case '$': {
      const length = Number(line);
      if (length < 0) return { reply: null, next };
      if (buffer.length < next + length + 2) return null;
      return { reply: buffer.toString('utf8', next, next + length), next: next + length + 2 };
    }
    case '*': {
      const count = Number(line);
      if (count < 0) return { reply: null, next };
      const items: Reply[] = [];
      let cursor = next;
      for (let i = 0; i < count; i += 1) {
        const item = parseOne(buffer, cursor);
        if (item === null) return null;
        items.push(item.reply);
        cursor = item.next;
      }
      return { reply: items, next: cursor };
    }
    default:
      throw new RedisError('Redis sent something that is not RESP.');
  }
}

export function encodeCommand(args: readonly string[]): Buffer {
  const parts = [`*${String(args.length)}\r\n`];
  for (const arg of args) parts.push(`$${String(Buffer.byteLength(arg))}\r\n${arg}\r\n`);
  return Buffer.from(parts.join(''), 'utf8');
}

interface Pending {
  resolve: (reply: Reply) => void;
  reject: (error: RedisError) => void;
}

function parseRedisUrl(raw: string): { host: string; port: number; username: string | null; password: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new RedisError('REDIS_URL is not a valid URL.');
  }
  if (url.protocol !== 'rediss:') throw new RedisError('REDIS_URL must use rediss://, because the password travels on it.');
  let password: string;
  let username: string | null;
  try {
    password = decodeURIComponent(url.password);
    username = url.username === '' ? null : decodeURIComponent(url.username);
  } catch {
    throw new RedisError('REDIS_URL has a user name or password that is not valid percent-encoding.');
  }
  if (password === '') throw new RedisError('REDIS_URL has no password.');
  return { host: url.hostname, port: url.port === '' ? 6379 : Number(url.port), username, password };
}

export class RedisProtocolClient implements RedisCommandClient {
  private readonly target: ReturnType<typeof parseRedisUrl>;
  private readonly connector: RedisConnector;
  private readonly timeoutMs: number;
  private socket: Duplex | null = null;
  private ready: Promise<void> | null = null;
  private buffer = Buffer.alloc(0);
  private readonly pending: Pending[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private readonly idleMs: number;
  private readonly now: () => number;
  private lastUsed = 0;

  constructor(options: RedisProtocolOptions) {
    this.target = parseRedisUrl(options.url);
    this.connector =
      options.connector ??
      (({ host, port }) => tlsConnect({ host, port, servername: host, rejectUnauthorized: true }));
    this.timeoutMs = options.timeoutMs ?? 5_000;
    this.idleMs = options.idleMs ?? 30_000;
    this.now = options.now ?? Date.now;
  }

  /** Runs one command. Commands from concurrent callers are sent one after another. */
  command(args: readonly string[]): Promise<unknown> {
    const run = this.queue.then(() => this.send(args));
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Closes the connection. A later command opens a new one. */
  close(): void {
    this.drop(new RedisError('The Redis connection was closed.'));
  }

  private async send(args: readonly string[]): Promise<unknown> {
    const name = args[0] ?? 'command';
    // Commands run one at a time, so nothing is in flight here when an idle connection is closed.
    if (this.ready !== null && this.now() - this.lastUsed > this.idleMs) {
      this.drop(new RedisError('The Redis connection was idle, so a new one is opened.'));
    }
    await this.open();
    const reply = await this.roundTrip(encodeCommand(args), name);
    this.lastUsed = this.now();
    if (reply instanceof RedisError) throw reply;
    return reply;
  }

  private open(): Promise<void> {
    if (this.ready !== null) return this.ready;
    this.ready = (async () => {
      let socket: Duplex;
      try {
        socket = this.connector({ host: this.target.host, port: this.target.port });
      } catch {
        // The connector's own error is dropped on purpose: it may quote the address or more.
        throw new RedisError('Redis could not open a connection.');
      }
      this.socket = socket;
      this.buffer = Buffer.alloc(0);
      // Each handler acts only while its socket is the current one: a late
      // event from a connection already replaced must not drop the new one.
      socket.on('data', (chunk: Buffer) => {
        if (this.socket === socket) this.receive(chunk);
      });
      socket.on('error', () => {
        if (this.socket === socket) this.drop(new RedisError('The Redis connection failed.'));
      });
      socket.on('close', () => {
        if (this.socket === socket) this.drop(new RedisError('The Redis connection closed.'));
      });
      const auth = this.target.username === null
        ? ['AUTH', this.target.password]
        : ['AUTH', this.target.username, this.target.password];
      const reply = await this.roundTrip(encodeCommand(auth), 'AUTH');
      if (reply !== 'OK') {
        this.drop(new RedisError('Redis did not accept the credentials.'));
        throw new RedisError('Redis did not accept the credentials.');
      }
    })();
    this.ready.catch(() => {
      this.ready = null;
    });
    return this.ready;
  }

  private roundTrip(payload: Buffer, name: string): Promise<Reply> {
    const socket = this.socket;
    if (socket === null) return Promise.reject(new RedisError(`Redis ${name} had no connection.`));
    return new Promise<Reply>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.drop(new RedisError(`Redis ${name} timed out.`));
      }, this.timeoutMs);
      this.pending.push({
        resolve: (reply) => {
          clearTimeout(timer);
          resolve(reply);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      socket.write(payload);
    });
  }

  private receive(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    let parsed: ReturnType<typeof parseReplies>;
    try {
      parsed = parseReplies(this.buffer);
    } catch {
      this.drop(new RedisError('Redis sent something unreadable.'));
      return;
    }
    this.buffer = this.buffer.subarray(parsed.used);
    for (const reply of parsed.replies) this.pending.shift()?.resolve(reply);
  }

  /** Fails everything in flight and forgets the connection. Never quotes the password. */
  private drop(error: RedisError): void {
    const socket = this.socket;
    this.socket = null;
    this.ready = null;
    this.buffer = Buffer.alloc(0);
    for (const waiting of this.pending.splice(0)) waiting.reject(error);
    socket?.destroy();
  }
}

/**
 * Build the client from `REDIS_URL`, or nothing when it is not set. The
 * Upstash REST variables take precedence elsewhere; setting both is refused
 * there, so a deployment never silently picks one.
 */
export function createRedisProtocolClientFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  options: Omit<RedisProtocolOptions, 'url'> = {},
): RedisProtocolClient | undefined {
  const url = env['REDIS_URL']?.trim() ?? '';
  if (url === '') return undefined;
  return new RedisProtocolClient({ ...options, url });
}

/**
 * Which Redis this deployment uses: Upstash over REST
 * (`UPSTASH_KV_REST_API_URL` and `_TOKEN`) or a Redis over its own protocol
 * (`REDIS_URL`). Setting both is refused, so a deployment never quietly picks
 * one. Neither: `undefined`, and the shell serves its health path only.
 */
export function chooseRedisBackend(
  env: Readonly<Record<string, string | undefined>>,
): 'upstash-rest' | 'redis-protocol' | undefined {
  const rest = (env['UPSTASH_KV_REST_API_URL']?.trim() ?? '') !== '' || (env['UPSTASH_KV_REST_API_TOKEN']?.trim() ?? '') !== '';
  const native = (env['REDIS_URL']?.trim() ?? '') !== '';
  if (rest && native) {
    throw new RedisError('Both UPSTASH_KV_REST_API_* and REDIS_URL are set. Set one, so the state store is not chosen by accident.');
  }
  if (rest) return 'upstash-rest';
  if (native) return 'redis-protocol';
  return undefined;
}
