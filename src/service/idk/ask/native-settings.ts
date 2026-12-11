import type { EnvSource } from '../../../config/environment.js';
import { MODEL_EFFORTS } from '../../../model-gateway/claude-provider.js';
import { SPEND_ENV } from '../../../model-gateway/spend-guard.js';

/**
 * Native idk Ask's model settings, as the founder decided them (ADR 0019 point 7; issue #59,
 * 2026-12-10): Claude Sonnet at medium effort, a US$120 monthly budget that resets on the 23rd.
 * Bananabot is separate and spends none of it.
 *
 * The gateway deliberately has no defaults: a live deployment that does not set every one of these
 * refuses to start (`.env.example`, "nothing has a default"). This module is the record of what
 * they must be set to, and `nativeAskDepartures` lets the composition root refuse a live mount
 * whose environment says something else. Effort must always be sent: the API's own default for
 * this model is `high`, not `medium`.
 */
export const NATIVE_ASK_SETTINGS = {
  model: 'claude-sonnet-5-5',
  effort: 'medium',
  monthlyLimitUsd: 120,
  /** Day of the month the spend period starts, in UTC (`billingPeriodContaining`). */
  resetDay: 23,
} as const satisfies {
  model: string;
  effort: (typeof MODEL_EFFORTS)[number];
  monthlyLimitUsd: number;
  resetDay: number;
};

/** The environment names that carry each setting, and the value each must hold. */
export const NATIVE_ASK_ENV: Readonly<Record<string, string>> = {
  RI_MODEL_ALLOWLIST: NATIVE_ASK_SETTINGS.model,
  RI_MODEL_EFFORT: NATIVE_ASK_SETTINGS.effort,
  [SPEND_ENV.limitUsd]: String(NATIVE_ASK_SETTINGS.monthlyLimitUsd),
  [SPEND_ENV.resetDay]: String(NATIVE_ASK_SETTINGS.resetDay),
};

/**
 * Every way `env` departs from the decided settings, by name, never by value. Empty means it
 * matches. The allowlist must hold exactly the decided model: Ask names its first entry.
 */
export function nativeAskDepartures(env: EnvSource): string[] {
  const out: string[] = [];
  for (const [name, expected] of Object.entries(NATIVE_ASK_ENV)) {
    const actual = (env[name] ?? '').split(',').map((part) => part.trim()).filter((part) => part !== '').join(',');
    if (actual === '') out.push(`${name} is not set`);
    else if (name === SPEND_ENV.limitUsd ? Number(actual) !== Number(expected) : actual !== expected) {
      out.push(`${name} is not the decided value`);
    }
  }
  return out;
}
