import type { RevisionKey } from './knowledge.js';

export interface Conversation {
  readonly id: string;
  readonly ownerId: string;
  readonly title: string;
  readonly updatedAt: number;
}

interface MessageBody {
  readonly id: string;
  readonly conversationId: string;
  readonly text: string;
  readonly at: number;
}

export type ReplyProvenance =
  | { readonly kind: 'independent' }
  | { readonly kind: 'knowledge'; readonly revisions: readonly RevisionKey[] };

export type Message = MessageBody & (
  | { readonly role: 'person' }
  | { readonly role: 'assistant'; readonly provenance: ReplyProvenance }
);

export interface Preferences {
  readonly rockUsagePersonalization: boolean;
}

export const defaultPreferences: Preferences = Object.freeze({ rockUsagePersonalization: false });

/** IDs only: resolve article and section labels through the current knowledge read boundary. */
export type LibraryEntry =
  | { readonly kind: 'star'; readonly articleId: string }
  | { readonly kind: 'bookmark'; readonly articleId: string; readonly sectionId: string }
  | { readonly kind: 'reading'; readonly articleId: string; readonly at: number; readonly sectionId: string | null }
  | { readonly kind: 'contribution'; readonly articleId: string; readonly revisionId: string; readonly at: number };
