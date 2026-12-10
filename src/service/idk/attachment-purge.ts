import type { AttachmentsStore, PrivateObjects } from '../../ports/idk/attachments.js';

/** Scheduled server-only operation. The store has already frozen new writes for claimed manifests. */
export async function purgeExpired(store: AttachmentsStore, objects: PrivateObjects, now: number) {
  let verified = 0;
  let retry = 0;
  for (const row of await store.dueForPurge(now, 50)) {
    if (row.expiresAt > now || row.status === 'purged') continue;
    try {
      const keys = new Set([row.objectKey, ...await store.processingManifest(row.id)]);
      let absent = true;
      for (const key of keys) {
        await objects.removeAllVersions(key);
        if (!await objects.absenceVerified(key)) absent = false;
      }
      if (!absent) {
        retry++;
        continue;
      }
      await store.markPurged(row.id, now);
      verified++;
    } catch {
      retry++;
    }
  }
  return { verified, retry };
}
