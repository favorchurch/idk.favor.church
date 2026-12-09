// Shapes for the prototype's mock data. Nothing here is a production schema;
// docs/design/engineering-handover.md says which parts are proposals.

/** Who may see an article. Proposed tiers; Rock Security decides the real mapping. */
export type Visibility = 'signed-in' | 'leaders' | 'staff';

export type Tier = 'anonymous' | 'member' | 'leader' | 'staff';

export interface Person {
  id: string;
  name: string;
  /** How the person is described in the account menu and bylines. */
  role: string;
  tier: Tier;
  /** IDK Rock access. A separate grant from seeing knowledge. */
  idkRock: boolean;
  /** Three separate permissions: seeing, editing, publishing. */
  canEdit: boolean;
  canPublish: boolean;
  isBot?: boolean;
  account?: string;
}

export type Block =
  | { t: 'h2'; text: string }
  | { t: 'p'; text: string }
  | { t: 'ul'; items: string[] }
  | { t: 'ol'; items: string[] }
  | { t: 'note'; text: string }
  | { t: 'table'; head: string[]; rows: string[][] };

export interface Source {
  title: string;
  kind: 'Basecamp' | 'Decision record' | 'Rock' | 'A person' | 'Guidelines';
  /** ISO date a person last checked the article against this source. */
  checked: string;
}

export interface Revision {
  at: string;
  by: string;
  action: 'drafted' | 'corrected' | 'published' | 'flagged';
  note: string;
}

export interface QuickLink {
  label: string;
  href: string;
  /** External links open in a new tab and say so. */
  external?: boolean;
  note?: string;
}

export interface Article {
  slug: string;
  title: string;
  summary: string;
  topic: string;
  visibility: Visibility;
  blocks: Block[];
  sources: Source[];
  draftedBy: string;
  reviewedBy: string;
  reviewedAt: string;
  updatedAt: string;
  related: string[];
  quickLinks: QuickLink[];
  history: Revision[];
  /** Words the scripted answerer matches on. */
  keywords: string[];
  /** The short answer B3 gives in conversation when this article matches. */
  answer: string;
  /** Offer to start a request after answering from this article. */
  startsRequest?: boolean;
}

export interface Flag {
  id: string;
  slug: string;
  by: string;
  at: string;
  note: string;
  status: 'open' | 'resolved';
}

export interface Change {
  id: string;
  slug: string;
  by: string;
  at: string;
  note: string;
  title: string;
  summary: string;
  blocks: Block[];
  sources: Source[];
  status: 'waiting' | 'published' | 'sent-back';
  reviewNote?: string;
  /** A new article nobody can read until a person publishes it. */
  isNew?: boolean;
  visibility: Visibility;
  topic: string;
}

/** Mirrors AskRockArtifactSchema in docs/architecture/ask-rock-wire-contract.md (PR #43). */
export type ArtifactState =
  | 'drafting'
  | 'needs_information'
  | 'ready_for_review'
  | 'submitting'
  | 'submitted'
  | 'action_required';

export interface ArtifactField {
  key: string;
  label: string;
  kind: 'text' | 'longtext' | 'link' | 'choice';
  value: string;
  required: boolean;
  editable: boolean;
  provenance: 'requester-stated' | 'model-suggested' | 'derived-by-rule' | null;
  hint?: string;
  choices?: string[];
}

export interface Artifact {
  draftId: string;
  revision: number;
  state: ArtifactState;
  template: { id: string; label: string };
  title: string;
  destination: { provider: 'basecamp'; project: string; list: string; verified: boolean };
  actingAs: { displayName: string };
  fields: ArtifactField[];
  problem: { message: string; action: 'reconnect' | 'check_status' | 'retry' | 'none' } | null;
  receipt: { reference: string; filedAt: string } | null;
}

export type ActivityKind =
  | 'drafting'
  | 'revising'
  | 'researching'
  | 'reading'
  | 'reasoning'
  | 'verifying'
  | 'published'
  | 'uncertain'
  | 'idle';

export interface Step {
  id: string;
  label: string;
  status: 'running' | 'done' | 'failed';
}

export interface Message {
  id: string;
  from: 'you' | 'b3';
  text: string;
  steps?: Step[];
  /** Articles the answer came from. Only ever ones the viewer may see. */
  sources?: string[];
  scope?: 'other_team' | 'unrelated';
  uncertain?: boolean;
  offerRequest?: boolean;
  suggestedReply?: string;
  failed?: boolean;
  streaming?: boolean;
}

export interface Conversation {
  id: string;
  /** Whose conversation this is. Nobody else can list it or open it. */
  owner: string;
  startedAt: string;
  title: string;
  messages: Message[];
  artifact: Artifact | null;
  busy: boolean;
}
