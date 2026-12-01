import { z } from 'zod';
import { assertValidTtlSeconds, type StateStore, type StateStoreWriteOptions } from '../../ports/state-store.js';

/**
 * How requests leave this adapter. The global `fetch` fits. Tests pass a fake,
 * so no test ever reaches a network.
 */
export type UpstashTransport = (url: string, init: RequestInit) => Promise<Response>;

export interface UpstashStateStoreOptions {
  /** The database's REST URL. Must be https, or http on a loopback host for a local emulator. */
  readonly url: string;
  /** The REST token. Held privately. It is never logged and never put in an error. */
  readonly token: string;
  readonly transport: UpstashTransport;
  /** Prepended to every key, so environments that share a database cannot read each other's keys. */
  readonly keyPrefix?: string;
  /** Abort a request after this long. Defaults to 5 seconds. */
  readonly timeoutMs?: number;
}

/** Carries what failed and never a credential. */
export class UpstashError extends Error {
  override readonly name = 'UpstashError';
}

const DEFAULT_TIMEOUT_MS = 5_000;
const MAX_DETAIL_LENGTH = 200;

const ResponseBody = z.object({ result: z.unknown().optional(), error: z.string().optional() });

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function parseRestUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new UpstashError('The Upstash REST URL is not a valid URL.');
  }
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname))) {
    throw new UpstashError('The Upstash REST URL must use https, because the token travels with every request.');
  }
  return parsed.toString();
}

/**
 * A `StateStore` over Upstash Redis's REST interface. Each operation is one
 * Redis command, sent as a JSON array in a POST body:
 *
 * | Port call             | Command                                     |
 * |-----------------------|---------------------------------------------|
 * | `get`                 | `GET key`                                   |
 * | `set`                 | `SET key value [EX seconds]`                |
 * | `setIfAbsent`         | `SET key value NX [EX seconds]`             |
 * | `delete`              | `DEL key`                                   |
 *
 * `setIfAbsent` is a single `SET ... NX`, so it is atomic on the server: of
 * any number of concurrent callers, one gets `OK`.
 */
export class UpstashStateStore implements StateStore {
  private readonly url: string;
  private readonly token: string;
  private readonly transport: UpstashTransport;
  private readonly keyPrefix: string;
  private readonly timeoutMs: number;

  constructor(options: UpstashStateStoreOptions) {
    if (options.token.trim() === '') {
      throw new UpstashError('The Upstash REST token is empty.');
    }
    this.url = parseRestUrl(options.url);
    this.token = options.token;
    this.transport = options.transport;
    this.keyPrefix = options.keyPrefix ?? '';
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async get(key: string): Promise<string | null> {
    const result = await this.command(['GET', this.key(key)]);
    if (result === null || typeof result === 'string') {
      return result;
    }
    throw new UpstashError('Upstash answered GET with something other than a string or null.');
  }

  async set(key: string, value: string, options?: StateStoreWriteOptions): Promise<void> {
    const result = await this.command(['SET', this.key(key), value, ...expiry(options)]);
    if (result !== 'OK') {
      throw new UpstashError('Upstash did not confirm SET.');
    }
  }

  async setIfAbsent(key: string, value: string, options?: StateStoreWriteOptions): Promise<boolean> {
    const result = await this.command(['SET', this.key(key), value, 'NX', ...expiry(options)]);
    if (result === 'OK') {
      return true;
    }
    if (result === null) {
      return false;
    }
    throw new UpstashError('Upstash answered SET NX with something other than OK or null.');
  }

  async delete(key: string): Promise<void> {
    await this.command(['DEL', this.key(key)]);
  }

  private key(key: string): string {
    return `${this.keyPrefix}${key}`;
  }

  private redact(text: string): string {
    return text.split(this.token).join('[redacted]');
  }

  private async command(args: readonly string[]): Promise<unknown> {
    const name = args[0] ?? 'command';
    let response: Response;
    try {
      response = await this.transport(this.url, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      // The transport's own error is dropped on purpose: it may quote the request.
      throw new UpstashError(`Upstash ${name} could not reach the server.`);
    }

    let parsed: z.infer<typeof ResponseBody>;
    try {
      parsed = ResponseBody.parse(await response.json());
    } catch {
      throw new UpstashError(`Upstash ${name} returned an unreadable response (HTTP ${response.status}).`);
    }
    if (parsed.error !== undefined || !response.ok) {
      const detail = this.redact(parsed.error ?? '').slice(0, MAX_DETAIL_LENGTH);
      throw new UpstashError(
        `Upstash ${name} failed (HTTP ${response.status})${detail === '' ? '' : `: ${detail}`}`,
      );
    }
    return parsed.result ?? null;
  }
}

function expiry(options: StateStoreWriteOptions | undefined): string[] {
  const ttlSeconds = options?.ttlSeconds;
  assertValidTtlSeconds(ttlSeconds);
  return ttlSeconds === undefined ? [] : ['EX', String(ttlSeconds)];
}
