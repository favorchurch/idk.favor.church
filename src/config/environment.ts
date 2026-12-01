/**
 * Where this process is running.
 *
 * Only a deployed environment may ever reach a live model or a real external
 * system. Local machines, test runs and CI always use mocks. See
 * docs/adr/0008-model-gateway-and-credit-boundary.md.
 */
export const RUNTIME_ENVIRONMENTS = [
  'local',
  'test',
  'ci',
  'deployed-preview',
  'deployed-production',
] as const;

export type RuntimeEnvironment = (typeof RUNTIME_ENVIRONMENTS)[number];

/** A read-only view of environment variables. Pass `process.env` at the edge. */
export type EnvSource = Readonly<Record<string, string | undefined>>;

export class EnvironmentError extends Error {
  override readonly name = 'EnvironmentError';
}

const TRUTHY = new Set(['1', 'true', 'yes', 'on']);

function isTruthy(value: string | undefined): boolean {
  return value !== undefined && TRUTHY.has(value.trim().toLowerCase());
}

/**
 * Resolve the runtime environment, failing closed.
 *
 * A CI runner is never a deployed environment, whatever else is set, so `CI`
 * and `GITHUB_ACTIONS` win over `RI_ENVIRONMENT`. An unset value means a local
 * machine. An unrecognised value is an error rather than a guess.
 */
export function resolveEnvironment(env: EnvSource): RuntimeEnvironment {
  if (isTruthy(env['CI']) || isTruthy(env['GITHUB_ACTIONS'])) {
    return 'ci';
  }
  const raw = env['RI_ENVIRONMENT']?.trim();
  if (raw === undefined || raw === '') {
    return 'local';
  }
  const match = RUNTIME_ENVIRONMENTS.find((candidate) => candidate === raw);
  if (match === undefined) {
    throw new EnvironmentError(
      `RI_ENVIRONMENT is not a recognised value. Expected one of: ${RUNTIME_ENVIRONMENTS.join(', ')}.`,
    );
  }
  return match;
}

export function isDeployed(environment: RuntimeEnvironment): boolean {
  return environment === 'deployed-preview' || environment === 'deployed-production';
}
