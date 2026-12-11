import { EnvironmentError, type DeployedEnvironment, type EnvSource } from './environment.js';

/**
 * The prefix every key this service stores in Redis starts with.
 *
 * Favor runs one shared Redis (`redis.example.test`) for several apps, and each
 * app keeps to its own namespace through `REDIS_KEY_PREFIX`, in the shape
 * `<app>:<environment>:`: `app-one:prod:`, `app-two:preview:`, `app-three:prod:`,
 * `app-four:prod:`. The Redis owner assigns it, and a scoped ACL user is limited to
 * it. This service follows the same convention.
 *
 * - Set: used as given (a missing trailing colon is added), after two checks. It must have the `<app>:...:` shape,
 *   and one of its segments must name this deployment's environment (`preview`
 *   in preview; `prod` or `production` in production). A placeholder, or a
 *   preview deployment given a production prefix, refuses to start rather
 *   than write into the wrong namespace.
 * - Unset: `ri:preview:` or `ri:prod:`, Favor's convention and the namespace the preview ACL user allows.
 *
 * Preview and production share one Upstash database by the founder's decision
 * (2026-12-03, ADR 0002 amendment), so the prefix is their only separation: a
 * prefix naming the other environment, or both, refuses to start.
 */
const SHAPE = /^[a-z0-9][a-z0-9-]*(?::[a-z0-9-]+)+:$/;

const ENVIRONMENT_SEGMENTS: Record<DeployedEnvironment, readonly string[]> = {
  'deployed-preview': ['preview'],
  'deployed-production': ['prod', 'production'],
};

export function resolveRedisKeyPrefix(env: EnvSource, environment: DeployedEnvironment): string {
  const raw = env['REDIS_KEY_PREFIX']?.trim() ?? '';
  // Favor's convention, and the namespace the preview's Redis ACL user is limited to (`~ri:preview:*`).
  if (raw === '') return environment === 'deployed-preview' ? 'ri:preview:' : 'ri:prod:';
  // `ri:preview` and `ri:preview:` mean the same namespace; keys always follow a colon.
  const given = raw.endsWith(':') ? raw : `${raw}:`;
  if (given.length > 80 || !SHAPE.test(given)) {
    throw new EnvironmentError(
      'REDIS_KEY_PREFIX must look like "<app>:<environment>:", in lower case and ending with a colon.',
    );
  }
  const segments = given.slice(0, -1).split(':').slice(1);
  const expected = ENVIRONMENT_SEGMENTS[environment];
  if (!segments.some((segment) => expected.includes(segment))) {
    throw new EnvironmentError(
      `REDIS_KEY_PREFIX does not name this deployment's environment (${expected.join(' or ')}), so it could share keys with another environment.`,
    );
  }
  // Preview and production share one database (founder, 2026-12-03), so the prefix is the only
  // thing keeping them apart. A prefix naming both environments would be accepted by both.
  const others = Object.entries(ENVIRONMENT_SEGMENTS)
    .filter(([name]) => name !== environment)
    .flatMap(([, names]) => names);
  if (segments.some((segment) => others.includes(segment))) {
    throw new EnvironmentError(
      'REDIS_KEY_PREFIX names another environment too, so preview and production could write the same keys.',
    );
  }
  return given;
}
