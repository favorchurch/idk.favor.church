import { ControlPlaneError, type ControlPlaneClient, type LeasedJob } from './client.js';

/**
 * The provider-neutral loop skeleton. A future agent runtime supplies `StewardAgent`: whatever does
 * the research and writing (a model, a person, a script). This loop owns only the mechanics every
 * runtime must get right: lease, hand the job over with the control plane, settle it with the
 * job's fence, stop on the kill switch, and never write after a stale lease.
 *
 * No model is called here, and nothing here decides what an article says.
 */
export type Outcome =
  | { readonly kind: 'done' }
  | { readonly kind: 'retry'; readonly reason: string }
  | { readonly kind: 'give-up'; readonly reason: string };

export interface StewardAgent {
  /** Do the job through `plane` only. Throwing counts as a retryable failure. */
  handle(job: LeasedJob, plane: ControlPlaneClient): Promise<Outcome>;
}

export interface RunSummary {
  readonly leased: number;
  readonly done: number;
  readonly retried: number;
  readonly gaveUp: number;
  /** Leased again elsewhere before this run settled it. Nothing more was written. */
  readonly stale: number;
  /** The kill switch was engaged; the run stopped. */
  readonly switchedOff: boolean;
}

export async function runOnce(plane: ControlPlaneClient, agent: StewardAgent, limit = 5): Promise<RunSummary> {
  const summary = { leased: 0, done: 0, retried: 0, gaveUp: 0, stale: 0, switchedOff: false };
  let jobs: LeasedJob[];
  try {
    jobs = await plane.lease(limit);
  } catch (error) {
    if (error instanceof ControlPlaneError && error.switchedOff) return { ...summary, switchedOff: true };
    throw error;
  }
  summary.leased = jobs.length;
  for (const job of jobs) {
    let outcome: Outcome;
    try {
      outcome = await agent.handle(job, plane);
    } catch (error) {
      if (error instanceof ControlPlaneError && error.switchedOff) return { ...summary, switchedOff: true };
      if (error instanceof ControlPlaneError && error.staleLease) { summary.stale += 1; continue; }
      // A question taken back mid-work is finished, not failed: nothing more is written about it.
      outcome = error instanceof ControlPlaneError && error.caseClosed ? { kind: 'done' }
        : { kind: 'retry', reason: error instanceof Error ? error.message : 'failed' };
    }
    try {
      if (outcome.kind === 'done') { await plane.complete(job); summary.done += 1; }
      else if (outcome.kind === 'retry') { await plane.fail(job, outcome.reason, true); summary.retried += 1; }
      else { await plane.fail(job, outcome.reason, false); summary.gaveUp += 1; }
    } catch (error) {
      if (error instanceof ControlPlaneError && error.staleLease) { summary.stale += 1; continue; }
      if (error instanceof ControlPlaneError && error.switchedOff) return { ...summary, switchedOff: true };
      throw error;
    }
  }
  return summary;
}
