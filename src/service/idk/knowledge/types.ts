// Response shapes of the knowledge routes that the wire contract (src/contract/idk.ts) does not
// define yet. Each is built only from rows the caller may read, after that check.
import type { Article, ArticleKind, Block, Personal, Visibility } from '../../../contract/idk.js';
import type { Campus, Tier } from '../../../domain/idk/access-v2.js';
import type { Anchor } from '../../../domain/idk/blocks.js';
import type { PersonName } from '../../../ports/idk/people.js';

/** How B3 is named in bylines. A worker principal is never shown by its service subject. */
export const B3 = 'b3';

export interface TreeNode {
  readonly id: string;
  readonly kind: 'category' | 'section' | 'subtopic';
  readonly name: string;
  readonly summary: string;
  /** Readable, published, active articles at or under this node. Never zero: empty nodes are absent. */
  readonly count: number;
  /** Present, and true, only when the reader owns this node. */
  readonly owned?: true;
  readonly children: TreeNode[];
}

export type Authorship = 'fully-ai' | 'partially-ai' | 'human' | null;

export interface Variant {
  readonly slug: string;
  readonly title: string;
  readonly kbNumber: number;
  readonly campuses: readonly Campus[];
  readonly audiences: readonly Tier[];
}

export interface ArticleSummary extends Variant {
  readonly familyId: string;
  readonly state: 'active' | 'outdated' | 'proposed';
  readonly authorship: Authorship;
  readonly canEdit: boolean;
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly summary: string;
  readonly kind: ArticleKind;
  readonly campus?: string;
  readonly visibility: Visibility;
  readonly category?: string;
  /** The section, as in the contract's `Article.topic`. */
  readonly topic?: string;
  readonly sub?: string;
  readonly version: number;
  readonly updatedAt: string;
  readonly firstPublishedAt: string | null;
  readonly aiAuthored: boolean;
}

/** The contract's Article, plus what the API map adds. */
export interface ArticleView extends Article {
  readonly kbNumber: number;
  readonly audiences: readonly Tier[];
  readonly campuses: readonly Campus[];
  readonly familyId: string;
  readonly variants: readonly Variant[];
  readonly authorship: Authorship;
  readonly canEdit: boolean;
  readonly agentVersion?: { readonly repo: 'favorchurch/favor-skills'; readonly path: string; readonly commit: string };
  readonly id: string;
  readonly canonicalSlug: string;
  readonly anchors: Anchor[];
  /** B3 wrote or published this version. The frame shows the AI line; content cannot remove it. */
  readonly aiAuthored: boolean;
  /** The published revision shown. Contributions and stamps name it. */
  readonly revisionId: string;
  readonly category?: string;
  readonly state: 'active' | 'outdated' | 'proposed';
  /** Blocks that failed the render-time check and were left out. The client says "could not be shown". */
  readonly unshown: number;
  /**
   * Names for the person ids this article names (writer, publisher, stamp, history), from the names
   * directory, only for those it holds. Never B3 (`b3`), never a reader.
   */
  readonly people: PersonName[];
  /** The reader's own state for this article. */
  readonly mine: {
    readonly starred: boolean;
    readonly useful: 'useful' | 'not' | null;
    readonly ticks: Record<string, number[]>;
  };
}

export interface SearchHit {
  readonly article: ArticleSummary;
  readonly revisionId: string;
  /** Plain text with `**` around matched words: the inline bold mark, nothing else. */
  readonly snippet: string;
  readonly variants: readonly Variant[];
}

export interface ReadingPath {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly articles: ArticleSummary[];
}

export interface ChangeEntry {
  readonly article: { readonly id: string; readonly slug: string; readonly title: string };
  readonly version: number;
  readonly at: string;
  readonly by: string;
  readonly action: 'published' | 'updated' | 'corrected' | 'rolled-back' | 'stamped';
  readonly note: string;
}

export interface ContributionView {
  readonly id: string;
  readonly articleId: string;
  readonly slug: string | null;
  readonly title: string;
  readonly status: 'draft' | 'checking' | 'published' | 'escalated' | 'returned';
  readonly outcome: string | null;
  /** The version the writer had open. */
  readonly from: number | null;
  readonly at: string;
  /** Only on a correction B3 returned, and only to its writer: what they sent, to fix and send again. */
  readonly summary?: string;
  readonly blocks?: unknown[];
  readonly note?: string;
}

export interface Preferences {
  readonly campus: string | null;
  readonly historyPaused: boolean;
  readonly suggestions: boolean;
  readonly rockUsage: boolean;
  readonly quickLinks: string[] | null;
  readonly signalsOff: string[];
  readonly dismissed: string[];
}

export interface MyKnowledge {
  /** Keys are canonical slugs; `ticks` is by slug, then by checklist id. */
  readonly personal: Personal;
  readonly articles: Record<string, ArticleSummary>;
  readonly contributions: ContributionView[];
}

export interface EscalationView {
  readonly id: string;
  readonly articleId: string;
  readonly slug: string;
  readonly topic: string | null;
  readonly visibility: Visibility;
  readonly audiences: readonly Tier[];
  readonly campuses: readonly Campus[];
  readonly raisedAt: string;
  readonly reason: 'policy' | 'conflict' | 'restricted-source';
  readonly summary: string;
  readonly why: string;
  readonly evidence: unknown[];
  /** The published revision now. A decision must name it. */
  readonly currentRevisionId: string | null;
  readonly currentVersion: number;
  readonly proposal: {
    readonly revisionId: string;
    readonly title: string;
    readonly summary: string;
    readonly blocks: Block[];
    readonly writtenBy: string;
    /** The version the proposal was written against. */
    readonly from: number | null;
  } | null;
  readonly status: 'open' | 'decided';
}
