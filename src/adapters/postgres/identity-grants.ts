import type { Database } from '../../ports/idk/database.js';
import type { IdentityReader } from '../../ports/idk/identity.js';

/** Reads kill switches as the requesting actor; capability grants no longer come from Postgres. */
export class PostgresCapabilityGrants {
  constructor(private readonly db: Database) {}

  async killSwitchEngaged(name: string, reader: IdentityReader): Promise<boolean> {
    const result = await this.db.transaction({ role: reader.role, actorId: reader.id, audiences: [] }, (tx) =>
      tx.query<{ engaged: boolean }>('SELECT engaged FROM idk.kill_switches WHERE name = $1', [name]));
    const row = result.rows[0];
    return row === undefined ? false : row.engaged !== false;
  }
}
