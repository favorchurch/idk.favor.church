/**
 * Request Intelligence core.
 *
 * Provider-neutral contracts and the rules that must hold whatever system
 * holds requests. Adapters for specific systems live under `adapters/` and are
 * imported directly by the deployment that needs them, never by the core.
 */
export * from './config/environment.js';
export * from './domain/fingerprint.js';
export * from './domain/notification.js';
export * from './domain/refs.js';
export * from './domain/request-draft.js';
export * from './model-gateway/gateway.js';
export * from './model-gateway/mock-provider.js';
export type * from './model-gateway/types.js';
export type * from './ports/request-provider.js';
