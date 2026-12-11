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
 * the commands the adapters use the way Redis does: GET, SET (with `NX` and
 * `EX`, on an injected clock), DEL, and the sorted-set commands ZADD,
 * ZRANGEBYSCORE and ZREMRANGEBYSCORE (with `(` exclusive bounds and `-inf`). It rejects a token other than the one it was
 * given, as the real service does. No network is involved.
 */
export class FakeUpstashTransport {
  readonly requests: RecordedRequest[] = [];
  private readonly data = new Map<string, { value: string; expiresAt: number | null }>();
  private readonly sortedSets = new Map<string, Map<string, number>>();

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

  /**
   * Run one command directly, for the native-protocol fake. Counted in
   * `requests` like a REST call, so command budgets read the same either way.
   */
  execute(command: string[]): string | number | null | string[] {
    this.requests.push({ url: 'resp://fake', authorization: null, command });
    return this.run(command);
  }

  /**
   * The state store's only script, `CONDITIONAL_WRITE_SCRIPT` in the Upstash
   * adapter, emulated by its argument layout (a test keeps the two in step).
   * Real Redis runs the Lua; this runs the same rules in one synchronous step,
   * which is as atomic as a script is on the server.
   */
  private conditionalWrite(rest: string[]): number {
    const [numKeys = '0', ...tail] = rest;
    const keys = tail.slice(0, Number(numKeys));
    const argv = tail.slice(Number(numKeys));
    const ne = Number(argv[0]);
    const nw = Number(argv[1]);
    let i = 2;
    for (let k = 0; k < ne; k += 1) {
      const current = this.live(keys[k] ?? '');
      if (argv[i] === '0' ? current !== null : current !== argv[i + 1]) return 0;
      i += 2;
    }
    for (let k = 0; k < nw; k += 1) {
      const key = keys[ne + k] ?? '';
      if (argv[i] === 'D') this.data.delete(key);
      else {
        const ttl = Number(argv[i + 2]);
        this.data.set(key, { value: argv[i + 1] ?? '', expiresAt: ttl > 0 ? this.now() + ttl * 1000 : null });
      }
      i += 3;
    }
    return 1;
  }

  private run(command: string[]): string | number | null | string[] {
    const [name, key = '', value = '', ...flags] = command;
    switch (name) {
      case 'ZADD': {
        const set = this.sortedSets.get(key) ?? new Map<string, number>();
        this.sortedSets.set(key, set);
        const member = flags[0] ?? '';
        const existed = set.has(member);
        set.set(member, Number(value));
        return existed ? 0 : 1;
      }
      case 'ZRANGEBYSCORE': {
        const set = this.sortedSets.get(key) ?? new Map<string, number>();
        const inRange = bound(value, 'min');
        const below = bound(flags[0] ?? '+inf', 'max');
        return [...set.entries()]
          .filter(([, score]) => inRange(score) && below(score))
          .sort((a, b) => a[1] - b[1])
          .map(([member]) => member);
      }
      case 'ZREMRANGEBYSCORE': {
        const set = this.sortedSets.get(key) ?? new Map<string, number>();
        const inRange = bound(value, 'min');
        const below = bound(flags[0] ?? '+inf', 'max');
        let removed = 0;
        for (const [member, score] of set) {
          if (inRange(score) && below(score)) {
            set.delete(member);
            removed += 1;
          }
        }
        return removed;
      }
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
      case 'EVAL':
        return this.conditionalWrite(command.slice(2));
      default:
        throw new Error(`The fake does not implement ${String(name)}.`);
    }
  }
}

/** A Redis score bound: a number, `(number` for exclusive, or `-inf` / `+inf`. */
function bound(raw: string, side: 'min' | 'max'): (score: number) => boolean {
  if (raw === '-inf') return () => true;
  if (raw === '+inf') return () => true;
  const exclusive = raw.startsWith('(');
  const limit = Number(exclusive ? raw.slice(1) : raw);
  if (side === 'min') return exclusive ? (score) => score > limit : (score) => score >= limit;
  return exclusive ? (score) => score < limit : (score) => score <= limit;
}

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
