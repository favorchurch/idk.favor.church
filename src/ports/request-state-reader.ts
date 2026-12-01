import type { RequestState } from '../domain/notifications/request-state.js';
import type { ExternalRequestRef } from '../domain/refs.js';

export type RequestStateRead =
  | { readonly status: 'found'; readonly state: RequestState }
  /** The record no longer exists, or the bridge's own identity can no longer read it. */
  | { readonly status: 'not-found' };

/**
 * The fresh read. The notification engine acts only on what this returns,
 * never on what an inbound event claimed.
 *
 * An adapter reads with the bridge's own identity, resolves a pointer to a
 * comment into its parent request, and refuses anything outside the
 * configured container. A failed read rejects; it must not return a guess.
 */
export interface RequestStateReader {
  readRequestState(ref: ExternalRequestRef): Promise<RequestStateRead>;
  /**
   * Whether this person can still see the request, so a notice never points
   * someone at a request they cannot open. Rejects when it cannot tell.
   */
  canSee(ref: ExternalRequestRef, providerPersonId: string): Promise<boolean>;
}
