import type { ActivitySignal } from '../../domain/idk/activity.js';
import type { Worker } from './access.js';

export interface ActivityStore {
  /** Also check a live fenced job's article, classification and signal eligibility; refuse gap-only
   * or private jobs, regardless of the worker's general permissions. Atomically keep the newer
   * signal, reject replayed IDs (including reused publication receipts) and reject a regressing
   * issuedAt/watermark. An expired payload does not erase replay protection. */
  accept(worker: Worker, signal: ActivitySignal, now: number): Promise<boolean>;
  /** The exact worker and article were in a recent committed publication, not a proposed action. */
  verifiedPublication(worker: Worker, articleId: string, receiptId: string, now: number): Promise<boolean>;
  current(articleId: string): Promise<ActivitySignal | null>;
}
