// What the service really sends and takes (src/service/idk/**, reconciled 2026-12-10), and the
// one place it is turned into the shapes the pages read (./types.ts). Pages never see a wire shape:
// client.ts calls a `from*` function on every answer. When the service changes a shape, this file
// and its tests change, and nothing else should have to.
import type {
  ActivityKind,
  Article,
  ArticleKind,
  Artifact,
  Attachment,
  Block,
  Contribution,
  Conversation,
  Escalation,
  EscalationReason,
  Gap,
  Personal,
  RequestOffer,
  Revision,
  Signal,
  Source,
  Visibility,
} from '@contract/idk';
import type {
  ActivityResponse,
  ArticleResponse,
  ArticleSummary,
  BasecampConnection,
  ChangesResponse,
  Confirmation,
  ConversationItem,
  FilingResult,
  GapPreview,
  MyKnowledgeResponse,
  PathsResponse,
  PersonRef,
  StewardEscalation,
  TreeResponse,
  TurnEvent,
} from './types';

// ----- Knowledge -----

/** src/service/idk/knowledge/types.ts ArticleSummary */
export interface WireSummary {
  id: string;
  slug: string;
  title: string;
  summary: string;
  kind: ArticleKind;
  campus?: string;
  visibility: Visibility;
  category?: string;
  /** The section's node id. */
  topic?: string;
  sub?: string;
  version: number;
  updatedAt: string;
  firstPublishedAt: string | null;
  aiAuthored: boolean;
  familyId?: string;
  kbNumber?: number;
  campuses?: Article['campuses'];
  audiences?: Article['audiences'];
  state?: Article['state'];
  authorship?: Article['authorship'];
  canEdit?: boolean;
}

export interface WireTreeNode {
  id: string;
  kind: 'category' | 'section' | 'subtopic';
  name: string;
  summary: string;
  count: number;
  /** Only ever about the reader: present when they own the node. */
  owned?: true;
  children: WireTreeNode[];
}

/** GET /v1/knowledge/tree */
export interface WireTree {
  categories: WireTreeNode[];
  total: number;
}

/** GET /v1/knowledge/articles/:slug */
export type WireArticle = Article & {
  canonicalSlug: string;
  anchors: { id: string; level: number; text: string }[];
  category?: string;
  state: Article['state'];
  replacedBy?: string;
  unshown: number;
  mine: { starred: boolean; useful: 'useful' | 'not' | null; ticks: Record<string, number[]> };
  /** Names for the people this article names (writer, publisher, stamp, history). Never B3, never a reader. */
  people?: PersonRef[];
};

/** GET /v1/knowledge/search */
export interface WireSearch {
  hits: { article: WireSummary; snippet: string; variants?: Article['variants'] }[];
}

/** GET /v1/knowledge/paths */
export interface WirePaths {
  paths: { id: string; title: string; summary: string; articles: WireSummary[] }[];
}

/** GET /v1/knowledge/changes */
export interface WireChanges {
  entries: { article: { id: string; slug: string; title: string }; version: number; at: string; by: string; action: Revision['action']; note: string }[];
  next: string | null;
  /** Names for the people this page names. Someone the service has no name for shows as "Someone". */
  people?: PersonRef[];
}

export interface WireContribution {
  id: string;
  articleId: string;
  slug: string | null;
  title: string;
  status: Contribution['status'];
  outcome: string | null;
  from: number | null;
  at: string;
  /** Only on a correction B3 returned: what the writer sent. */
  summary?: string;
  blocks?: Contribution['blocks'];
  note?: string;
}

/** GET /v1/me/knowledge. Keys are canonical slugs; ticks are by slug, then checklist id. */
export interface WireMyKnowledge {
  personal: Personal;
  articles: Record<string, WireSummary>;
  contributions: WireContribution[];
  /** PROPOSED, and not sent by the service: no Rock signal is known to exist yet. Absent means none. */
  signals?: Signal[];
}

/** GET /v1/knowledge/escalations */
export interface WireEscalation {
  id: string;
  articleId: string;
  slug: string;
  topic: string | null;
  visibility: Visibility;
  raisedAt: string;
  reason: EscalationReason;
  summary: string;
  why: string;
  evidence: unknown[];
  currentRevisionId: string | null;
  currentVersion: number;
  proposal: { revisionId: string; title: string; summary: string; blocks: Block[]; writtenBy: string; from: number | null } | null;
  status: 'open' | 'decided';
}

/** GET /v1/knowledge/escalations: the open escalations, and names for the proposals' writers. */
export interface WireEscalations {
  escalations: WireEscalation[];
  people?: PersonRef[];
}

// ----- Ask -----

export interface WireConversationItem {
  id: string;
  title: string;
  startedAt: string;
  updatedAt: string;
  /** The state of its request, when it has one. The request itself is read with the conversation. */
  requestState?: Artifact['state'];
  /** Device protection: no title in clear, the browser's sealed one, and the passkey it needs. */
  protection?: 'device';
  deviceKeyId?: string;
  sealedTitle?: string | null;
}

export type WireArtifact = Artifact & { fingerprint: string };

export type WireTurnEvent =
  | { event: 'message'; data: { messageId: string; replyId: string } }
  | { event: 'delta'; data: { replyId: string; text: string } }
  | { event: 'step'; data: { replyId: string; id: string; label: string; status: 'running' | 'done' | 'failed' } }
  | { event: 'artifact'; data: { replyId: string; artifact: WireArtifact } }
  | { event: 'offer'; data: { replyId: string; offer: RequestOffer } }
  | { event: 'sources'; data: { replyId: string; sources: string[] } }
  | { event: 'done'; data: { replyId: string; status: 'complete' | 'stopped' | 'failed' | 'streaming'; uncertain?: boolean; replay?: boolean } }
  | { event: 'error'; data: { replyId: string; code: string; message: string; retryable: boolean; reason?: 'budget' | 'provider' | 'paused'; resetsAt?: string } };

/** POST …/request/confirm */
export interface WireConfirmation {
  destination: { provider: 'basecamp'; project: string; list: string };
  actingAs: { displayName: string };
  files: Pick<Attachment, 'id' | 'name' | 'size' | 'kind'>[];
  artifact: WireArtifact | null;
}

/** POST …/request/submit and GET …/request/status */
export interface WireFiling {
  filing: 'pending' | 'filed' | 'failed' | 'uncertain' | null;
  artifact: WireArtifact | null;
}

export interface WireConnection {
  status: 'connected' | 'not_connected' | 'reconnect_required' | 'unavailable';
  account?: string;
  detail?: string;
}

/** POST /v1/conversations/:id/gaps/preview */
export interface WireGapPreview {
  digest: string;
  payload: {
    version: 1;
    from: string;
    shared: Gap['shared'];
    summary: string;
    messages: { from: 'you' | 'idk'; text: string }[];
    files: { id: string; name: string; size: number; kind: 'image' | 'file' }[];
  };
  sharedDescription: string;
  expiredFiles: string[];
}

/** GET /v1/b3/activity */
export interface WireActivity {
  /** `issuedAt` is absent from an older service. */
  items: { articleId: string; kind: ActivityKind; issuedAt?: number; expiresAt: number }[];
  idle: boolean;
  cursor: number;
}

// ----- From the wire -----

export function fromSummary(w: WireSummary): ArticleSummary {
  return {
    id: w.id,
    slug: w.slug,
    title: w.title,
    summary: w.summary,
    // The section's node id. The store names it once the tree is known.
    topic: w.topic ?? '',
    ...(w.sub ? { sub: w.sub } : {}),
    kind: w.kind,
    ...(w.campus ? { campus: w.campus } : {}),
    ...(w.campuses ? { campuses: w.campuses } : {}),
    ...(w.audiences ? { audiences: w.audiences } : {}),
    ...(w.state ? { state: w.state } : {}),
    ...(w.kbNumber === undefined ? {} : { kbNumber: w.kbNumber }),
    ...(w.familyId === undefined ? {} : { familyId: w.familyId }),
    ...(w.authorship === undefined ? {} : { authorship: w.authorship }),
    ...(w.canEdit === undefined ? {} : { canEdit: w.canEdit }),
    visibility: w.visibility,
    version: w.version,
    updatedAt: w.updatedAt,
    ...(w.firstPublishedAt ? { firstPublishedAt: w.firstPublishedAt } : {}),
    aiAuthored: w.aiAuthored,
    // A list does not say who wrote a version; the article does, when it is opened.
    writtenBy: w.aiAuthored ? 'b3' : '',
    publishedBy: w.aiAuthored ? 'b3' : '',
    check: null,
    stamp: null,
    watch: null,
  };
}

/** The tree as the pages know it. Campuses come from the list of articles, so the store fills them. */
export function fromTree(w: WireTree): TreeResponse {
  const owned: string[] = [];
  const categories = w.categories
    .filter((c) => c.kind === 'category')
    .map((c) => {
      // An owner may be named on a category or a subtopic too: the service lets them decide there.
      if (c.owned) owned.push(c.id);
      return {
        id: c.id,
        name: c.name,
        blurb: c.summary,
        count: c.count,
        sections: c.children
          .filter((s) => s.kind === 'section')
          .map((s) => {
            if (s.owned) owned.push(s.id);
            return {
              name: s.name,
              slug: s.id,
              blurb: s.summary,
              count: s.count,
              subs: s.children.filter((x) => x.kind === 'subtopic').map((x) => {
                if (x.owned) owned.push(x.id);
                return { id: x.id, name: x.name, count: x.count };
              }),
            };
          }),
      };
    });
  return { categories, campuses: [], owned };
}

export function fromArticle(w: WireArticle): ArticleResponse {
  const { mine: _mine, unshown: _unshown, ...rest } = w;
  return { ...rest, topic: w.topic ?? '' };
}

export const fromSearch = (w: WireSearch) => ({ hits: w.hits.map((h) => ({ ...fromSummary(h.article), ...(h.variants ? { variants: h.variants } : {}) })) });

export const fromPaths = (w: WirePaths): PathsResponse => ({
  paths: w.paths.map((p) => ({ id: p.id, name: p.title, blurb: p.summary, slugs: p.articles.map((a) => a.slug) })),
});

export const fromChanges = (w: WireChanges): ChangesResponse => ({
  changes: w.entries.map((e) => ({ slug: e.article.slug, entry: { version: e.version, at: e.at, by: e.by, action: e.action, note: e.note } })),
  before: w.next,
  ...(w.people ? { people: w.people } : {}),
});

export function fromContribution(w: WireContribution, by: string): Contribution {
  return {
    id: w.id,
    slug: w.slug ?? '',
    by,
    at: w.at,
    note: w.note ?? '',
    title: w.title,
    summary: w.summary ?? '',
    blocks: w.blocks ?? [],
    sources: [] as Source[],
    visibility: 'signed-in',
    topic: '',
    ...(w.from === null ? {} : { from: w.from }),
    status: w.status,
    ...(w.outcome === null ? {} : { outcome: w.outcome }),
  };
}

export function fromMyKnowledge(w: WireMyKnowledge, by: string): MyKnowledgeResponse {
  return {
    stars: w.personal.stars,
    reading: w.personal.reading,
    ticks: w.personal.ticks,
    useful: w.personal.useful,
    contributions: w.contributions.map((c) => fromContribution(c, by)),
    ...(w.signals ? { signals: w.signals } : {}),
  };
}

export function fromEscalation(w: WireEscalation): StewardEscalation {
  const evidence = w.evidence
    .filter((e): e is { source?: unknown; kind?: unknown; says?: unknown } => typeof e === 'object' && e !== null)
    .map((e) => ({
      source: typeof e.source === 'string' ? e.source : 'A source',
      kind: (typeof e.kind === 'string' ? e.kind : 'Guidelines') as Source['kind'],
      says: typeof e.says === 'string' ? e.says : '',
    }));
  const escalation: Escalation = {
    id: w.id,
    slug: w.slug,
    topic: w.topic ?? '',
    visibility: w.visibility,
    raisedAt: w.raisedAt,
    reason: w.reason,
    summary: w.summary,
    why: w.why,
    evidence,
    proposal: w.proposal === null ? null : {
      title: w.proposal.title,
      summary: w.proposal.summary,
      blocks: w.proposal.blocks,
      sources: [],
      writtenBy: w.proposal.writtenBy,
      ...(w.proposal.from === null ? {} : { from: w.proposal.from }),
    },
    status: w.status,
  };
  return { ...escalation, articleId: w.articleId, currentRevisionId: w.currentRevisionId, currentVersion: w.currentVersion };
}

export const fromEscalations = (w: WireEscalations): { escalations: StewardEscalation[]; people?: PersonRef[] } => ({
  escalations: w.escalations.map(fromEscalation),
  ...(w.people ? { people: w.people } : {}),
});

export const fromItem = (w: WireConversationItem, owner: string): ConversationItem => ({
  id: w.id,
  owner,
  title: w.title,
  startedAt: w.startedAt,
  updatedAt: w.updatedAt,
  artifact: null,
  ...(w.requestState ? { requestState: w.requestState } : {}),
  ...(w.protection === 'device' ? { protection: 'device' as const, deviceKeyId: w.deviceKeyId, sealedTitle: w.sealedTitle ?? null } : {}),
});

/** One event of a turn, in the shape the page applies. An event of a kind not known here is dropped. */
export function fromTurnEvent(w: WireTurnEvent): TurnEvent | null {
  switch (w.event) {
    case 'message':
      return { event: 'message', data: { youId: w.data.messageId, replyId: w.data.replyId } };
    case 'delta':
    case 'sources':
    case 'artifact':
    case 'offer':
      return w as TurnEvent;
    case 'step': {
      const { replyId, id, label, status } = w.data;
      return { event: 'step', data: { replyId, step: { id, label, status } } };
    }
    case 'done':
      return { event: 'done', data: { replyId: w.data.replyId, status: w.data.status, ...(w.data.uncertain ? { uncertain: true } : {}) } };
    case 'error':
      return { event: 'error', data: { replyId: w.data.replyId, error: w.data.code, message: w.data.message, ...(w.data.reason ? { reason: w.data.reason } : {}), ...(w.data.resetsAt ? { resetsAt: w.data.resetsAt } : {}) } };
    default:
      return null;
  }
}

export function fromConfirmation(w: WireConfirmation, sent: { revision: number; fingerprint: string }): Confirmation {
  return {
    revision: w.artifact?.revision ?? sent.revision,
    fingerprint: w.artifact?.fingerprint ?? sent.fingerprint,
    destination: { ...w.destination, verified: w.artifact?.destination.verified ?? false },
    actingAs: w.actingAs,
    files: w.files,
  };
}

/** Only a filing the service saw land counts as filed. Pending or uncertain both mean "check status". */
export function fromFiling(w: WireFiling, fallback: Artifact): FilingResult {
  const artifact = w.artifact ?? fallback;
  const outcome = w.filing === 'filed' ? 'filed' : w.filing === 'uncertain' || w.filing === 'pending' ? 'uncertain' : 'refused';
  return { outcome, artifact };
}

export const fromConnection = (w: WireConnection): BasecampConnection => ({
  connected: w.status === 'connected',
  ...(w.status === 'reconnect_required' ? { reconnect: true } : {}),
  ...(w.account ? { account: w.account } : {}),
  ...(w.status === 'unavailable' ? { unavailable: w.detail ?? 'Connecting Basecamp is not set up here yet.' } : {}),
});

export const fromGapPreview = (w: WireGapPreview): GapPreview => ({
  digest: w.digest,
  from: w.payload.from,
  shared: w.payload.shared,
  summary: w.payload.summary,
  messages: w.payload.messages,
  files: w.payload.files.map(({ id, name, size }) => ({ id, name, size })),
  sharedDescription: w.sharedDescription,
});

/**
 * Each event's sequence is its own issue time. The service returns every live event on every poll,
 * so the page skips what it already showed by that time and kind (`applyFeed`). An older service
 * sends no issue time and only events newer than the cursor, so the cursor stands in for it.
 */
export const fromActivity = (w: WireActivity): ActivityResponse => ({
  cursor: String(w.cursor),
  events: w.items.map((i) => ({ articleId: i.articleId, sequence: i.issuedAt ?? w.cursor, kind: i.kind, expiresAt: i.expiresAt })),
});

export type { Conversation };
