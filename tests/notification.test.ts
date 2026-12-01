import { describe, expect, it } from 'vitest';
import {
  chatMessageId,
  deliveryDedupeKey,
  DeliveryReceiptSchema,
  NotificationEventSchema,
  type NotificationEvent,
} from '../src/domain/notification.js';

function event(overrides: Partial<NotificationEvent> = {}): NotificationEvent {
  return {
    kind: 'request-completed',
    sourceEventId: 'event-1',
    request: {
      provider: 'in-memory',
      account: 'synthetic-account',
      container: 'synthetic-container',
      recordId: '42',
      url: 'https://requests.example.test/records/42',
    },
    sourceRecordId: '42',
    recipient: { providerPersonId: 'person-7' },
    stateVersion: 'completed@2026-01-15T09:30:00Z',
    policyVersion: 'policy-1',
    ...overrides,
  };
}

describe('NotificationEventSchema', () => {
  it('accepts the five notifications and nothing else', () => {
    expect(NotificationEventSchema.safeParse(event()).success).toBe(true);
    expect(NotificationEventSchema.safeParse(event({ kind: 'mentioned' })).success).toBe(true);
    expect(NotificationEventSchema.safeParse({ ...event(), kind: 'comment-added' }).success).toBe(false);
  });

  it('has no place for message bodies or comment text', () => {
    expect(NotificationEventSchema.safeParse({ ...event(), body: 'comment text' }).success).toBe(false);
  });
});

describe('deliveryDedupeKey', () => {
  it('is the same for a webhook and a reconciliation sweep that find the same change', () => {
    const fromWebhook = deliveryDedupeKey(event({ sourceEventId: 'webhook-delivery-9001' }));
    const fromSweep = deliveryDedupeKey(event({ sourceEventId: 'reconcile-2026-01-15' }));
    expect(fromSweep).toBe(fromWebhook);
  });

  it('does not change when only the policy version changes', () => {
    expect(deliveryDedupeKey(event({ policyVersion: 'policy-2' }))).toBe(deliveryDedupeKey(event()));
  });

  it('notifies again when a reopened request is completed again', () => {
    const again = event({ stateVersion: 'completed@2026-01-20T03:00:00Z' });
    expect(deliveryDedupeKey(again)).not.toBe(deliveryDedupeKey(event()));
  });

  it('tells a person about each comment that mentions them, once each', () => {
    const inCommentA = event({ kind: 'mentioned', sourceRecordId: 'comment-a', stateVersion: 'mention' });
    const inCommentB = event({ kind: 'mentioned', sourceRecordId: 'comment-b', stateVersion: 'mention' });
    const commentAAgain = event({
      kind: 'mentioned',
      sourceRecordId: 'comment-a',
      stateVersion: 'mention',
      sourceEventId: 'reconcile-2026-01-15',
    });

    expect(deliveryDedupeKey(inCommentB)).not.toBe(deliveryDedupeKey(inCommentA));
    expect(deliveryDedupeKey(commentAAgain)).toBe(deliveryDedupeKey(inCommentA));
  });

  it('treats "mentioned" and "awaiting reply" for one mention as one thing to be told', () => {
    const mention = { sourceRecordId: 'comment-a', stateVersion: 'mention' };
    const asMention = deliveryDedupeKey(event({ ...mention, kind: 'mentioned' }));
    const asAwaitingReply = deliveryDedupeKey(event({ ...mention, kind: 'awaiting-reply' }));
    expect(asAwaitingReply).toBe(asMention);
    expect(deliveryDedupeKey(event({ ...mention, kind: 'awaiting-reply', sourceRecordId: 'comment-b' }))).not.toBe(
      asMention,
    );
    expect(deliveryDedupeKey(event({ ...mention, kind: 'assigned' }))).not.toBe(asMention);
  });

  it('is distinct per recipient, per kind and per request', () => {
    const base = deliveryDedupeKey(event());
    expect(deliveryDedupeKey(event({ recipient: { providerPersonId: 'person-8' } }))).not.toBe(base);
    expect(deliveryDedupeKey(event({ kind: 'assigned' }))).not.toBe(base);
    expect(deliveryDedupeKey(event({ request: { ...event().request, recordId: '43' } }))).not.toBe(base);
  });

  it('cannot be made to collide by moving characters between fields', () => {
    const a = event({ request: { ...event().request, account: 'ab', container: 'c' } });
    const b = event({ request: { ...event().request, account: 'a', container: 'bc' } });
    expect(deliveryDedupeKey(a)).not.toBe(deliveryDedupeKey(b));
  });
});

describe('chatMessageId', () => {
  it('is a valid client-assigned message ID', () => {
    const id = chatMessageId(deliveryDedupeKey(event()));
    expect(id).toMatch(/^client-[0-9a-f]{56}$/);
    expect(id.length).toBeLessThanOrEqual(63);
  });

  it('is stable for the same notification', () => {
    expect(chatMessageId(deliveryDedupeKey(event()))).toBe(chatMessageId(deliveryDedupeKey(event())));
  });

  it('refuses anything that is not a dedupe key', () => {
    expect(() => chatMessageId('not-a-key')).toThrow();
  });
});

describe('DeliveryReceiptSchema', () => {
  const dedupeKey = deliveryDedupeKey(event());

  it('records a skip with a named reason', () => {
    const receipt = { outcome: 'skipped', dedupeKey, reason: 'no-direct-message-space', at: '2026-01-15T09:31:00.000Z' };
    expect(DeliveryReceiptSchema.safeParse(receipt).success).toBe(true);
    expect(DeliveryReceiptSchema.safeParse({ ...receipt, reason: 'because' }).success).toBe(false);
  });

  it('records the opt-in and lifecycle reasons the notification engine uses', () => {
    for (const reason of [
      'not-opted-in',
      'before-opt-in',
      'too-old',
      'awaiting-reply-ended',
      'completion-evidence-missing',
    ]) {
      const receipt = { outcome: 'skipped', dedupeKey, reason, at: '2026-01-15T09:31:00.000Z' };
      expect(DeliveryReceiptSchema.safeParse(receipt).success).toBe(true);
    }
  });

  it('has no place for message content', () => {
    const receipt = { outcome: 'sent', dedupeKey, attempt: 1, at: '2026-01-15T09:31:00.000Z', text: 'Your request is done' };
    expect(DeliveryReceiptSchema.safeParse(receipt).success).toBe(false);
  });
});
