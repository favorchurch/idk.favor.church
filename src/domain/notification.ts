import { z } from 'zod';
import { fingerprint } from './fingerprint.js';
import { ExternalRequestRefSchema } from './refs.js';

/** The five notifications the founder asked for. Nothing else is mirrored. */
export const NOTIFICATION_KINDS = [
  'request-received',
  'mentioned',
  'assigned',
  'awaiting-reply',
  'request-completed',
] as const;

export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const NotificationEventSchema = z
  .object({
    kind: z.enum(NOTIFICATION_KINDS),
    /** The provider's own event identifier. Used to drop redelivered events at ingress. */
    sourceEventId: z.string().min(1),
    request: ExternalRequestRefSchema,
    /**
     * The record that carried this change. For a mention made in a comment it
     * is the comment; otherwise it is the request itself. Two comments that
     * each mention the same person are two things to tell them.
     */
    sourceRecordId: z.string().min(1),
    /** The verified intended recipient, as the provider identifies them. */
    recipient: z.object({ providerPersonId: z.string().min(1) }).strict(),
    /**
     * Marks the state of the record this event describes, taken from a fresh
     * read of the record and never from the inbound payload. A request that is
     * reopened and completed again has a new state version and notifies again.
     * For a mention, use a value that does not change when the text is edited,
     * so an edit does not tell the same person twice.
     */
    stateVersion: z.string().min(1),
    policyVersion: z.string().min(1),
  })
  .strict();

export type NotificationEvent = z.infer<typeof NotificationEventSchema>;

/**
 * "Mentioned" and "awaiting reply" are two readings of one thing: a structured
 * mention of a person in one record. Which reading applies can change between
 * reads (a reopen, the requester becoming known), so both share one key and
 * therefore one client-assigned message ID. A person is told about one mention
 * once, under whichever kind applied when it was first sent. Every other kind
 * keys on itself.
 */
function dedupeKindOf(kind: NotificationKind): string {
  return kind === 'mentioned' || kind === 'awaiting-reply' ? 'mention-of-person' : kind;
}

/**
 * One key per distinct thing a person should be told. It ignores the source
 * event identifier on purpose: a webhook and a reconciliation sweep that find
 * the same change must produce the same key and therefore one message.
 */
export function deliveryDedupeKey(event: NotificationEvent): string {
  // Serialised as a JSON array, so no value can run into the next one.
  return fingerprint([
    dedupeKindOf(event.kind),
    event.request.provider,
    event.request.account,
    event.request.container,
    event.request.recordId,
    event.sourceRecordId,
    event.recipient.providerPersonId,
    event.stateVersion,
  ]);
}

/**
 * A client-assigned chat message identifier derived from the dedupe key, so the
 * destination itself rejects a second copy. Kept to lowercase letters, digits
 * and hyphens, at most 63 characters, starting with `client-`.
 */
export function chatMessageId(dedupeKey: string): string {
  if (!/^[0-9a-f]{64}$/.test(dedupeKey)) {
    throw new Error('chatMessageId expects a 64-character lowercase hex dedupe key');
  }
  return `client-${dedupeKey.slice(0, 56)}`;
}

export const DELIVERY_SKIP_REASONS = [
  'duplicate',
  'paused',
  'self-action',
  'policy-not-eligible',
  'recipient-opted-out',
  'recipient-lacks-access',
  'no-verified-chat-identity',
  'no-direct-message-space',
  /** Notifications are opt-in. The person never turned this kind on, or their choice is unknown. */
  'not-opted-in',
  /** The change happened before the person turned this kind on. Nobody is told about the past. */
  'before-opt-in',
  /** The change is older than the engine will still announce. */
  'too-old',
  /** The requester already replied, or the request was completed, before the notice could go out. */
  'awaiting-reply-ended',
  /** Ticked, but the completion evidence rule is not satisfied, so it is not announced as complete. */
  'completion-evidence-missing',
] as const;

export type DeliverySkipReason = (typeof DELIVERY_SKIP_REASONS)[number];

/** What happened to one notification. Carries no message content. */
export const DeliveryReceiptSchema = z.discriminatedUnion('outcome', [
  z
    .object({
      outcome: z.literal('sent'),
      dedupeKey: z.string().regex(/^[0-9a-f]{64}$/),
      attempt: z.number().int().min(1),
      at: z.iso.datetime(),
    })
    .strict(),
  z
    .object({
      outcome: z.literal('skipped'),
      dedupeKey: z.string().regex(/^[0-9a-f]{64}$/),
      reason: z.enum(DELIVERY_SKIP_REASONS),
      at: z.iso.datetime(),
    })
    .strict(),
  z
    .object({
      outcome: z.literal('failed'),
      dedupeKey: z.string().regex(/^[0-9a-f]{64}$/),
      attempt: z.number().int().min(1),
      retryable: z.boolean(),
      at: z.iso.datetime(),
    })
    .strict(),
]);

export type DeliveryReceipt = z.infer<typeof DeliveryReceiptSchema>;
