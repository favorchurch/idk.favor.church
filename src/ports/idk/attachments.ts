import type { Attachment } from '../../domain/idk/attachments.js';

export interface AttachmentsStore {
  /** Transaction checks the owner/conversation pair; globally unique object key, no overwrite. */
  reserve(attachment: Attachment): Promise<void>;
  get(ownerId: string, id: string): Promise<Attachment | null>;
  /** Lease limited batches and freeze all derivative and original writes before returning a row.
   * A failed purge retries using the same keys. No payloads in the manifest. */
  dueForPurge(now: number, limit: number): Promise<readonly Attachment[]>;
  processingManifest(attachmentId: string): Promise<readonly string[]>;
  markPurged(attachmentId: string, verifiedAt: number): Promise<void>;
}

export interface PrivateObjects {
  /** Read only the scanned immutable object. Never return public URLs or unscanned originals. */
  readReady(objectKey: string): Promise<Uint8Array | null>;
  /** Idempotent; include object versions, unfinished multipart uploads and derivatives. */
  removeAllVersions(objectKey: string): Promise<void>;
  /** False on inconclusive checks or unavailable inventory; never infer absence from a timeout. */
  absenceVerified(objectKey: string): Promise<boolean>;
}

export interface UploadProcessing {
  /** No trust in filename/MIME; verify bytes, process in an isolated scanner with bounded resources,
   * and atomically bind the clean verdict to the exact object version before ready. */
  quarantineAndScan(intent: Attachment, bytes: AsyncIterable<Uint8Array>): Promise<'ready' | 'rejected'>;
}
