import { randomUUID } from 'node:crypto';
import type { ActorScope, Database } from '../../../ports/idk/database.js';
import type { SecretStore } from '../../../ports/idk/filing.js';
import type { FieldBinding } from '../../../ports/idk/encryption.js';
import { unlessWithheld, type Sealer } from '../sealing.js';

const scope = (actorId: string): ActorScope => ({ role: 'app', actorId, audiences: [] });
const binding = (ownerId: string, recordId: string): FieldBinding =>
  ({ table: 'delegated_secrets', column: 'value', ownerId, recordId });

/** Seals each delegated grant or verifier for one owner and one reference before storing it. */
export class EncryptedDelegatedSecrets implements SecretStore {
  constructor(private readonly db: Database, private readonly sealer: Sealer, private readonly now: () => number) {}

  async put(value: string, ownerId: string, expiresAt: number): Promise<string> {
    const id = randomUUID();
    const sealed = await this.sealer.text(value, binding(ownerId, id));
    await this.db.transaction(scope(ownerId), (tx) => tx.query(
      'INSERT INTO idk.delegated_secrets (id, owner_id, value_enc, expires_at) VALUES ($1,$2,$3,$4::timestamptz)',
      [id, ownerId, sealed, new Date(expiresAt).toISOString()]));
    return id;
  }

  async get(id: string, ownerId: string): Promise<string | null> {
    const found = await this.db.transaction(scope(ownerId), (tx) => tx.query<{ value_enc: Uint8Array }>(
      'SELECT value_enc FROM idk.delegated_secrets WHERE id::text = $1 AND owner_id = $2 AND expires_at > $3::timestamptz',
      [id, ownerId, new Date(this.now()).toISOString()]));
    const row = found.rows[0];
    return row === undefined ? null : unlessWithheld(() => this.sealer.openText(row.value_enc, binding(ownerId, id)));
  }

  async remove(id: string, ownerId: string): Promise<void> {
    await this.db.transaction(scope(ownerId), (tx) => tx.query(
      'DELETE FROM idk.delegated_secrets WHERE id::text = $1 AND owner_id = $2', [id, ownerId]));
  }
}

export async function purgeDelegatedSecrets(db: Database): Promise<{ purged: number }> {
  return db.transaction({ role: 'system', actorId: 'system:retention', audiences: [] }, async (tx) => {
    const gone = await tx.query('DELETE FROM idk.delegated_secrets WHERE expires_at <= now()');
    await tx.query('DELETE FROM idk.delegated_grant_starts WHERE expires_at <= now()');
    return { purged: gone.rowCount };
  });
}
