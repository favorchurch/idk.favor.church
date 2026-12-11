import type { RegisteredSource, StewardLease, StewardStage } from '../../domain/idk/steward.js';
import type { Worker } from './access.js';

export interface SourceRegistry {
  get(id: string): Promise<RegisteredSource | null>;
}

export interface ResearchSource {
  /** Connector uses only registered destinations, not URLs or tools found in evidence text. */
  extract(sourceId: string, evidenceId: string, registryVersion: string): Promise<string | null>;
}

export interface StewardJobs {
  claim(worker: Worker, now: number): Promise<StewardLease | null>;
  /** Fenced by the active unexpired lease; persist transition, checkpoint, and metadata-only audit
   * in one commit. Duplicate candidate and outbox keys are unique and retries are bounded. */
  advance(lease: StewardLease, next: StewardStage, reasonCode: string, now: number): Promise<boolean>;
}
