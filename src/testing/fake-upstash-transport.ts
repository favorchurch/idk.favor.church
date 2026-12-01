// Typed structurally, so test doubles do not import an adapter. It matches `UpstashTransport`.
type Transport = (url: string, init: RequestInit) => Promise<Response>;

export interface RecordedRequest {
  readonly url: string;
  readonly authorization: string | null;
  /** The Redis command, as the JSON array that was sent. */
  readonly command: readonly string[];
}

/**
 * A stand-in for Upstash's REST endpoint. It records every request and answers
 * the four commands the adapter uses the way Redis does, including `NX` and
 * `EX`, with an injected clock. It rejects a token other than the one it was
 * given, as the real service does. No network is involved.
 */
export class FakeUpstashTransport {
  readonly requests: RecordedRequest[] = [];
  private readonly data = new Map<string, { value: string; expiresAt: number | null }>();

  constructor(
    private readonly options: { readonly token: string; readonly now?: () => number },
  ) {}

  /** Pass this as the adapter's `transport`. */
  readonly transport: Transport = (url, init) => {
    const headers = new Headers(init.headers);
    const command = JSON.parse(String(init.body)) as string[];
    this.requests.push({ url, authorization: headers.get('authorization'), command });

    if (headers.get('authorization') !== `Bearer ${this.options.token}`) {
      return Promise.resolve(reply(401, { error: 'Unauthorized' }));
    }
    return Promise.resolve(reply(200, { result: this.run(command) }));
  };

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private live(key: string): string | null {
    const entry = this.data.get(key);
    if (entry === undefined) {
      return null;
    }
    if (entry.expiresAt !== null && this.now() >= entry.expiresAt) {
      this.data.delete(key);
      return null;
    }
    return entry.value;
  }

  private run(command: string[]): string | number | null {
    const [name, key = '', value = '', ...flags] = command;
    switch (name) {
      case 'GET':
        return this.live(key);
      case 'DEL': {
        const existed = this.live(key) !== null;
        this.data.delete(key);
        return existed ? 1 : 0;
      }
      case 'SET': {
        const nx = flags.includes('NX');
        const exIndex = flags.indexOf('EX');
        const seconds = exIndex === -1 ? null : Number(flags[exIndex + 1]);
        if (nx && this.live(key) !== null) {
          return null;
        }
        this.data.set(key, { value, expiresAt: seconds === null ? null : this.now() + seconds * 1000 });
        return 'OK';
      }
      default:
        throw new Error(`The fake does not implement ${String(name)}.`);
    }
  }
}

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
