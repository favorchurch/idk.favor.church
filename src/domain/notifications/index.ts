/**
 * The notification engine: the provider-neutral core of the bridge.
 *
 * Exported here rather than from `src/index.ts` for now, so it can be joined to
 * the package entry point once the parallel work on the state store lands.
 */
export * from './derive.js';
export * from './engine.js';
export type * from './outcomes.js';
export * from './placeholder-renderer.js';
export * from './request-state.js';
export * from './rules.js';
export type * from '../../ports/notice-delivery.js';
export type * from '../../ports/notice-renderer.js';
export type * from '../../ports/notification-ledger.js';
export type * from '../../ports/notification-preferences.js';
export type * from '../../ports/recipient-directory.js';
export type * from '../../ports/request-state-reader.js';
