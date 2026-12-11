export const attachmentLifetimeMs = 30 * 24 * 60 * 60 * 1000;
// Proposed preview limit, not a UI decision. Do not accept SVG, archives, or office macros by default.
export const uploadLimitBytes = 10 * 1024 * 1024;
export const supportedUploadTypes: ReadonlySet<string> = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain',
]);

export interface Attachment {
  readonly id: string;
  readonly ownerId: string;
  readonly conversationId: string;
  readonly objectKey: string;
  readonly size: number;
  readonly mediaType: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly status: 'pending' | 'quarantined' | 'ready' | 'rejected' | 'purged';
}

export function validUpload(size: number, mediaType: string): boolean {
  return Number.isSafeInteger(size) && size > 0 && size <= uploadLimitBytes && supportedUploadTypes.has(mediaType);
}

export function attachmentLive(attachment: Attachment, now: number): boolean {
  return Number.isFinite(now) && attachment.createdAt <= now &&
    attachment.expiresAt === attachment.createdAt + attachmentLifetimeMs && now < attachment.expiresAt;
}
