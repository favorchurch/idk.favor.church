// The idk wire contract: the shapes the web client and the service exchange.
//
// Promoted from the gold-stamped prototype (prototype/src/data/types.ts at 3ab4ac1), which is the
// design authority. The service projects its records into these shapes after authorization; a
// field the viewer may not see is absent, never filled with a placeholder. Changes here are made
// by the integration owner and land in both the client and the service in one commit.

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

/** A list item, which may carry one nested list. Two levels is the limit, on purpose. */
export type Item = string | { text: string; items: string[] };

export type CalloutTone = 'note' | 'tip' | 'important' | 'warning';

/** A picture B3 may place. It names an approved asset by id. It never carries an address. */
export interface Figure {
  asset: string;
  /** What the picture shows, for someone who cannot see it. Required. */
  alt: string;
  caption?: string;
  /**
   * Numbered marks on the picture. `x` and `y` are the point being marked, in percent of the
   * picture's width and height. The number stands beside that point, on the side named, in space
   * the picture leaves empty, and a short line joins the two. A mark never covers what it marks.
   */
  marks?: { x: number; y: number; side?: 'e' | 'w'; text: string }[];
}

/**
 * The article component vocabulary: everything B3 may compose an article from. It is a closed
 * list of typed blocks. There is no HTML block, no script block and no embed block, and there
 * never will be: see docs/design/content-rendering.md.
 */
export type Block =
  // Structure. A heading's `id` is its section anchor: given when published, kept when reworded.
  | { t: 'h2'; text: string; id?: string }
  | { t: 'h3'; text: string; id?: string }
  | { t: 'h4'; text: string; id?: string }
  | { t: 'lead'; text: string }
  | { t: 'p'; text: string }
  | { t: 'ul'; items: Item[] }
  | { t: 'ol'; items: Item[] }
  // Emphasis
  | { t: 'answer'; text: string }
  | { t: 'note'; text: string }
  | { t: 'callout'; tone: CalloutTone; title?: string; text: string }
  | { t: 'quote'; text: string; source: number }
  // Doing
  | { t: 'prereqs'; title?: string; items: string[] }
  | { t: 'steps'; items: { title: string; text?: string; figure?: Figure; tip?: string }[] }
  | { t: 'checklist'; id: string; title?: string; items: string[] }
  | { t: 'trouble'; items: { symptom: string; cause: string; fix: string[] }[] }
  | { t: 'request'; kind: RequestKind; text: string }
  // Reference
  | { t: 'facts'; items: { label: string; value: string }[] }
  | { t: 'table'; caption?: string; head: string[]; rows: string[][] }
  | { t: 'compare'; caption?: string; options: string[]; rows: { label: string; values: string[] }[]; pick?: number }
  | { t: 'defs'; items: { term: string; text: string }[] }
  | { t: 'faq'; items: { q: string; a: string }[] }
  | { t: 'timeline'; items: { when: string; title: string; text?: string }[] }
  | { t: 'campus'; standard: string; campuses: { name: string; text: string }[] }
  // Technical
  | { t: 'code'; lang: string; label?: string; text: string }
  | { t: 'params'; items: { name: string; type: string; required?: boolean; text: string }[] }
  // Media and resources
  | ({ t: 'figure' } & Figure)
  | { t: 'gallery'; items: Figure[] }
  | { t: 'links'; title?: string; items: { label: string; href: string; note?: string }[] }
  | { t: 'downloads'; items: { asset: string; name: string; format: string; size: number; note?: string }[] };

export type BlockType = Block['t'];

/** What kind of article this is. It picks the label a reader sees, and nothing about who may read it. */
export type ArticleKind = string;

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
    | 'decided'
    | 'rolled-back';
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

export type RequestKind = 'issue' | 'feature' | 'form' | 'email' | 'app';

export type ViewTier = 'signed-in' | 'leaders' | 'staff' | 'admins';
export type KnowledgeCampus = 'MNL' | 'BNE' | 'SEL';
export type ArticleAuthorship = 'fully-ai' | 'partially-ai' | 'human';
export type VariantState = 'active' | 'inactive' | 'proposed' | 'outdated';
export interface ArticleVariant {
  slug: string;
  title: string;
  kbNumber: number;
  audiences: readonly ViewTier[];
  campuses: readonly KnowledgeCampus[];
}
export interface ArticleSettings {
  audiences: readonly ViewTier[];
  campuses: readonly KnowledgeCampus[];
  authorship: ArticleAuthorship;
  kind: string;
  state: VariantState;
}

export interface Article {
  familyId?: string;
  kbNumber?: number;
  audiences?: readonly ViewTier[];
  campuses?: readonly KnowledgeCampus[];
  authorship?: ArticleAuthorship | null;
  state?: VariantState;
  canEdit?: boolean;
  variants?: readonly ArticleVariant[];
  agentVersion?: { repo: 'favorchurch/favor-skills'; path: string; commit: string };
  /** Opaque. Stars, helpfulness, ticks and reading are keyed by it on the wire. */
  id: string;
  slug: string;
  title: string;
  summary: string;
  /** The section it sits in. Sections have owners. The category comes from data/taxonomy.ts. */
  topic: string;
  /** A subtopic inside the section, when the section has them. */
  sub?: string;
  kind: ArticleKind;
  /** A campus this article is specific to. Absent means it is a central Favor standard. */
  campus?: string;
  visibility: Visibility;
  blocks: Block[];
  sources: Source[];
  /** Editorial provenance: who wrote the text of this version. */
  writtenBy: string;
  version: number;
  /** Who published this version. B3 means it was published without a person. */
  publishedBy: string;
  /**
   * B3 wrote or published this version. The article frame shows the AI line whenever this is true;
   * nothing in the content can remove it.
   */
  aiAuthored: boolean;
  /** The published revision this text is, for writes that must name what the person had in front of them. */
  revisionId?: string;
  updatedAt: string;
  /** Automated verification. Null until B3 has checked this article against its sources. */
  check: Check | null;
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
  /** The text of the version before this one, kept so a bad update can be rolled back. */
  previous?: { version: number; title: string; summary: string; blocks: Block[]; sources: Source[] };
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
  /** The version of the article the writer had in front of them. Absent for a new article. */
  from?: number;
  status: 'draft' | 'checking' | 'published' | 'escalated' | 'returned';
  /** What B3's check said, in words. */
  outcome?: string;
}

/** The exceptional cases. A change to a date or a rule that a source settles is not one: B3 publishes it. */
export type EscalationReason = 'policy' | 'conflict' | 'restricted-source';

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
  /** `from` is the version the proposal was written against, so the owner can be told if the article has moved on. */
  proposal: { title: string; summary: string; blocks: Block[]; sources: Source[]; writtenBy: string; from?: number } | null;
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
  status: 'uploading' | 'processing' | 'ready' | 'error' | 'expired';
  /** ISO date the file is kept until. Files are kept 30 days, then really deleted. */
  keptUntil?: string;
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
  attachments: (Pick<Attachment, 'id' | 'name' | 'size' | 'kind'> & { expired?: boolean })[];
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
  /** A question this person chose to send to B3. The message carries its receipt. */
  gap?: string;
  /** B3 came back about a question that was sent to it. */
  followUp?: string;
  offerRequest?: RequestKind;
  suggestedReply?: string;
  /** This reply started or changed the request, so it carries the request's card. */
  card?: boolean;
  /**
   * The template this reply opened a draft from, set the moment the draft exists. If the reply
   * stops after that, trying again writes the opening again and does not read it as an answer.
   */
  opened?: string;
  failed?: boolean;
  failureCode?: string;
  /** The asker pressed stop. What had arrived is kept. */
  stopped?: boolean;
  streaming?: boolean;
  /**
   * Device protection only: the message as the person's browser sealed it (base64), which the
   * service cannot open. Null until the browser has sealed it. `text` is then empty, except for
   * idk's own fixed notices.
   */
  sealed?: string | null;
  /** A saved answer that may no longer be shown: no text and no sealed copy come with it. */
  withheld?: boolean;
  /**
   * Device protection: a request idk offered to start. It lives only in the person's own sealed
   * copy until they take it; taking it starts the request with standard protection.
   */
  offer?: RequestOffer;
}

export interface RequestOffer {
  templateId: string;
  /** The template's name, as idk's registry has it. */
  label: string;
  fields: Record<string, string>;
  unknowns: { key: string; question: string }[];
}

/**
 * How a conversation's content is kept. `standard`: encrypted by idk's server; Favor staff open it
 * only through a traced, reasoned read the person can see. `device`: sealed in the person's browser
 * with a key from their passkey; Favor cannot open it or recover it.
 */
export type Protection = 'standard' | 'device';

export interface Conversation {
  id: string;
  /** Whose conversation this is. Nobody else can list it, search it or open it. */
  owner: string;
  startedAt: string;
  updatedAt: string;
  /** Empty for a device-protected conversation: its title is in `sealedTitle`. */
  title: string;
  messages: Message[];
  artifact: Artifact | null;
  busy: boolean;
  /** Absent means standard. */
  protection?: Protection;
  /** The passkey a device-protected conversation was sealed with. */
  deviceKeyId?: string;
  /** Device protection only: the title as the browser sealed it (base64), or null. */
  sealedTitle?: string | null;
}

/** A passkey this person turned on for device protection. Only its id leaves the service. */
export interface DeviceKey {
  id: string;
  /** The WebAuthn credential id, base64url, for the browser's own ceremony. */
  credentialId: string;
  createdAt: string;
  lastUsedAt: string | null;
  disabled: boolean;
}

/** One time someone at Favor opened, or tried to open, one of this person's conversations. */
export interface AccessLogEntry {
  id: string;
  conversationId: string;
  at: string;
  reason: string;
  /** `device-locked`: it was device-protected, so nothing could be read. */
  outcome: 'read' | 'device-locked' | 'not-found' | 'pending';
}

export interface PrivacySettings {
  deviceKeys: DeviceKey[];
  accessLog: AccessLogEntry[];
}

/** Something idk may use to suggest an article. PROPOSED: no Rock signal is known to exist yet. */
export interface Signal {
  id: string;
  /** `feature` is what a person uses in Rock. It is off until the person turns it on. */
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
  /**
   * Whether this person found an article useful, for the version they read. B3 is given how many
   * said each, never who. When the article changes, the question is open again.
   */
  useful: Record<string, { value: 'useful' | 'not'; version: number; at: string }>;
  /** Where the person is in each article they opened. Also their reading history. */
  reading: Record<string, { at: string; progress: number; section: string | null; version: number }>;
  historyPaused: boolean;
  /** Suggestions the person said were not useful. */
  dismissed: string[];
  /** Kinds of signal the person switched off. */
  signalsOff: Signal['kind'][];
  /** The campus this person reads guidance for first. Their own choice. Null means none chosen. */
  campus: string | null;
  /** Whether idk may use what this person uses in Rock. Off unless they turn it on. */
  rockUsage: boolean;
  /** Ticks on checklists inside articles: by article, then by checklist id. Yours only. */
  ticks: Record<string, Record<string, number[]>>;
  suggestions: boolean;
  /** Quick-link ids the person chose. Null means the defaults for their role. */
  quickLinks: string[] | null;
}

/** What B3 decided a question it was sent is. */
export type GapTriage = 'knowledge' | 'operational' | 'both' | 'neither';

export type GapStatus = 'received' | 'researching' | 'answered' | 'working' | 'closed' | 'withdrawn';

/**
 * A question idk could not answer, which its asker chose to send to B3. PROPOSED. Nothing in it
 * was shared until the person read exactly what would go and confirmed. It belongs to the person
 * who sent it: only they, and B3, can open it.
 */
export interface Gap {
  id: string;
  owner: string;
  conversationId: string;
  sentAt: string;
  /** The question as it was sent. */
  question: string;
  /** What was shared: a summary the person could edit, or the conversation as it stood. */
  shared: 'summary' | 'conversation';
  summary: string;
  /** How many messages went, when the conversation was shared. */
  messages: number;
  /** Names of the files the person chose to include. Empty unless they ticked them. */
  files: string[];
  status: GapStatus;
  triage: GapTriage | null;
  /** What B3 said back, in words. */
  outcome?: string;
  /** The article B3 wrote or improved because of it. */
  article?: string;
  /** A work item B3 opened under its own name. It is not a request from the asker. */
  workItem?: { reference: string; title: string; openedAt: string };
  /** B3 told the founder about it in Google Chat. Exceptional, and said so. */
  toldFounder?: boolean;
  /** What came of it, once B3 says: answered, not enough evidence yet, or closed. */
  resolution?: GapResolution;
  /** When B3 expects to come back to it, if B3 chose to say. */
  expectedBy?: string;
  /** One sentence on what was shared, as the service words it. */
  sharedDescription?: string;
  /**
   * Whether B3 still keeps what was shared, and what that means. Deleting the conversation never
   * takes a sent question back; the note says so.
   */
  retention?: { kept: boolean; note: string };
  updatedAt: string;
}

/** How B3 resolved a question it was sent. */
export type GapResolution = 'resolved' | 'insufficient-evidence' | 'closed';
