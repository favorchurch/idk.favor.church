import type { Worker } from '../../ports/idk/access.js';

export type StewardStage = 'candidate' | 'research' | 'draft' | 'validate' |
  'publish' | 'maintain' | 'recover' | 'complete' | 'exception';

export interface StewardJob {
  readonly id: string;
  readonly candidateKey: string;
  readonly stage: StewardStage;
  readonly attempt: number;
  readonly nextRunAt: number;
}

export interface RegisteredSource {
  readonly id: string;
  readonly enabled: boolean;
  readonly audiences: readonly string[];
  readonly campuses: readonly (string | null)[];
  readonly version: string;
}

export interface ResearchData {
  readonly kind: 'untrusted-evidence';
  readonly sourceId: string;
  readonly sourceVersion: string;
  readonly evidenceId: string;
  readonly text: string;
}

export interface StewardLease {
  readonly job: StewardJob;
  readonly holder: Worker;
  readonly fence: number;
  readonly expiresAt: number;
}
