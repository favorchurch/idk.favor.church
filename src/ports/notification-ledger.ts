import type { DeliveryReceipt } from '../domain/notification.js';
import type { NotificationRunRecord } from '../domain/notifications/outcomes.js';

/**
 * The notification engine's own memory: which provider events were processed,
 * and what happened to each notice. A narrow port for this engine only; it is
 * expected to be backed by the general state store once that exists.
 *
 * Every method rejects on a failed read or write. The engine treats a failure
 * as "unknown" and does not send on a guess.
 */
export interface NotificationLedger {
  /** Ingress level: was this provider event already processed to completion? */
  hasProcessedEvent(ingressKey: string): Promise<boolean>;
  markEventProcessed(ingressKey: string, at: string): Promise<void>;
  /** Meaning level: every receipt stored for one dedupe key, oldest first. */
  receiptsFor(dedupeKey: string): Promise<readonly DeliveryReceipt[]>;
  recordReceipt(receipt: DeliveryReceipt): Promise<void>;
  recordRun(run: NotificationRunRecord): Promise<void>;
}
