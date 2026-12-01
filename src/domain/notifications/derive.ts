import type { NotificationKind } from '../notification.js';
import type { RequestState } from './request-state.js';
import {
  awaitingReplyHasEnded,
  classifyRequesterMention,
  type CompletionEvidenceRule,
} from './rules.js';

/**
 * Something one person might be told, derived from a fresh read alone.
 * Whether it is actually sent is decided later in the pipeline.
 */
export interface CandidateNotice {
  readonly kind: NotificationKind;
  readonly recipient: string;
  /** Who caused it: the comment's author, the assigner, the completer, the creator. */
  readonly actor: string;
  /** The record that carried the change: the comment for a mention in a comment, otherwise the request. */
  readonly sourceRecordId: string;
  /** Stable for the same change, new for a new one (a re-completion, a re-assignment). */
  readonly stateVersion: string;
  /** When the change happened, as the provider recorded it. */
  readonly occurredAt: string;
  /** Set when the read itself shows this notice must not go out. */
  readonly withheld?: 'awaiting-reply-ended' | 'completion-evidence-missing';
}

export interface Derivation {
  readonly candidates: readonly CandidateNotice[];
  /** Notices meant for the requester that cannot be addressed because the requester is unknown. */
  readonly requesterUnknown: readonly NotificationKind[];
}

/** Within one mention, a stable value that an edit to the text does not change. */
const MENTION_STATE_VERSION = 'mention';

const unique = (people: readonly string[]): string[] => [...new Set(people)];

/**
 * Work out every notice the current state of a request could justify. The
 * same read always yields the same candidates, which is what lets a webhook
 * and a sweep for the same change agree on one notice.
 */
export function deriveCandidates(state: RequestState, completionEvidence: CompletionEvidenceRule): Derivation {
  const candidates: CandidateNotice[] = [];
  const requesterUnknown: NotificationKind[] = [];
  const requestRecordId = state.ref.recordId;

  // Received: the request exists, so its requester is told it arrived.
  if (state.requester === null) {
    requesterUnknown.push('request-received');
  } else {
    candidates.push({
      kind: 'request-received',
      recipient: state.requester,
      actor: state.createdBy,
      sourceRecordId: requestRecordId,
      stateVersion: 'received',
      occurredAt: state.createdAt,
    });
  }

  // Assigned: each current assignee, keyed by when they were assigned, so a
  // removal and a later re-assignment is a new notice.
  for (const assignment of state.assignments) {
    candidates.push({
      kind: 'assigned',
      recipient: assignment.person,
      actor: assignment.assignedBy,
      sourceRecordId: requestRecordId,
      stateVersion: `assigned@${assignment.assignedAt}`,
      occurredAt: assignment.assignedAt,
    });
  }

  // Mentioned and awaiting reply: one candidate per person per carrying record.
  const carriers = [
    {
      recordId: requestRecordId,
      isRequestText: true,
      author: state.requestText.author,
      writtenAt: state.createdAt,
      mentions: state.requestText.mentions,
      comment: null,
    },
    ...state.comments.map((comment) => ({
      recordId: comment.recordId,
      isRequestText: false,
      author: comment.author,
      writtenAt: comment.writtenAt,
      mentions: comment.mentions,
      comment,
    })),
  ];
  for (const carrier of carriers) {
    for (const person of unique(carrier.mentions)) {
      const base = {
        recipient: person,
        actor: carrier.author,
        sourceRecordId: carrier.recordId,
        stateVersion: MENTION_STATE_VERSION,
        occurredAt: carrier.writtenAt,
      };
      const isRequesterMentionedBySomeoneElse =
        state.requester !== null && person === state.requester && carrier.author !== state.requester;
      if (
        isRequesterMentionedBySomeoneElse &&
        carrier.comment !== null &&
        classifyRequesterMention(state, carrier) === 'awaiting-reply'
      ) {
        candidates.push({
          ...base,
          kind: 'awaiting-reply',
          ...(awaitingReplyHasEnded(state, carrier.comment) ? { withheld: 'awaiting-reply-ended' as const } : {}),
        });
      } else {
        candidates.push({ ...base, kind: 'mentioned' });
      }
    }
  }

  // Completed: the tick as it stands now, keyed by its time, so a reopen and a
  // later tick is a new completion and notifies again.
  if (state.completion !== null) {
    if (state.requester === null) {
      requesterUnknown.push('request-completed');
    } else {
      const evidence = completionEvidence(state);
      candidates.push({
        kind: 'request-completed',
        recipient: state.requester,
        actor: state.completion.completedBy,
        sourceRecordId: requestRecordId,
        stateVersion: `completed@${state.completion.completedAt}`,
        occurredAt: state.completion.completedAt,
        ...(evidence === 'satisfied' ? {} : { withheld: 'completion-evidence-missing' as const }),
      });
    }
  }

  return { candidates, requesterUnknown };
}
