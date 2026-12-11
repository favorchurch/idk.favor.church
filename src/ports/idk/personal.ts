import type { RevisionKey } from '../../domain/idk/knowledge.js';
import type { Conversation, LibraryEntry, Message, Preferences } from '../../domain/idk/personal.js';
import type { Person } from './access.js';

export interface PersonalStore {
  /** Ownership is a mandatory storage predicate, including on message joins and search. */
  getConversation(ownerId: string, id: string): Promise<Conversation | null>;
  messages(ownerId: string, conversationId: string): Promise<readonly Message[]>;
  /** Explicit selection only; excludes assistant replies, extracted attachment content and hidden tool state. */
  selectedMessages(ownerId: string, conversationId: string, ids: readonly string[]): Promise<readonly Message[]>;
  /** Title-only initial search: titles come from the person or a fixed label, never grounded replies.
   * Do not search, rank, count or derive snippets from message text in this adapter. */
  searchConversationTitles(ownerId: string, query: string, limit: number): Promise<readonly Conversation[]>;
  library(ownerId: string): Promise<readonly LibraryEntry[]>;
  preferences(ownerId: string): Promise<Preferences | null>;
}

export interface SavedReplyAuthority {
  /** All exact published knowledge dependencies must still be visible. An inaccessible, replaced,
   * deprecated, missing or unknown revision denies; do not load the article body for this check. */
  mayReadDependencies(actor: Person, keys: readonly RevisionKey[]): Promise<boolean>;
}

/** Future optional, separately approved capability. No producer or telemetry collector in the scaffold. */
export interface PersonalizationSignals {
  forOptedInPerson(ownerId: string): Promise<readonly { readonly articleId: string; readonly reasonCode: string }[]>;
}
