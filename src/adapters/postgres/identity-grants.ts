import { isGrantableCapability } from '../../domain/idk/authorization.js';
import type { Database } from '../../ports/idk/database.js';
import type { CapabilityGrant, CapabilityGrants, IdentityReader } from '../../ports/idk/identity.js';

/**
 * Reads `idk.capability_grants` and `idk.kill_switches` (migrations 0004 and 0005) as the actor
 * the decision is for: `idk_app` for a person, `idk_worker` for Bananabot. Both roles may only
 * SELECT these tables. A row this code does not recognise is an error, not a skipped row, so a
 * grant table that has drifted from the code denies instead of half-granting. A row for a policy
 * capability (`read-signed-in`, `ask`, `request`; 0011 forbids them) is such drift.
 */
export class PostgresCapabilityGrants implements CapabilityGrants {
  constructor(private readonly db: Database) {}

  async forEnvironment(environment: 'preview' | 'production', reader: IdentityReader): Promise<readonly CapabilityGrant[]> {
    const result = await this.db.transaction({ role: reader.role, actorId: reader.id, audiences: [] }, (tx) =>
      tx.query<{ capability: string; rock_group_id: number }>(
        'SELECT capability, rock_group_id FROM idk.capability_grants WHERE environment = $1 ORDER BY capability, rock_group_id',
        [environment],
      ));
    return result.rows.map((row) => {
      if (!isGrantableCapability(row.capability) || !Number.isSafeInteger(row.rock_group_id) || row.rock_group_id <= 0) {
        throw new Error('idk.capability_grants holds a row this service does not recognise.');
      }
      return { capability: row.capability, rockGroupId: row.rock_group_id };
    });
  }

  async killSwitchEngaged(name: string, reader: IdentityReader): Promise<boolean> {
    const result = await this.db.transaction({ role: reader.role, actorId: reader.id, audiences: [] }, (tx) =>
      tx.query<{ engaged: boolean }>('SELECT engaged FROM idk.kill_switches WHERE name = $1', [name]));
    const row = result.rows[0];
    return row === undefined ? false : row.engaged !== false;
  }
}
