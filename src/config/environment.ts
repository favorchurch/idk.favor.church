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

export type DeployedEnvironment = 'deployed-preview' | 'deployed-production';

export function isDeployed(environment: RuntimeEnvironment): environment is DeployedEnvironment {
  return environment === 'deployed-preview' || environment === 'deployed-production';
}

/**
 * Resolve the runtime environment, failing closed.
 *
 * - An unset `RI_ENVIRONMENT` means a local machine.
 * - An unrecognised value is an error rather than a guess.
 * - A CI runner (`CI` or `GITHUB_ACTIONS`) is never a deployed environment. If
 *   a process is on a CI runner and also declares itself deployed, the signals
 *   conflict and this throws: it neither treats the runner as deployed nor
 *   quietly downgrades a deployment to mock behaviour.
 */
export function resolveEnvironment(env: EnvSource): RuntimeEnvironment {
  const raw = env['RI_ENVIRONMENT']?.trim();
  let declared: RuntimeEnvironment | undefined;
  if (raw !== undefined && raw !== '') {
    declared = RUNTIME_ENVIRONMENTS.find((candidate) => candidate === raw);
    if (declared === undefined) {
      throw new EnvironmentError(
        `RI_ENVIRONMENT is not a recognised value. Expected one of: ${RUNTIME_ENVIRONMENTS.join(', ')}.`,
      );
    }
  }

  if (isTruthy(env['CI']) || isTruthy(env['GITHUB_ACTIONS'])) {
    if (declared !== undefined && isDeployed(declared)) {
      throw new EnvironmentError(
        'RI_ENVIRONMENT declares a deployed environment, but this process is on a CI runner. ' +
          'Refusing to choose between them.',
      );
    }
    return 'ci';
  }
  return declared ?? 'local';
}

/**
 * For a deployed entrypoint to call at startup. A deployment that does not say
 * what it is refuses to start, so it can never run as "local" and serve mock
 * answers to staff as if they were real.
 */
export function requireDeployedEnvironment(env: EnvSource): DeployedEnvironment {
  const environment = resolveEnvironment(env);
  if (!isDeployed(environment)) {
    throw new EnvironmentError(
      `This entrypoint must run in a deployed environment, but the environment resolved to "${environment}".`,
    );
  }
  return environment;
}
