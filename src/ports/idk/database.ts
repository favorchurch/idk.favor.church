/**
 * The durable store (ADR 0019). Every unit of work is one transaction, run as one database role,
 * with the verified actor and the audiences they may read set locally, so the database's row
 * policies see the same principal the service decided for.
 */
import { CAMPUSES, TIERS, type KnowledgeAccess } from '../../domain/idk/access-v2.js';

export interface QueryResult<R> {
  readonly rows: R[];
  readonly rowCount: number;
}

export interface Queryable {
  query<R = Record<string, unknown>>(text: string, params?: readonly unknown[]): Promise<QueryResult<R>>;
}

/**
 * - `app`: the interactive runtime acting for one verified person.
 * - `worker`: Bananabot's control plane, acting as its verified service subject.
 * - `system`: scheduled maintenance (retention, outbox). Never reachable from a request body.
 */
export type DatabaseRole = 'app' | 'worker' | 'system';

export interface ActorScope {
  readonly role: DatabaseRole;
  /** Verified person id or worker subject. Null only for `system`. */
  readonly actorId: string | null;
  /** Tiers this actor may read right now. Empty means none. */
  readonly audiences: readonly ('signed-in' | 'leaders' | 'staff')[];
  /** Verified scope of this person; absent does not inherit from unscoped tiers. */
  readonly knowledge?: KnowledgeAccess;
}

export interface Database {
  /** Runs `work` in one transaction. Throws and rolls back if `work` throws. */
  transaction<T>(scope: ActorScope, work: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const AUDIENCES = new Set(['signed-in', 'leaders', 'staff']);

/** The three settings every transaction begins with. Shared by every binding. */
export async function applyScope(tx: Queryable, scope: ActorScope): Promise<void> {
  if (scope.role !== 'system' && (scope.actorId === null || scope.actorId === '')) {
    throw new Error('A person or worker transaction needs a verified actor.');
  }
  for (const audience of scope.audiences) {
    if (!AUDIENCES.has(audience)) throw new Error('Unknown audience.');
  }
  const knowledge = scope.knowledge;
  if (knowledge !== undefined && (scope.role !== 'app' || !Array.isArray(knowledge.pairs) || !Array.isArray(knowledge.editCampuses) ||
      typeof knowledge.signedInAll !== 'boolean' || typeof knowledge.bot !== 'boolean' ||
      knowledge.pairs.some((p) => !CAMPUSES.some((c) => TIERS.some((t) => p === `${c}:${t}`))) ||
      knowledge.editCampuses.some((c) => !CAMPUSES.includes(c)))) throw new Error('Invalid View scope.');
  await tx.query(
    `SELECT set_config('idk.actor_id', $1, true), set_config('idk.audiences', $2, true),
      set_config('idk.view_pairs', $3, true), set_config('idk.view_wide', $4, true),
      set_config('idk.knowledge_bot', $5, true), set_config('idk.edit_campuses', $6, true)`,
    [scope.actorId ?? '', scope.audiences.join(','), knowledge?.pairs.join(',') ?? '',
      knowledge?.signedInAll ? '1' : '0', knowledge?.bot ? '1' : '0', knowledge?.editCampuses.join(',') ?? ''],
  );
}
