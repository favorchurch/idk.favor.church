import type { EnvSource } from '../../../config/environment.js';

export const FILING_ENV = 'IDK_FILING';

/** Live filing is off by default. Only the exact word `enabled` turns it on; anything unknown refuses to start. */
export function filingModeFromEnv(env: EnvSource): 'disabled' | 'enabled' {
  const raw = env[FILING_ENV]?.trim() ?? '';
  if (raw === '' || raw === 'disabled') return 'disabled';
  if (raw === 'enabled') return 'enabled';
  throw new Error(`${FILING_ENV} must be "enabled" or "disabled". Refusing to guess.`);
}

/** Default reconciliation window for an uncertain filing: a day. */
export const DEFAULT_RECONCILE_WINDOW_MS = 24 * 60 * 60 * 1000;
