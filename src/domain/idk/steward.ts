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

/** Statuses Bananabot may set. It never withdraws (only the asker does) and never goes back to received. */
export const stewardSettableStatuses = ['researching', 'answered', 'working', 'closed'] as const;
export type StewardSettableStatus = typeof stewardSettableStatuses[number];

/** Nothing moves a question out of these. */
export function gapIsFinal(status: GapStatus): boolean {
  return status === 'closed' || status === 'withdrawn';
}

/** The asker may take a question back until it is answered or closed. */
export function gapIsWithdrawable(status: GapStatus): boolean {
  return status === 'received' || status === 'researching' || status === 'working';
}

/** Outcomes the asker hears about in their conversation. */
export function gapNeedsFollowUp(status: GapStatus): boolean {
  return status === 'answered' || status === 'working' || status === 'closed';
}

/** The three exceptions on which Bananabot stops for a person. Nothing else escalates. */
export const escalationReasons = ['conflict', 'restricted-source', 'policy'] as const;
export type EscalationReason = typeof escalationReasons[number];

/** Shown to every reader of the article while a person decides. Never the detail. */
export const escalationWatchReason: Record<EscalationReason, string> = {
  conflict: 'Two sources disagree, so B3 did not pick one. A person is deciding. You are reading the published version, unchanged.',
  'restricted-source': 'The only source for a change is more restricted than this article’s readers. A person is deciding. You are reading the published version, unchanged.',
  policy: 'This is a subject where a person decides changes. You are reading the published version, unchanged.',
};

/**
 * PROPOSED, pending Marco (road-to-gold handover, section 6): subjects on which Bananabot asks a
 * person before publishing. Used conservatively: when unsure whether a change touches one, it does.
 */
export const proposedSensitiveCategories = ['safeguarding', 'money', 'legal', 'people-matters', 'pastoral-care'] as const;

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
