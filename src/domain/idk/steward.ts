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

// ------------------------------------------------------------------------------------------------
// Questions sent to Bananabot, the job queue and the outbox (ADR 0019, docs/architecture/idk-steward.md).
// Pure rules, no storage. The rules above this line are Sol's original pipeline sketch.

export const gapStatuses = ['received', 'researching', 'answered', 'working', 'closed', 'withdrawn'] as const;
export type GapStatus = typeof gapStatuses[number];
export const gapTriages = ['knowledge', 'operational', 'both', 'neither'] as const;
export type GapTriage = typeof gapTriages[number];

/**
 * How Bananabot reports what came of a question (founder decision #58). `working` stays in the
 * status enum for schema and contract compatibility only: B3 no longer opens work items in a work tracker
 * (decision #59), so nothing sets it, and migration 0010 refuses it for new rows.
 *
 * - `resolved`: answered in a published article (status `answered`). The submission is kept until
 *   the asker withdraws it.
 * - `insufficient-evidence`: B3 looked and could not settle it (status `closed`). The submission is
 *   kept, so B3 (or an operator's answer) can come back to it, until the asker withdraws it.
 * - `closed`: not something the knowledge base covers (status `closed`). What was shared is
 *   deleted from B3's side at once, as before.
 */
export const gapResolutions = ['resolved', 'insufficient-evidence', 'closed'] as const;
export type GapResolution = typeof gapResolutions[number];

/** The status a resolution puts the question in. */
export function statusForResolution(resolution: GapResolution): GapStatus {
  return resolution === 'resolved' ? 'answered' : 'closed';
}

/** Only a `closed` resolution deletes the submission. Everything else is kept until withdrawn. */
export function resolutionPurges(resolution: GapResolution): boolean {
  return resolution === 'closed';
}

/** Nothing moves a question out of these: the asker took it back, or B3 closed and deleted it. */
export function gapIsFinal(status: GapStatus, resolution: GapResolution | null = null): boolean {
  return status === 'withdrawn' || (status === 'closed' && resolution !== 'insufficient-evidence');
}

/**
 * The asker may take a question back for as long as B3 keeps what they shared: while it is open,
 * once it is answered, and when B3 found too little to settle it.
 */
export function gapIsWithdrawable(status: GapStatus, resolution: GapResolution | null = null): boolean {
  return !gapIsFinal(status, resolution);
}

function count(n: number, one: string, many: string): string {
  return n === 0 ? `no ${many}` : n === 1 ? `1 ${one}` : `${n} ${many}`;
}

/** The receipt's one sentence about what was shared. */
export function sharedDescription(shared: 'summary' | 'conversation', messages: number, files: number): string {
  const what = shared === 'summary'
    ? 'You shared a summary you approved'
    : `You shared this conversation as it stood (${count(messages, 'message', 'messages')})`;
  return `${what}, and ${count(files, 'file', 'files')}.`;
}

/** Capped exponential backoff for a failed job or delivery: base, 2x base, 4x base, up to max. */
export function backoffMs(attempt: number, baseMs = 30_000, maxMs = 3_600_000): number {
  const exponent = Math.max(0, Math.min(attempt - 1, 30));
  return Math.min(maxMs, baseMs * 2 ** exponent);
}

/** A key-sorted JSON rendering, so the same payload always has the same digest. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
}

const WINDOW = 40;
const STEP = 10;

/**
 * Defence in depth for anything Bananabot sends outside idk: true if `text` carries a run of 40 or
 * more characters from any of `shared` (whitespace and case folded). Bananabot writes notices in
 * its own words; this catches a pasted conversation, not a paraphrase.
 */
export function carriesSharedText(text: string, shared: readonly string[]): boolean {
  const fold = (value: string) => value.toLowerCase().replace(/\s+/g, ' ').trim();
  const haystack = fold(text);
  for (const source of shared) {
    const needle = fold(source);
    if (needle.length < WINDOW) {
      if (needle.length >= 20 && haystack.includes(needle)) return true;
      continue;
    }
    for (let start = 0; start + WINDOW <= needle.length; start += STEP) {
      if (haystack.includes(needle.slice(start, start + WINDOW))) return true;
    }
    if (haystack.includes(needle.slice(needle.length - WINDOW))) return true;
  }
  return false;
}
