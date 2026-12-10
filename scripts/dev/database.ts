// LOCAL DEVELOPMENT ONLY. PGlite is one connection, so PgliteDatabase queues transactions. Some
// service code opens a transaction while another is still open in the same request (the saved-answer
// gate, called while a conversation is being read). On Postgres with a pool that is a second
// connection; on PGlite it waits for itself forever. This wrapper runs such a nested transaction
// inside the open one, under its own role and scope, in a savepoint, and puts the outer role and
// scope back afterwards. Only the dev server uses it; tests and deployments do not.
import { AsyncLocalStorage } from 'node:async_hooks';
import { PgliteDatabase } from '../../src/adapters/postgres/pglite-database.js';
import { applyScope, type ActorScope, type Database, type Queryable } from '../../src/ports/idk/database.js';

const ROLE: Record<ActorScope['role'], string | null> = { app: 'idk_app', worker: 'idk_worker', system: null };

interface Open {
  readonly tx: Queryable;
  scope: ActorScope;
  depth: number;
}

export class DevDatabase implements Database {
  readonly #open = new AsyncLocalStorage<Open>();
  constructor(readonly inner: PgliteDatabase) {}

  static async create(): Promise<DevDatabase> {
    return new DevDatabase(await PgliteDatabase.create());
  }

  admin<R = Record<string, unknown>>(text: string, params: readonly unknown[] = []): Promise<R[]> {
    return this.inner.admin<R>(text, params);
  }

  async transaction<T>(scope: ActorScope, work: (tx: Queryable) => Promise<T>): Promise<T> {
    const open = this.#open.getStore();
    if (open === undefined) {
      return this.inner.transaction(scope, (tx) => this.#open.run({ tx, scope, depth: 0 }, () => work(tx)));
    }
    const outer = open.scope;
    const name = `dev_nested_${String(++open.depth)}`;
    const become = async (to: ActorScope) => {
      const role = ROLE[to.role];
      await open.tx.query(role === null ? 'RESET ROLE' : `SET LOCAL ROLE ${role}`);
      await applyScope(open.tx, to);
      open.scope = to;
    };
    await open.tx.query(`SAVEPOINT ${name}`);
    try {
      await open.tx.query('RESET ROLE');
      await become(scope);
      const result = await work(open.tx);
      await open.tx.query('RESET ROLE');
      await become(outer);
      await open.tx.query(`RELEASE SAVEPOINT ${name}`);
      return result;
    } catch (error) {
      await open.tx.query(`ROLLBACK TO SAVEPOINT ${name}`);
      open.scope = outer;
      throw error;
    } finally {
      open.depth -= 1;
    }
  }

  close(): Promise<void> {
    return this.inner.close();
  }
}
