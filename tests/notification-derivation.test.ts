import { describe, expect, it } from 'vitest';
import { deriveCandidates } from '../src/domain/notifications/derive.js';
import { RequestStateSchema, type RequestState } from '../src/domain/notifications/request-state.js';
import {
  isSelfInflicted,
  isTooOld,
  optInDecision,
  tickIsEnough,
  tickPlusQaWhereApplicable,
} from '../src/domain/notifications/rules.js';

// Synthetic people and records. None of these exist anywhere.
const REQUESTER = 'person-1001';
const TECH = 'person-2001';
const OTHER = 'person-2002';

function state(overrides: Partial<RequestState> = {}): RequestState {
  return {
    ref: {
      provider: 'in-memory',
      account: 'synthetic-account',
      container: 'synthetic-container',
      recordId: '7001',
      url: 'https://requests.example.test/records/7001',
    },
    title: 'Synthetic signup form for a fictional picnic',
    createdAt: '2026-03-10T09:00:00Z',
    createdBy: REQUESTER,
    requester: REQUESTER,
    completion: null,
    qaEvidence: 'unknown',
    assignments: [],
    requestText: { author: REQUESTER, mentions: [] },
    comments: [],
    ...overrides,
  };
}

const kinds = (s: RequestState) => deriveCandidates(s, tickIsEnough).candidates.map((c) => `${c.kind}:${c.recipient}`);

describe('RequestStateSchema', () => {
  it('has no place for a description or a comment body', () => {
    expect(RequestStateSchema.safeParse(state()).success).toBe(true);
    expect(RequestStateSchema.safeParse({ ...state(), description: 'secret plans' }).success).toBe(false);
    const withBody = state({
      comments: [{ recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:00:00Z', mentions: [] }],
    });
    const forged = { ...withBody, comments: [{ ...withBody.comments[0], body: 'comment text' }] };
    expect(RequestStateSchema.safeParse(forged).success).toBe(false);
  });
});

describe('deriveCandidates', () => {
  it('tells the requester their request was received', () => {
    expect(kinds(state())).toEqual([`request-received:${REQUESTER}`]);
  });

  it('cannot address the requester when the provider cannot say who it is', () => {
    const derivation = deriveCandidates(
      state({ requester: null, completion: { completedAt: '2026-03-11T09:00:00Z', completedBy: TECH } }),
      tickIsEnough,
    );
    expect(derivation.candidates).toEqual([]);
    expect(derivation.requesterUnknown).toEqual(['request-received', 'request-completed']);
  });

  it('derives one mention candidate per person per comment, even if the comment repeats the mention', () => {
    const s = state({
      comments: [
        { recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:00:00Z', mentions: [OTHER, OTHER] },
        { recordId: 'c2', author: TECH, writtenAt: '2026-03-10T11:00:00Z', mentions: [OTHER] },
      ],
    });
    const mentions = deriveCandidates(s, tickIsEnough).candidates.filter((c) => c.kind === 'mentioned');
    expect(mentions.map((c) => c.sourceRecordId)).toEqual(['c1', 'c2']);
  });

  it('reads a mention of the requester by someone else on their open request as awaiting reply only', () => {
    const s = state({
      comments: [{ recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:00:00Z', mentions: [REQUESTER] }],
    });
    expect(kinds(s)).toEqual([`request-received:${REQUESTER}`, `awaiting-reply:${REQUESTER}`]);
  });

  it('ends awaiting reply when the requester has commented since', () => {
    const s = state({
      comments: [
        { recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:00:00Z', mentions: [REQUESTER] },
        { recordId: 'c2', author: REQUESTER, writtenAt: '2026-03-10T10:30:00Z', mentions: [] },
      ],
    });
    const awaiting = deriveCandidates(s, tickIsEnough).candidates.find((c) => c.kind === 'awaiting-reply');
    expect(awaiting?.withheld).toBe('awaiting-reply-ended');
  });

  it('does not count a requester comment written before the question', () => {
    const s = state({
      comments: [
        { recordId: 'c0', author: REQUESTER, writtenAt: '2026-03-10T09:30:00Z', mentions: [] },
        { recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:00:00Z', mentions: [REQUESTER] },
      ],
    });
    const awaiting = deriveCandidates(s, tickIsEnough).candidates.find((c) => c.kind === 'awaiting-reply');
    expect(awaiting?.withheld).toBeUndefined();
  });

  it('ends awaiting reply when the request was completed after the question', () => {
    const s = state({
      completion: { completedAt: '2026-03-10T12:00:00Z', completedBy: TECH },
      comments: [{ recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:00:00Z', mentions: [REQUESTER] }],
    });
    const awaiting = deriveCandidates(s, tickIsEnough).candidates.find((c) => c.kind === 'awaiting-reply');
    expect(awaiting?.withheld).toBe('awaiting-reply-ended');
  });

  it('reads a mention of the requester after completion as an ordinary mention', () => {
    const s = state({
      completion: { completedAt: '2026-03-10T10:00:00Z', completedBy: TECH },
      comments: [{ recordId: 'c1', author: TECH, writtenAt: '2026-03-10T11:00:00Z', mentions: [REQUESTER] }],
    });
    expect(kinds(s)).toContain(`mentioned:${REQUESTER}`);
    expect(kinds(s)).not.toContain(`awaiting-reply:${REQUESTER}`);
  });

  it('reads a mention of the requester in the request text, by whoever filed it, as an ordinary mention', () => {
    const s = state({ createdBy: OTHER, requestText: { author: OTHER, mentions: [REQUESTER] } });
    expect(kinds(s)).toEqual([`request-received:${REQUESTER}`, `mentioned:${REQUESTER}`]);
  });

  it('keeps a requester mentioning themselves as a mention, for the self-action rule to drop', () => {
    const s = state({
      comments: [{ recordId: 'c1', author: REQUESTER, writtenAt: '2026-03-10T10:00:00Z', mentions: [REQUESTER] }],
    });
    const mention = deriveCandidates(s, tickIsEnough).candidates.find((c) => c.sourceRecordId === 'c1');
    expect(mention).toMatchObject({ kind: 'mentioned', actor: REQUESTER, recipient: REQUESTER });
  });

  it('keys a completion and an assignment by their time, so a repeat of either is new', () => {
    const s = state({
      completion: { completedAt: '2026-03-11T09:00:00Z', completedBy: TECH },
      assignments: [{ person: OTHER, assignedAt: '2026-03-10T09:30:00Z', assignedBy: TECH }],
    });
    const candidates = deriveCandidates(s, tickIsEnough).candidates;
    expect(candidates.find((c) => c.kind === 'request-completed')?.stateVersion).toBe(
      'completed@2026-03-11T09:00:00Z',
    );
    expect(candidates.find((c) => c.kind === 'assigned')?.stateVersion).toBe('assigned@2026-03-10T09:30:00Z');
  });

  it('keeps the mention key stable when a comment is edited', () => {
    const before = state({
      comments: [{ recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:00:00Z', mentions: [OTHER] }],
    });
    const after = state({
      comments: [{ recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:00:00Z', mentions: [OTHER, OTHER] }],
    });
    expect(deriveCandidates(after, tickIsEnough).candidates).toEqual(deriveCandidates(before, tickIsEnough).candidates);
  });
});

describe('completion evidence rules', () => {
  const ticked = (qaEvidence: RequestState['qaEvidence']) =>
    state({ qaEvidence, completion: { completedAt: '2026-03-11T09:00:00Z', completedBy: TECH } });

  it('by default treats the completion tick as enough', () => {
    const completed = deriveCandidates(ticked('pending'), tickIsEnough).candidates.find(
      (c) => c.kind === 'request-completed',
    );
    expect(completed?.withheld).toBeUndefined();
  });

  it('can require QA evidence, and never treats unknown evidence as fine', () => {
    expect(tickPlusQaWhereApplicable(ticked('approved'))).toBe('satisfied');
    expect(tickPlusQaWhereApplicable(ticked('not-applicable'))).toBe('satisfied');
    expect(tickPlusQaWhereApplicable(ticked('pending'))).toBe('pending');
    expect(tickPlusQaWhereApplicable(ticked('unknown'))).toBe('unknown');
    const completed = deriveCandidates(ticked('unknown'), tickPlusQaWhereApplicable).candidates.find(
      (c) => c.kind === 'request-completed',
    );
    expect(completed?.withheld).toBe('completion-evidence-missing');
  });
});

describe('small rules', () => {
  const system = new Set(['person-9000']);

  it('treats anything this system did as self-inflicted', () => {
    expect(isSelfInflicted({ kind: 'request-received', actor: 'person-9000', recipient: REQUESTER }, system)).toBe(true);
    expect(isSelfInflicted({ kind: 'mentioned', actor: 'person-9000', recipient: OTHER }, system)).toBe(true);
  });

  it('drops a notice to the person who made the change, except the receipt of their own request', () => {
    expect(isSelfInflicted({ kind: 'assigned', actor: TECH, recipient: TECH }, system)).toBe(true);
    expect(isSelfInflicted({ kind: 'request-completed', actor: REQUESTER, recipient: REQUESTER }, system)).toBe(true);
    expect(isSelfInflicted({ kind: 'request-received', actor: REQUESTER, recipient: REQUESTER }, system)).toBe(false);
    expect(isSelfInflicted({ kind: 'assigned', actor: TECH, recipient: OTHER }, system)).toBe(false);
  });

  it('is opt-in: off unless chosen, and never about what happened before the choice', () => {
    expect(optInDecision(null, '2026-03-10T10:00:00Z')).toBe('not-opted-in');
    expect(optInDecision('not a time', '2026-03-10T10:00:00Z')).toBe('not-opted-in');
    expect(optInDecision('2026-03-10T11:00:00Z', '2026-03-10T10:00:00Z')).toBe('before-opt-in');
    expect(optInDecision('2026-03-10T10:00:00Z', '2026-03-10T10:00:00Z')).toBe('eligible');
  });

  it('does not announce what is older than the limit', () => {
    const now = new Date('2026-03-10T12:00:00Z');
    expect(isTooOld('2026-03-10T11:00:00Z', now, 60 * 60 * 1000)).toBe(false);
    expect(isTooOld('2026-03-10T10:59:59Z', now, 60 * 60 * 1000)).toBe(true);
  });
});
