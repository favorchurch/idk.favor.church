import { EventEmitter } from 'node:events';
import pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { PgDatabase } from '../src/adapters/postgres/pg-database.js';

// The pool and its connections are stand-ins: nothing here opens a socket.
class FakeClient extends EventEmitter {
  released: unknown[] = [];
  failRollback = false;
  failBegin = 0;
  sent: string[] = [];
  query(input: string | { text: string }): Promise<{ rows: unknown[]; rowCount: number }> {
    const text = typeof input === 'string' ? input : input.text;
    this.sent.push(text);
    if (text === 'BEGIN' && this.failBegin > 0) {
      this.failBegin -= 1;
      return Promise.reject(new Error('Connection terminated'));
    }
    if (text === 'ROLLBACK' && this.failRollback) return Promise.reject(new Error('Connection terminated'));
    return Promise.resolve({ rows: [], rowCount: 0 });
  }
  release(error?: unknown) {
    this.released.push(error);
  }
}

const pools: FakePool[] = [];
class FakePool extends EventEmitter {
  readonly client = new FakeClient();
  constructor() {
    super();
    pools.push(this);
  }
  connect() {
    return Promise.resolve(this.client);
  }
  end() {
    return Promise.resolve();
  }
}

const real = pg.Pool;
afterEach(() => {
  pg.Pool = real;
  pools.length = 0;
});

function database(told: string[]) {
  pg.Pool = FakePool as unknown as typeof pg.Pool;
  return new PgDatabase({ urls: { app: 'postgres://synthetic@db.example.test/idk' }, onConnectionLost: (m) => told.push(m) });
}
const scope = { role: 'app' as const, actorId: 'person:synthetic', audiences: [] };

describe('the Postgres binding when a connection drops', () => {
  it('hears an idle connection closing instead of ending the process, and says so without detail', () => {
    const told: string[] = [];
    database(told);
    const pool = pools[0];
    expect(pool).toBeDefined();
    expect(() => pool?.emit('error', new Error('Connection terminated unexpectedly at a synthetic address'))).not.toThrow();
    expect(told).toEqual(['A database connection closed unexpectedly.']);
  });

  it('hears a connection in use closing, and stops listening once it is given back', async () => {
    const told: string[] = [];
    const db = database(told);
    const client = pools[0]?.client;
    await db.transaction(scope, async () => {
      expect(() => client?.emit('error', new Error('synthetic'))).not.toThrow();
    });
    expect(told).toHaveLength(1);
    expect(client?.listenerCount('error')).toBe(0);
    expect(client?.released).toEqual([undefined]);
  });

  it('does not give a connection that could not roll back to the next transaction', async () => {
    const db = database([]);
    const client = pools[0]?.client;
    if (client === undefined) throw new Error('No pool was made.');
    client.failRollback = true;
    await expect(db.transaction(scope, () => Promise.reject(new Error('synthetic work failed')))).rejects.toThrow('synthetic work failed');
    expect(client.released).toHaveLength(1);
    expect(client.released[0]).toBeInstanceOf(Error);
  });
});

describe('a pooled connection that died while the instance slept', () => {
  it('tries once more on a fresh connection when BEGIN fails, and gives the dead one up', async () => {
    const db = database([]);
    const client = pools[0]?.client;
    if (client === undefined) throw new Error('No pool was made.');
    client.failBegin = 1;
    let ran = 0;
    await expect(db.transaction(scope, () => Promise.resolve((ran += 1)))).resolves.toBe(1);
    expect(ran).toBe(1);
    expect(client.released[0]).toBeInstanceOf(Error);
    expect(client.released[1]).toBeUndefined();
    expect(client.sent.filter((t) => t === 'BEGIN')).toHaveLength(2);
  });

  it('tries only once more, and never runs the work when BEGIN keeps failing', async () => {
    const db = database([]);
    const client = pools[0]?.client;
    if (client === undefined) throw new Error('No pool was made.');
    client.failBegin = 2;
    let ran = 0;
    await expect(db.transaction(scope, () => Promise.resolve((ran += 1)))).rejects.toThrow('Connection terminated');
    expect(ran).toBe(0);
    expect(client.sent.filter((t) => t === 'BEGIN')).toHaveLength(2);
  });
});
