// Shapes for the prototype's mock data. Nothing here is a production schema.
// docs/handovers/2026-12-10-idk-personal-redesign-handover.md says which parts are proposals.

/** Who may see an article. Proposed tiers; Rock Security decides the real mapping. */
export type Visibility = 'signed-in' | 'leaders' | 'staff';

export type Tier = 'anonymous' | 'member' | 'leader' | 'staff';

export interface Person {
  id: string;
  name: string;
  /** What idk calls you. */
  first: string;
  /** How the person is described in the account menu and bylines. */
  role: string;
  tier: Tier;
  /** Request access. A separate grant from seeing knowledge. */
  idkRock: boolean;
  /** Contribution permission: may write and correct articles. */
  canWrite: boolean;
  /** Sections this person owns. An owner may stamp there, and decides what B3 escalates there. */
  owns: string[];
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
  /** ISO date the article was last checked against this source. */
  checked: string;
}

/** One line of an article's version history. */
export interface Revision {
  version: number;
  at: string;
  by: string;
  action:
    | 'published'
    | 'updated'
    | 'corrected'
    | 'checked'
    | 'stamped'
    | 'stamp-withdrawn'
    | 'flagged'
    | 'escalated'
    | 'decided';
  note: string;
}

/** A person's endorsement of one version. Optional, and never a condition of publishing. */
export interface Stamp {
  by: string;
  at: string;
  version: number;
}

/** The last automatic check of an article against its sources. */
export interface Check {
  at: string;
  result: 'match' | 'changed' | 'unreachable';
}

/** Something B3 is doing about an article right now, or the reason it stopped. */
export interface Watch {
  state: 'checking' | 'escalated';
  reason: string;
}

export interface QuickLink {
  id: string;
  label: string;
  href: string;
  /** External links open in a new tab and say so. */
  external?: boolean;
  note?: string;
}

export type RequestKind = 'issue' | 'form' | 'email';

export interface Article {
  slug: string;
  title: string;
  summary: string;
  topic: string;
  visibility: Visibility;
  blocks: Block[];
  sources: Source[];
  /** Editorial provenance: who wrote the text of this version. */
  writtenBy: string;
  version: number;
  /** Who published this version. B3 means it was published without a person. */
  publishedBy: string;
  updatedAt: string;
  /** Automated verification. */
  check: Check;
  /** Human endorsement. It names the version it was given to, which may not be this one. */
  stamp: Stamp | null;
  watch: Watch | null;
  related: string[];
  history: Revision[];
  /** Words the scripted answerer matches on. */
  keywords: string[];
  /** The short answer idk gives in conversation when this article matches. */
  answer: string;
  /** Offer to start this kind of request after answering from this article. */
  startsRequest?: RequestKind;
}

/** A reader's note that an article looks wrong. It goes to B3, and to the section's owner if B3 escalates. */
export interface Flag {
  id: string;
  slug: string;
  by: string;
  at: string;
  note: string;
  status: 'open' | 'resolved';
}

/** A writer's own work on an article. Only its author can list it. */
export interface Contribution {
  id: string;
  slug: string;
  by: string;
  at: string;
  note: string;
  title: string;
  summary: string;
  blocks: Block[];
  sources: Source[];
  visibility: Visibility;
  topic: string;
  isNew?: boolean;
  status: 'draft' | 'checking' | 'published' | 'escalated' | 'returned';
  /** What B3's check said, in words. */
  outcome?: string;
}

export type EscalationReason = 'policy' | 'conflict' | 'restricted-source' | 'consequential';

/** A decision B3 will not make alone. It goes to the owner of the section. */
export interface Escalation {
  id: string;
  slug: string;
  topic: string;
  visibility: Visibility;
  raisedAt: string;
  reason: EscalationReason;
  /** What B3 was going to do. */
  summary: string;
  /** Why it stopped. */
  why: string;
  evidence: { source: string; kind: Source['kind']; says: string }[];
  proposal: { title: string; summary: string; blocks: Block[]; sources: Source[]; writtenBy: string } | null;
  contributionId?: string;
  isNew?: boolean;
  status: 'open' | 'decided';
  decision?: { by: string; at: string; choice: 'publish' | 'keep'; note: string };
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
  /** An article that helps with this field. Shown only if the requester may read it. */
  help?: string;
}

/** A file a person added to a message. PROPOSED: the wire contract in PR #43 has no attachments yet. */
export interface Attachment {
  id: string;
  name: string;
  size: number;
  kind: 'image' | 'file';
  type: string;
  status: 'uploading' | 'processing' | 'ready' | 'error';
  /** 0 to 1 while uploading. */
  progress: number;
  error?: string;
  /** A local preview address. Lives in this tab only and is never stored. */
  preview?: string;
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
  /** Files that go to Basecamp with the request, and only when it is confirmed. */
  attachments: Pick<Attachment, 'id' | 'name' | 'size' | 'kind'>[];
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
  from: 'you' | 'idk';
  text: string;
  attachments?: Attachment[];
  steps?: Step[];
  /** Articles the answer came from. Only ever ones the asker may see. */
  sources?: string[];
  /** Articles that help with the request in hand. Same rule. */
  help?: string[];
  scope?: 'other_team' | 'unrelated';
  uncertain?: boolean;
  offerRequest?: RequestKind;
  suggestedReply?: string;
  /** This reply started or changed the request, so it carries the request's card. */
  card?: boolean;
  failed?: boolean;
  /** The asker pressed stop. What had arrived is kept. */
  stopped?: boolean;
  streaming?: boolean;
}

export interface Conversation {
  id: string;
  /** Whose conversation this is. Nobody else can list it, search it or open it. */
  owner: string;
  startedAt: string;
  updatedAt: string;
  title: string;
  messages: Message[];
  artifact: Artifact | null;
  busy: boolean;
}

/** Something idk may use to suggest an article. PROPOSED: no Rock signal is known to exist yet. */
export interface Signal {
  id: string;
  kind: 'role' | 'tenure' | 'feature' | 'requests';
  /** Said to the person, about the person: "You captain a check-in team". */
  label: string;
  /** Where it comes from, in plain words. */
  source: string;
  suggests: string[];
}

/** One person's own corner. Nobody else can read any of it. */
export interface Personal {
  stars: string[];
  bookmarks: { slug: string; section: string; at: string }[];
  /** Where the person is in each article they opened. Also their reading history. */
  reading: Record<string, { at: string; progress: number; section: string | null; version: number }>;
  historyPaused: boolean;
  /** Suggestions the person said were not useful. */
  dismissed: string[];
  /** Kinds of signal the person switched off. */
  signalsOff: Signal['kind'][];
  suggestions: boolean;
  /** Quick-link ids the person chose. Null means the defaults for their role. */
  quickLinks: string[] | null;
}
