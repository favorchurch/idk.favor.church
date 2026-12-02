import { Duplex } from 'node:stream';
import type { FakeUpstashTransport } from './fake-upstash-transport.js';

/**
 * A Redis server in memory, speaking RESP, for `RedisProtocolClient` tests. It
 * shares the command engine of `FakeUpstashTransport`, so the REST and native
 * clients see the same Redis behaviour and the same command counts. Never
 * opens a socket.
 */
export class FakeRedisServer {
  /** How many connections were opened, and every AUTH that was tried. */
  connections = 0;
  readonly auths: string[][] = [];
  /** Make the next connection fail mid-command, to test reconnecting. */
  failNextConnection = false;
  /** Make the next connection swallow everything and never answer, to test timeouts. */
  hangNextConnection = false;

  constructor(
    private readonly engine: FakeUpstashTransport,
    private readonly password: string,
  ) {}

  /** Pass as the client's `connector`. Same shape as `RedisConnector`, declared here so tests stay off the adapter. */
  readonly connector = (): Duplex => {
    this.connections += 1;
    const fail = this.failNextConnection;
    this.failNextConnection = false;
    const hang = this.hangNextConnection;
    this.hangNextConnection = false;
    let authed = false;
    let pending = Buffer.alloc(0);
    const socket: Duplex = new Duplex({
      read() {},
      // Like a network socket, a destroyed connection reports "close" a little later.
      destroy(error, callback) {
        setTimeout(() => {
          callback(error);
        }, 5);
      },
      write: (chunk: Buffer, _encoding, callback) => {
        if (hang) {
          callback();
          return;
        }
        pending = Buffer.concat([pending, chunk]);
        const { commands, used } = readCommands(pending);
        pending = pending.subarray(used);
        for (const args of commands) {
          if (args[0] === 'AUTH') {
            this.auths.push(args.slice(1));
            authed = args[args.length - 1] === this.password;
            socket.push(authed ? '+OK\r\n' : '-WRONGPASS invalid username-password pair\r\n');
            continue;
          }
          if (fail) {
            socket.destroy(new Error('connection reset'));
            break;
          }
          if (!authed) {
            socket.push('-NOAUTH Authentication required.\r\n');
            continue;
          }
          socket.push(toResp(this.engine.execute(args)));
        }
        callback();
      },
    });
    return socket;
  };
}

function toResp(value: string | number | null | string[]): Buffer {
  if (value === null) return Buffer.from('$-1\r\n');
  if (typeof value === 'number') return Buffer.from(`:${String(value)}\r\n`);
  if (Array.isArray(value)) {
    return Buffer.from(`*${String(value.length)}\r\n` + value.map((v) => `$${String(Buffer.byteLength(v))}\r\n${v}\r\n`).join(''));
  }
  return Buffer.from(`$${String(Buffer.byteLength(value))}\r\n${value}\r\n`);
}

/**
 * The fake's own reader for client requests: arrays of bulk strings, which is
 * all a client sends. Written separately from the adapter's parser on purpose,
 * so each checks the other.
 */
function readCommands(buffer: Buffer): { commands: string[][]; used: number } {
  const commands: string[][] = [];
  let offset = 0;
  outer: while (offset < buffer.length) {
    let cursor = offset;
    const line = (): string | null => {
      const end = buffer.indexOf('\r\n', cursor);
      if (end === -1) return null;
      const text = buffer.toString('utf8', cursor, end);
      cursor = end + 2;
      return text;
    };
    const head = line();
    if (head === null || !head.startsWith('*')) break;
    const args: string[] = [];
    for (let i = 0; i < Number(head.slice(1)); i += 1) {
      const size = line();
      if (size === null) break outer;
      const length = Number(size.slice(1));
      if (buffer.length < cursor + length + 2) break outer;
      args.push(buffer.toString('utf8', cursor, cursor + length));
      cursor += length + 2;
    }
    commands.push(args);
    offset = cursor;
  }
  return { commands, used: offset };
}
