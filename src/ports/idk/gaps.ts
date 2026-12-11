export interface GapSelection {
  readonly kind: 'summary' | 'messages';
  readonly conversationId: string;
  /** Summary authored by the person; selection currently supports person-authored message IDs only. */
  readonly summary?: string;
  readonly messageIds?: readonly string[];
}

export interface ReviewedGap {
  readonly id: string;
  readonly ownerId: string;
  readonly text: string;
  readonly digest: string;
  readonly expiresAt: number;
}

export interface GapReceipt { readonly id: string; readonly submittedAt: number }

export interface GapStore {
  savePreview(preview: ReviewedGap): Promise<void>;
  readPreview(ownerId: string, previewId: string): Promise<Omit<ReviewedGap, 'text'> | null>;
  /** Atomically recheck owner, expiry and digest, consume preview and store only its reviewed text.
   * Remove text from the preview on consumption. Repeat confirmation before expiry and
   * a fresh preview with the same owner+digest return the original receipt. */
  confirm(ownerId: string, previewId: string, digest: string, at: number): Promise<GapReceipt | null>;
}

export interface SensitiveTextFilter {
  /** Trusted server policy. Return null for blocked or uncertain; redaction must precede review. */
  screen(text: string): Promise<string | null>;
}

export type GapClassification = 'not-knowledge' | 'informational' | 'actionable';
export type ResearchStatus = 'queued' | 'researching' | 'resolved' | 'no-answer' | 'escalated';
export interface GapOutcome {
  readonly classification: GapClassification;
  readonly status: ResearchStatus;
  readonly articleId?: string;
  readonly workItemRef?: string;
}

/** Notification + steward-owned task are separate operations with stable idempotency keys.
 * Enforce explicit service grants and allowlisted destination; deliver IDs only by default. */
export interface StewardEscalationNotice {
  send(gapId: string, idempotencyKey: string): Promise<{ readonly deliveryId: string }>;
}
export interface StewardWorkItems {
  create(gapId: string, idempotencyKey: string): Promise<{ readonly workItemRef: string }>;
}
// Filing as a requester is deliberately not a gap port. Use the separate confirmed request pipeline.
