// The shapes the pages read. Each is built from contract types. What the service actually sends is
// in ./wire.ts, which turns every answer into one of these; client.ts never hands a page a wire
// shape. Reconciled with the service on 2026-12-10 (web/FIDELITY.md, "The API, reconciled").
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
  RequestOffer,
  Revision,
  Signal,
  Step,
  ViewTier,
} from '@contract/idk';

/** Mirrors src/ports/idk/request-context.ts. */
export type Capability =
  | 'read-signed-in'
  | 'read-leaders'
  | 'read-staff'
  | 'read-admins'
  | 'ask'
  | 'request'
  | 'contribute'
  | 'endorse'
  | 'decide-escalation'
  | 'operate';
export type Audience = ViewTier;

/** GET /v1/me. Sections the person owns come from the tree, which marks only the reader's own. */
export interface MeResponse {
  person: { id: string; name: string; first: string; role: string };
  capabilities: Capability[];
  audiences: Audience[];
  viewRoles?: Record<ViewTier, readonly string[]>;
  basecampAvailable?: boolean;
  basecampFiling?: boolean;
  favorSkillsUrl?: string;
  /** idk can be read from the person's own assistant, so the sidebar offers to connect one. */
  connectAi?: boolean;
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
export type ArticleSummary = Omit<Article, 'blocks' | 'sources' | 'history' | 'previous' | 'keywords' | 'answer' | 'related' | 'startsRequest' | 'revisionId'> & {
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
  canonicalSlug: string;
  /** Section anchors as published. */
  anchors?: { id: string; level?: number; text?: string }[];
  people?: PersonRef[];
  category?: string;
  /** The replacement's slug, when this article was superseded. */
  replacedBy?: string;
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
  /** Section ids the reader owns. Nobody else's ownership is said. */
  owned?: string[];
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

/** GET /v1/me/knowledge, keyed by canonical slug. Sent questions come from GET /v1/me/gaps. */
export interface MyKnowledgeResponse {
  stars: string[];
  reading: Personal['reading'];
  /** By slug, then checklist id. */
  ticks: Personal['ticks'];
  useful: Personal['useful'];
  contributions: Contribution[];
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
  /** The state of its request, for the list's one-word label. */
  requestState?: Artifact['state'];
};
export interface ConversationsResponse {
  conversations: ConversationItem[];
}

/** DELETE /v1/conversations/:id */
export interface DeleteConversationResponse {
  /** Questions already sent to B3 from it. Deleting does not take them back. */
  sentQuestions: number;
  /** The service's own words about that. */
  note: string;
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
  reconnect?: boolean;
  /** The Basecamp account requests file as. */
  account?: string;
  /** Set when connecting is not offered here at all, in the service's words. */
  unavailable?: string;
}

/** POST /v1/conversations/:id/gaps/preview: exactly what would be sent, and its digest. */
export interface GapPreview {
  digest: string;
  from: string;
  shared: Gap['shared'];
  summary?: string;
  messages?: Pick<Message, 'from' | 'text'>[];
  files: Pick<Attachment, 'id' | 'name' | 'size'>[];
  /** One sentence on what would be shared, as the service words it. */
  sharedDescription?: string;
}

/** GET /v1/b3/activity?after= */
export interface ActivityResponse {
  cursor: string;
  events: { articleId: string; slug?: string; sequence: number; kind: ActivityKind; expiresAt: number }[];
}

/** An escalation, with what a decision must name: the revision the decider had in front of them. */
export type StewardEscalation = Escalation & { articleId: string; currentRevisionId: string | null; currentVersion: number };

/** POST /v1/knowledge/escalations/:id/decide */
export interface DecideBody {
  choice: 'publish' | 'keep';
  note?: string;
  /** The published revision the decider had in front of them. */
  sawRevisionId: string;
}

/** GET /v1/own-agent: bring your own AI. The prompt is for the person's own model, never Favor's. */
export interface OwnAgent {
  version: string;
  prompt: string;
  sha256: string;
  notice: string;
  templates: { id: string; label: string; version: string; requestKind: string | null }[];
}

/** One question in the operator's view (GET /v1/admin/gaps). Never the asker's name or conversation. */
export interface AdminGap {
  id: string;
  status: Gap['status'];
  resolution: 'resolved' | 'insufficient-evidence' | 'closed' | null;
  triage: Gap['triage'];
  /** False once the asker took it back, or B3 closed it: then nothing they shared is shown. */
  kept: boolean;
  sentAt: string;
  updatedAt: string;
  expectedBy: string | null;
  answers: number;
  shared: {
    kind: Gap['shared'];
    summary: string;
    messages: { from: 'you' | 'idk'; text: string }[];
    files: { name: string; size: number; kind: 'image' | 'file' }[];
  } | null;
}
export interface AdminAnswer {
  id: string;
  mine: boolean;
  body: string;
  links: string[];
  createdAt: string;
}

/** The turn stream (POST .../turns, .../retry). One JSON object per event's data. */
export type TurnEvent =
  | { event: 'message'; data: { youId: string; replyId: string; attachments?: Attachment[] } }
  | { event: 'delta'; data: { replyId: string; text: string } }
  | { event: 'step'; data: { replyId: string; step: Step; kind?: ActivityKind } }
  | { event: 'artifact'; data: { replyId: string; artifact: Artifact } }
  | { event: 'offer'; data: { replyId: string; offer: RequestOffer } }
  | { event: 'sources'; data: { replyId: string; sources: string[]; help?: string[] } }
  | { event: 'done'; data: { replyId: string; status: 'complete' | 'stopped' | 'failed' | 'streaming'; uncertain?: boolean } }
  | { event: 'error'; data: { replyId?: string; error: string; message?: string; reason?: 'budget' | 'provider' | 'paused'; resetsAt?: string } };

export type { Escalation };

/**
 * GET /v1/admin/model (and what each change answers with). `operate` only. There is no field for
 * the key, or any part of it: the service never sends one back.
 */
export interface UsageReading {
  percent: number | null;
  resetsAt: string;
  updatedAt: string | null;
}
export interface OperatorUsage extends UsageReading {
  source: 'admin' | 'ledger';
  spentUsd: number | null;
  limitUsd: number;
  failed: boolean;
  settings: { limitUsd: number; resetDay: number; resetHour: number; resetMinute: number };
}
export interface ModelSettings {
  credential: { set: boolean; setAt: string | null; setBy: string | null };
  adminCredential: { set: boolean; setAt: string | null; setBy: string | null };
  providerExhausted: boolean;
  /** Live answers are on: the stored key is used and idk answers with the model. */
  live: boolean;
  /** idk stopped itself (its spend latch). No turn is answered until an operator turns live answers on again. */
  stopped: { reason: string; since: string } | null;
  /** False where the deployment is set to answer with the mock: live answers cannot be turned on there. */
  available: boolean;
  budget: { limitUsd: number; spentUsd: number; resetsOn: string };
  model: string;
  effort: string;
}
