import type { Conversation, LibraryEntry, Message, Preferences } from '../../domain/idk/personal.js';

export interface PersonalStore {
  /** Ownership is a mandatory storage predicate, including on message joins and search. */
  getConversation(ownerId: string, id: string): Promise<Conversation | null>;
  messages(ownerId: string, conversationId: string): Promise<readonly Message[]>;
  /** Explicit selection only; excludes extracted attachment content and hidden tool state. */
  selectedMessages(ownerId: string, conversationId: string, ids: readonly string[]): Promise<readonly Message[]>;
  searchConversations(ownerId: string, query: string, limit: number): Promise<readonly Conversation[]>;
  library(ownerId: string): Promise<readonly LibraryEntry[]>;
  preferences(ownerId: string): Promise<Preferences | null>;
}

/** Future optional, separately approved capability. No producer or telemetry collector in the scaffold. */
export interface PersonalizationSignals {
  forOptedInPerson(ownerId: string): Promise<readonly { readonly articleId: string; readonly reasonCode: string }[]>;
}
