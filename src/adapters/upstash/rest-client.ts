import { z } from 'zod';
import { StateStoreUnavailableError } from '../../ports/state-store.js';

/**
 * How requests leave this adapter. The global `fetch` fits. Tests pass a fake,
 * so no test ever reaches a network.
 */
export type UpstashTransport = (url: string, init: RequestInit) => Promise<Response>;

export interface UpstashConnectionOptions {
  /** The database's REST URL. Must be https, or http on a loopback host for a local emulator. */
  readonly url: string;
  /** The REST token. Held privately. It is never logged and never put in an error. */
  readonly token: string;
  readonly transport: UpstashTransport;
  /** Abort a request after this long. Defaults to 5 seconds. */
  readonly timeoutMs?: number;
}

/**
 * One Redis command in, its reply out. The Upstash REST client implements it,
 * and so does the native-protocol client in `src/adapters/redis/`, so the
 * state store and the usage ledger run unchanged on either.
 */
export interface RedisCommandClient {
  command(args: readonly string[]): Promise<unknown>;
}

/** Either REST settings, or a client already built for another transport. */
export type RedisConnection = UpstashConnectionOptions | { readonly client: RedisCommandClient };

export function connect(options: RedisConnection): RedisCommandClient {
  return 'client' in options ? options.client : new UpstashRestClient(options);
}

/**
 * Carries what failed and never a credential. Also a `StateStoreUnavailableError`, so an
 * unexpected reply is answered as storage being down, never as a crash.
 */
export class UpstashError extends StateStoreUnavailableError {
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
  if (parsed.username !== '' || parsed.password !== '') {
    // The token is the only credential, and it travels in a header; a URL carrying one could leak it.
    throw new UpstashError('The Upstash REST URL must not carry a user name or password.');
  }
  return parsed.toString();
}

/**
 * One Redis command over Upstash's REST interface, sent as a JSON array in a
 * POST body. Shared by the state store and the usage ledger so both handle the
 * token, timeouts and errors the same way.
 */
export class UpstashRestClient implements RedisCommandClient {
  private readonly url: string;
  private readonly token: string;
  private readonly transport: UpstashTransport;
  private readonly timeoutMs: number;

  constructor(options: UpstashConnectionOptions) {
    if (options.token.trim() === '') {
      throw new UpstashError('The Upstash REST token is empty.');
    }
    this.url = parseRestUrl(options.url);
    this.token = options.token;
    this.transport = options.transport;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  private redact(text: string): string {
    return text.split(this.token).join('[redacted]');
  }

  async command(args: readonly string[]): Promise<unknown> {
    const name = args[0] ?? 'command';
    let response: Response;
    try {
      response = await this.transport(this.url, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(args),
        // A redirect would send the command, with the values it carries, on to another address.
        redirect: 'error',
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
