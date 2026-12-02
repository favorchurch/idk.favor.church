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
 * - Set: used as given, after two checks. It must have the `<app>:...:` shape,
 *   and one of its segments must name this deployment's environment (`preview`
 *   in preview; `prod` or `production` in production). A placeholder, or a
 *   preview deployment given a production prefix, refuses to start rather
 *   than write into the wrong namespace.
 * - Unset: `ri:<environment>:`, as before.
 */
const SHAPE = /^[a-z0-9][a-z0-9-]*(?::[a-z0-9-]+)+:$/;

const ENVIRONMENT_SEGMENTS: Record<DeployedEnvironment, readonly string[]> = {
  'deployed-preview': ['preview'],
  'deployed-production': ['prod', 'production'],
};

export function resolveRedisKeyPrefix(env: EnvSource, environment: DeployedEnvironment): string {
  const given = env['REDIS_KEY_PREFIX']?.trim() ?? '';
  if (given === '') return `ri:${environment}:`;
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
  return given;
}
