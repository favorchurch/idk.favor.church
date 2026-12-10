import type { EnvSource } from '../../../config/environment.js';

/**
 * Stewardship settings, read from environment variable names (values never logged). Delivery to
 * anything outside idk is off unless `IDK_STEWARD_DELIVERY=enabled` and a destination is composed.
 */
export interface StewardConfig {
  /** The service's own origin. Unsafe person requests must come from it. Unset: they are refused. */
  readonly serviceOrigin: string | null;
  /** Questions one person may send to Bananabot in 24 hours. */
  readonly gapSendsPerDay: number;
  /** Notices Bananabot may queue for the founder in 24 hours. */
  readonly noticesPerDay: number;
  readonly deliveryEnabled: boolean;
  /** The worker subject that owns Bananabot's own scheduled jobs (freshness, for example). */
  readonly stewardSubject: string;
  /** The actor the scheduled runner records itself as. Never a person. */
  readonly runnerActor: string;
}

function positive(raw: string | undefined, fallback: number, max: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new Error('A steward limit is not a whole number in range.');
  }
  return value;
}

export function stewardConfigFromEnv(env: EnvSource): StewardConfig {
  const origin = env['IDK_SERVICE_ORIGIN']?.trim();
  return {
    serviceOrigin: origin === undefined || origin === '' ? null : new URL(origin).origin,
    gapSendsPerDay: positive(env['IDK_GAP_SENDS_PER_DAY'], 10, 1000),
    noticesPerDay: positive(env['IDK_STEWARD_NOTICES_PER_DAY'], 5, 100),
    deliveryEnabled: env['IDK_STEWARD_DELIVERY']?.trim() === 'enabled',
    stewardSubject: env['IDK_STEWARD_SUBJECT']?.trim() || 'worker:bananabot',
    runnerActor: 'runner:steward',
  };
}
