import {
  requireDeployedEnvironment,
  type DeployedEnvironment,
  type EnvSource,
} from '../config/environment.js';
import { decideModelAccess } from '../model-gateway/gateway.js';
import type { StateStore } from '../ports/state-store.js';
import { createService, jsonResponse, type RouteDefinition, type ServiceHandler } from './router.js';

export interface DeployedServiceOptions {
  /**
   * Builds the state store once the environment is known. Supplied by the
   * entrypoint, which is the only place that knows which product backs it.
   * Returns `undefined` when the deployment has no database.
   */
  readonly createStore?: (environment: DeployedEnvironment) => StateStore | undefined;
  /**
   * Builds the idk application once the environment and model access are known. Returns
   * `undefined` when the deployment has not been given idk's database, so it stays health-only.
   */
  readonly createApplication?: (
    environment: DeployedEnvironment,
    modelMode: 'mock' | 'live',
  ) => { readonly routes: readonly RouteDefinition[]; readonly headers: Readonly<Record<string, string>> } | undefined;
}

/**
 * Start for a deployed environment, or throw. It runs both gates:
 *
 * - `requireDeployedEnvironment`: a deployment that did not say what it is, or
 *   that conflicts with a CI runner, never serves, so it cannot hand staff
 *   mock answers as if they were real.
 * - `decideModelAccess`: a deployment that did not say whether it may call a
 *   model, or asked for one it may not have, never serves.
 *
 * Tests that want a service in `test` build it with `createService` directly.
 */
export function startDeployedService(env: EnvSource, options: DeployedServiceOptions = {}): ServiceHandler {
  const environment = requireDeployedEnvironment(env);
  const modelAccess = decideModelAccess(env);
  const store = options.createStore?.(environment);
  const application = options.createApplication?.(environment, modelAccess.mode);
  const service = createService({
    environment,
    modelMode: modelAccess.mode,
    ...(store === undefined ? {} : { store }),
    ...(application === undefined ? {} : { routes: application.routes }),
  });
  if (application === undefined) return service;
  return async (request) => {
    const response = await service(request);
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(application.headers)) headers.set(name, value);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  };
}

/**
 * What a host entrypoint calls at load time. If starting fails, the reason is
 * logged and every request is answered 503 with no detail, so a misconfigured
 * deployment is loudly down instead of quietly wrong.
 */
export function startOrRefuse(
  env: EnvSource,
  options: DeployedServiceOptions,
  log: (message: string) => void,
): ServiceHandler {
  try {
    return startDeployedService(env, options);
  } catch (error) {
    const reason = error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error';
    log(`Refusing to serve. ${reason}`);
    return () => Promise.resolve(jsonResponse(503, { error: 'service_unavailable' }));
  }
}
