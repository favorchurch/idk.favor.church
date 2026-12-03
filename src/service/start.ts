import {
  requireDeployedEnvironment,
  type DeployedEnvironment,
  type EnvSource,
} from '../config/environment.js';
import { decideModelAccess } from '../model-gateway/gateway.js';
import type { StateStore } from '../ports/state-store.js';
import { createService, jsonResponse, type ServiceHandler } from './router.js';
import { createStoreCheckRoute } from './store-check-route.js';

export interface DeployedServiceOptions {
  /**
   * Builds the state store once the environment is known. Supplied by the
   * entrypoint, which is the only place that knows which product backs it.
   * Returns `undefined` when the deployment has no database.
   */
  readonly createStore?: (environment: DeployedEnvironment) => StateStore | undefined;
  /** Where the temporary state-store check writes why it failed. */
  readonly log?: (message: string) => void;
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
  // TEMPORARY (founder, 2026-12-03): the state-store check, on Vercel branch
  // previews only. Those sit behind Vercel sign-in; the public address does not.
  const checkStore = store !== undefined && environment === 'deployed-preview' && env['VERCEL_ENV'] === 'preview';
  return createService({
    environment,
    modelMode: modelAccess.mode,
    ...(store === undefined ? {} : { store }),
    ...(checkStore ? { routes: [createStoreCheckRoute(store, options.log ?? (() => undefined))] } : {}),
  });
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
    return startDeployedService(env, { log, ...options });
  } catch (error) {
    const reason = error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error';
    log(`Refusing to serve. ${reason}`);
    return () => Promise.resolve(jsonResponse(503, { error: 'service_unavailable' }));
  }
}
