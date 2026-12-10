import type { Database } from '../../../ports/idk/database.js';

/**
 * `sessions.purge`: removes expired person sessions and pending sign-ins (migration 0017). Run as
 * `system` from the internal cron route. Expired rows are already refused on read; this only keeps
 * the table small. It reads nothing back.
 */
export const SESSIONS_PURGE = 'sessions.purge';

export async function purgeExpiredSessions(db: Database, now: number, limit = 5000): Promise<{ removed: number }> {
  return db.transaction({ role: 'system', actorId: null, audiences: [] }, async (tx) => {
    const result = await tx.query<{ removed: number }>('SELECT idk.session_purge($1::timestamptz, $2) AS removed',
      [new Date(now).toISOString(), limit]);
    return { removed: Number(result.rows[0]?.removed ?? 0) };
  });
}
