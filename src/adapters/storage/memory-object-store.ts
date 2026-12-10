import type { ObjectStore } from '../../ports/idk/object-store.js';

/**
 * An object store in this process's memory. For tests and local runs only: ADR 0019 keeps
 * attachments on it until a private store is provisioned and read back. `failRemovals` makes
 * removal fail, so a test can see a purge retried rather than recorded as done.
 */
export class MemoryObjectStore implements ObjectStore {
  readonly objects = new Map<string, { bytes: Uint8Array; mediaType: string }>();
  failRemovals = false;

  put(key: string, bytes: Uint8Array, mediaType: string): Promise<void> {
    if (this.objects.has(key)) return Promise.reject(new Error('An object key is written once.'));
    this.objects.set(key, { bytes: new Uint8Array(bytes), mediaType });
    return Promise.resolve();
  }

  get(key: string): Promise<Uint8Array | null> {
    const held = this.objects.get(key);
    return Promise.resolve(held === undefined ? null : new Uint8Array(held.bytes));
  }

  remove(key: string): Promise<void> {
    if (this.failRemovals) return Promise.reject(new Error('synthetic storage outage'));
    this.objects.delete(key);
    return Promise.resolve();
  }

  absenceVerified(key: string): Promise<boolean> {
    return Promise.resolve(!this.failRemovals && !this.objects.has(key));
  }
}
