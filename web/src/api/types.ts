// Response shapes the client ASSUMES for routes in docs/architecture/idk-api.md whose bodies the
// wire contract (src/contract/idk.ts) does not define yet. Each is built from contract types. When a
// backend lane settles one, it moves into the contract and is deleted here. Listed for the backend
// lanes in web/FIDELITY.md, "API assumptions".
import type {
  ActivityKind,
  Article,
  Artifact,
  Attachment,
  Contribution,
  Conversation,
  Escalation,
  Gap,
  Message,
  Personal,
  Revision,
  Signal,
  Step,
} from '@contract/idk';

/** Mirrors src/ports/idk/request-context.ts. */
export type Capability =
  | 'read-signed-in'
  | 'read-leaders'
  | 'read-staff'
  | 'ask'
  | 'request'
  | 'contribute'
  | 'endorse'
  | 'decide-escalation'
  | 'operate';
export type Audience = 'signed-in' | 'leaders' | 'staff';

/** GET /v1/me. `owns` (sections the person owns) is an assumption: the route map names only the first three keys. */
export interface MeResponse {
  person: { id: string; name: string; first: string; role: string };
  capabilities: Capability[];
  audiences: Audience[];
  owns?: string[];
}

/** Someone named on an article, a history line or a stamp. Only a name and whether it is B3. */
export interface PersonRef {
  id: string;
  name: string;
  role?: string;
  isBot?: boolean;
  /** B3's operational account, shown where an account is the honest answer. */
  account?: string;
}

/** A readable article in a list. Everything an Article has, minus its text and history. */
export type ArticleSummary = Omit<Article, 'blocks' | 'sources' | 'history' | 'previous' | 'keywords' | 'answer' | 'related' | 'startsRequest'> & {
  /** Opaque. Used for stars, helpfulness, ticks and reading. */
  id: string;
  /** When version 1 was published, for the "New" tag. */
  firstPublishedAt?: string;
};

/** GET /v1/knowledge/index */
export interface IndexResponse {
  articles: ArticleSummary[];
  people?: PersonRef[];
}

/** GET /v1/knowledge/articles/:slug */
export type ArticleResponse = Article & {
  id: string;
  canonicalSlug: string;
  /** Section anchors as published, and old anchors that now point at them. */
  anchors?: { id: string; aliases?: string[] }[];
  people?: PersonRef[];
};

export interface TreeSection {
  name: string;
  slug: string;
  blurb: string;
  subs: { id: string; name: string; count?: number }[];
  count?: number;
  owners?: PersonRef[];
}
export interface TreeCategory {
  id: string;
  name: string;
  blurb: string;
  sections: TreeSection[];
  count?: number;
}
/** GET /v1/knowledge/tree. Empty nodes are absent. */
export interface TreeResponse {
  categories: TreeCategory[];
  campuses: string[];
}

/** GET /v1/knowledge/paths. Items are readable article slugs, in order. */
export interface PathsResponse {
  paths: { id: string; name: string; blurb: string; slugs: string[] }[];
}

/** One line of GET /v1/knowledge/changes. `by` is null where a reader's identity is not the viewer's to see. */
export interface ChangeEntry {
  slug: string;
  entry: Omit<Revision, 'by'> & { by: string | null };
}
export interface ChangesResponse {
  changes: ChangeEntry[];
  people?: PersonRef[];
  before?: string | null;
}

/** GET /v1/knowledge/search */
export interface SearchResponse {
  hits: ArticleSummary[];
}

/** GET /v1/me/knowledge, keyed by article id (opaque). */
export interface MyKnowledgeResponse {
  stars: string[];
  reading: Personal['reading'];
  ticks: Personal['ticks'];
  useful: Personal['useful'];
  contributions: Contribution[];
  gaps: Gap[];
  /** The person's own signals, if any are on. Absent means none. */
  signals?: Signal[];
}

/** GET and PATCH /v1/me/preferences */
export interface Preferences {
  campus: string | null;
  historyPaused: boolean;
  suggestions: boolean;
  rockUsage: boolean;
  quickLinks: string[] | null;
  dismissed?: string[];
  signalsOff?: Signal['kind'][];
}

/** A conversation in the sidebar list. Messages are read when it is opened. */
export type ConversationItem = Omit<Conversation, 'messages' | 'busy'> & {
  files?: { kept: number; expired: number };
};
export interface ConversationsResponse {
  conversations: ConversationItem[];
}

/** DELETE /v1/conversations/:id */
export interface DeleteConversationResponse {
  /** Questions already sent to B3 are not taken back. */
  gapsKept?: number;
}

/** POST /v1/attachments */
export interface Reservation {
  id: string;
  uploadUrl: string;
  keptUntil: string;
}
/** PUT /v1/attachments/:id/content, or the direct upload */
export type Uploaded = Pick<Attachment, 'id' | 'status'> & { error?: string; keptUntil?: string };

/** POST /v1/conversations/:id/request/confirm: what will be filed, from the server. */
export interface Confirmation {
  revision: number;
  fingerprint: string;
  destination: Artifact['destination'];
  actingAs: Artifact['actingAs'];
  files: Pick<Attachment, 'id' | 'name' | 'size' | 'kind'>[];
}

/** POST /v1/conversations/:id/request/submit and GET .../request/status */
export interface FilingResult {
  artifact: Artifact;
  /** `uncertain` means the service could not tell whether Basecamp has it. Check status before anything else. */
  outcome: 'filed' | 'uncertain' | 'refused';
}

/** GET /v1/connections/basecamp */
export interface BasecampConnection {
  connected: boolean;
}

/** POST /v1/conversations/:id/gaps/preview: exactly what would be sent, and its digest. */
export interface GapPreview {
  digest: string;
  from: string;
  shared: Gap['shared'];
  summary?: string;
  messages?: Pick<Message, 'from' | 'text'>[];
  files: Pick<Attachment, 'id' | 'name' | 'size'>[];
}

/** GET /v1/b3/activity?after= */
export interface ActivityResponse {
  cursor: string;
  events: { articleId: string; slug?: string; sequence: number; kind: ActivityKind; expiresAt: number }[];
}

/** POST /v1/knowledge/escalations/:id/decide */
export interface DecideBody {
  choice: 'publish' | 'keep';
  note: string;
  stamp: boolean;
  /** The version the decider had in front of them. */
  seenVersion: number | null;
}

/** The turn stream (POST .../turns, .../retry). One JSON object per event's data. */
export type TurnEvent =
  | { event: 'message'; data: { youId: string; replyId: string; attachments?: Attachment[] } }
  | { event: 'delta'; data: { replyId: string; text: string } }
  | { event: 'step'; data: { replyId: string; step: Step; kind?: ActivityKind } }
  | { event: 'artifact'; data: { replyId: string; artifact: Artifact } }
  | { event: 'sources'; data: { replyId: string; sources: string[]; help?: string[] } }
  | { event: 'done'; data: { replyId: string; message: Message; artifact?: Artifact | null } }
  | { event: 'error'; data: { replyId?: string; error: string; message?: string } };

export type { Escalation };
