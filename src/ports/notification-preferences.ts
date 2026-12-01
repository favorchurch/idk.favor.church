import type { NotificationKind } from '../domain/notification.js';

/**
 * What each person chose, and the switch that pauses the whole bridge.
 *
 * Notifications are opt-in: a kind is off until the person turns it on. A
 * preference that is missing or unknown is reported as off.
 */
export interface NotificationPreferences {
  /** True while the whole bridge is paused. Rejects when the switch cannot be read. */
  bridgePaused(): Promise<boolean>;
  /**
   * When this person turned this kind on, as an ISO 8601 instant, or null
   * when it is off or was never chosen. Rejects on a failed read.
   */
  optedInSince(providerPersonId: string, kind: NotificationKind): Promise<string | null>;
}
