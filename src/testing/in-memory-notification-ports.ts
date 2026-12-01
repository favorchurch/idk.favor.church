import type { DeliveryReceipt, NotificationKind } from '../domain/notification.js';
import type { NotificationRunRecord } from '../domain/notifications/outcomes.js';
import type { RequestState } from '../domain/notifications/request-state.js';
import type { ExternalRequestRef } from '../domain/refs.js';
import type { NoticeDelivery, NoticeDeliveryInput, NoticeDeliveryResult } from '../ports/notice-delivery.js';
import type { NotificationLedger } from '../ports/notification-ledger.js';
import type { NotificationPreferences } from '../ports/notification-preferences.js';
import type { RecipientDirectory, VerifiedChatRecipient } from '../ports/recipient-directory.js';
import type { RequestStateRead, RequestStateReader } from '../ports/request-state-reader.js';

/**
 * In-memory doubles for every port the notification engine uses. No network,
 * no credentials. Each one can be told to fail, so the engine's honest
 * "unknown" paths are exercised as well as the happy ones.
 */

export class InMemoryRequestStateReader implements RequestStateReader {
  private readonly states = new Map<string, RequestState>();
  private readonly hidden = new Set<string>();
  readCount = 0;
  failReads = 0;
  failAccessChecks = false;

  /** The record as the provider holds it now. Replaces any earlier state. */
  put(state: RequestState): void {
    this.states.set(state.ref.recordId, structuredClone(state));
  }

  remove(recordId: string): void {
    this.states.delete(recordId);
  }

  /** This person can no longer open the request. */
  hideFrom(providerPersonId: string): void {
    this.hidden.add(providerPersonId);
  }

  readRequestState(ref: ExternalRequestRef): Promise<RequestStateRead> {
    this.readCount += 1;
    if (this.failReads > 0) {
      this.failReads -= 1;
      return Promise.reject(new Error('synthetic read failure'));
    }
    const state = this.states.get(ref.recordId);
    return Promise.resolve(
      state === undefined ? { status: 'not-found' } : { status: 'found', state: structuredClone(state) },
    );
  }

  canSee(_ref: ExternalRequestRef, providerPersonId: string): Promise<boolean> {
    if (this.failAccessChecks) {
      return Promise.reject(new Error('synthetic access check failure'));
    }
    return Promise.resolve(!this.hidden.has(providerPersonId));
  }
}

export class InMemoryRecipientDirectory implements RecipientDirectory {
  private readonly verified = new Map<string, VerifiedChatRecipient>();
  failLookups = false;

  verify(providerPersonId: string, chatUserId: string): void {
    this.verified.set(providerPersonId, { chatUserId });
  }

  verifiedRecipientFor(providerPersonId: string): Promise<VerifiedChatRecipient | null> {
    if (this.failLookups) {
      return Promise.reject(new Error('synthetic directory failure'));
    }
    return Promise.resolve(this.verified.get(providerPersonId) ?? null);
  }
}

export class InMemoryNotificationPreferences implements NotificationPreferences {
  private readonly optIns = new Map<string, string>();
  paused = false;
  failReads = false;

  optIn(providerPersonId: string, kinds: readonly NotificationKind[], since: string): void {
    for (const kind of kinds) {
      this.optIns.set(`${providerPersonId}\u0000${kind}`, since);
    }
  }

  optOut(providerPersonId: string, kind: NotificationKind): void {
    this.optIns.delete(`${providerPersonId}\u0000${kind}`);
  }

  bridgePaused(): Promise<boolean> {
    return this.failReads ? Promise.reject(new Error('synthetic preference failure')) : Promise.resolve(this.paused);
  }

  optedInSince(providerPersonId: string, kind: NotificationKind): Promise<string | null> {
    if (this.failReads) {
      return Promise.reject(new Error('synthetic preference failure'));
    }
    return Promise.resolve(this.optIns.get(`${providerPersonId}\u0000${kind}`) ?? null);
  }
}

export class InMemoryNotificationLedger implements NotificationLedger {
  readonly processedEvents = new Map<string, string>();
  readonly receipts: DeliveryReceipt[] = [];
  readonly runs: NotificationRunRecord[] = [];
  /** Fail the next N attempts to store a "sent" receipt, as a crash after sending would. */
  failSentReceipts = 0;

  hasProcessedEvent(ingressKey: string): Promise<boolean> {
    return Promise.resolve(this.processedEvents.has(ingressKey));
  }

  markEventProcessed(ingressKey: string, at: string): Promise<void> {
    this.processedEvents.set(ingressKey, at);
    return Promise.resolve();
  }

  receiptsFor(dedupeKey: string): Promise<readonly DeliveryReceipt[]> {
    return Promise.resolve(this.receipts.filter((receipt) => receipt.dedupeKey === dedupeKey));
  }

  recordReceipt(receipt: DeliveryReceipt): Promise<void> {
    if (receipt.outcome === 'sent' && this.failSentReceipts > 0) {
      this.failSentReceipts -= 1;
      return Promise.reject(new Error('synthetic crash before the receipt was stored'));
    }
    this.receipts.push(receipt);
    return Promise.resolve();
  }

  recordRun(run: NotificationRunRecord): Promise<void> {
    this.runs.push(run);
    return Promise.resolve();
  }
}

/**
 * A destination that behaves like a real one in the way that matters here:
 * a second message with the same client-assigned ID is the same message.
 */
export class InMemoryNoticeDelivery implements NoticeDelivery {
  readonly calls: NoticeDeliveryInput[] = [];
  readonly messages = new Map<string, NoticeDeliveryInput>();
  /** Results to return for the next calls, before falling back to normal behaviour. */
  readonly scripted: ('fail-retryable' | 'fail-permanent' | 'reject')[] = [];

  deliver(input: NoticeDeliveryInput): Promise<NoticeDeliveryResult> {
    this.calls.push(input);
    const next = this.scripted.shift();
    if (next === 'reject') {
      return Promise.reject(new Error('synthetic delivery timeout'));
    }
    if (next === 'fail-retryable' || next === 'fail-permanent') {
      return Promise.resolve({ status: 'failed', retryable: next === 'fail-retryable' });
    }
    if (this.messages.has(input.messageId)) {
      return Promise.resolve({ status: 'already-delivered' });
    }
    this.messages.set(input.messageId, input);
    return Promise.resolve({ status: 'delivered' });
  }

  messagesTo(chatUserId: string): NoticeDeliveryInput[] {
    return [...this.messages.values()].filter((message) => message.recipient.chatUserId === chatUserId);
  }
}
