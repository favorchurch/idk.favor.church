// The knowledge read model, over the Database port. Every query runs inside the caller's own
// transaction (app role, their audiences set), so the row policies see the same person. The
// queries also filter by audience themselves: a missed policy must not be the only thing between
// a reader and an article. Lists, counts, snippets and facets are built only after that filter.
import type { ArticleKind, Block, Check, Revision as HistoryLine, Source, Stamp, Visibility, Watch } from '../../../contract/idk.js';
import { anchorsOf, assetsNamed, blockProblem, plain, type ValidationContext } from '../../../domain/idk/blocks.js';
import { CAMPUSES, views, type Campus, type KnowledgeAccess, type Tier } from '../../../domain/idk/access-v2.js';
import type { Queryable } from '../../../ports/idk/database.js';
import type { PersonName } from '../../../ports/idk/people.js';
import { namesFor } from '../people.js';
import { iso, isoOrNull, UUID } from './http.js';
import { B3, type Variant, type ArticleSummary, type ArticleView, type ChangeEntry, type ReadingPath, type SearchHit, type TreeNode } from './types.js';

export interface Reader {
  readonly actorId: string;
  readonly audiences: readonly string[];
  readonly knowledge?: KnowledgeAccess;
}

export const isKind = (value: string): value is ArticleKind => /^[a-z][a-z0-9 -]{0,63}$/.test(value);

export const campusNames: Readonly<Record<Campus, string>> = { MNL: 'Manila', BNE: 'Brisbane', SEL: 'Seoul' };
export const legacyVisibility = (audiences: readonly Tier[]): Visibility =>
  audiences.includes('signed-in') ? 'signed-in' : audiences.includes('leaders') ? 'leaders' : 'staff';

const by = (kind: unknown, id: unknown): string => (kind === 'worker' ? B3 : String(id));

interface SummaryRow {
  id: string; slug: string; family_id: string; kb_number: number; kind: ArticleKind;
  campuses: Campus[]; audiences: Tier[]; state: 'active' | 'outdated' | 'proposed'; authorship: ArticleSummary['authorship'];
  can_edit: boolean;
  current_version: number; first_published_at: unknown; revision_id: string; title: string; summary: string;
  created_at: unknown;
  node_id: string | null; node_kind: string | null; node_parent: string | null; node_grandparent: string | null;
}

export interface Placed extends ArticleSummary {
  readonly revisionId: string;
  readonly nodeId: string | null;
  /** The node and its ancestors, nearest first. */
  readonly path: readonly string[];
}

const SUMMARY_SQL = `
  SELECT a.id, a.slug, a.family_id, a.kb_number, a.kind, a.campuses, a.audiences, a.state,
         idk.can_edit(a.campuses, a.audiences) AS can_edit, r.authorship,
         a.current_version, a.first_published_at,
         r.id AS revision_id, r.title, r.summary, r.created_at,
         n.id AS node_id, n.kind AS node_kind, n.parent_id AS node_parent, p.parent_id AS node_grandparent
  FROM idk.articles a
  JOIN idk.revisions r ON r.article_id = a.id AND r.id = a.published_revision_id
  LEFT JOIN idk.taxonomy_nodes n ON n.id = a.node_id AND n.retired_at IS NULL
  LEFT JOIN idk.taxonomy_nodes p ON p.id = n.parent_id AND p.retired_at IS NULL
  WHERE r.change <> 'contribution' AND ((a.state IN ('active','outdated') AND idk.can_view(a.campuses, a.audiences)
     AND idk.can_view(r.campuses, r.audiences)) OR (a.state = 'proposed' AND idk.article_view(a.campuses, a.audiences, a.state, a.proposer_id)))`;

function place(row: SummaryRow): Placed {
  let category: string | undefined;
  let topic: string | undefined;
  let sub: string | undefined;
  const path: string[] = [];
  if (row.node_id !== null) {
    if (row.node_kind === 'subtopic') {
      sub = row.node_id;
      topic = row.node_parent ?? undefined;
      category = row.node_grandparent ?? undefined;
    } else if (row.node_kind === 'section') {
      topic = row.node_id;
      category = row.node_parent ?? undefined;
    } else {
      category = row.node_id;
    }
    for (const id of [sub, topic, category]) if (id !== undefined) path.push(id);
  }
  return {
    id: row.id,
    slug: row.slug,
    familyId: row.family_id,
    kbNumber: row.kb_number,
    campuses: row.campuses,
    audiences: row.audiences,
    state: row.state,
    authorship: row.authorship,
    canEdit: row.can_edit,
    title: row.title,
    summary: row.summary,
    kind: row.kind,
    ...(row.campuses[0] !== undefined && row.campuses.length === 1 ? { campus: campusNames[row.campuses[0]] } : {}),
    visibility: legacyVisibility(row.audiences),
    ...(category === undefined ? {} : { category }),
    ...(topic === undefined ? {} : { topic }),
    ...(sub === undefined ? {} : { sub }),
    version: row.current_version,
    updatedAt: iso(row.created_at),
    firstPublishedAt: isoOrNull(row.first_published_at),
    aiAuthored: row.authorship === 'fully-ai' || row.authorship === 'partially-ai',
    revisionId: row.revision_id,
    nodeId: row.node_id,
    path,
  };
}

/** Readable, active, published articles, for this reader only. */
export async function readableArticles(tx: Queryable): Promise<Placed[]> {
  const rows = await tx.query<SummaryRow>(`${SUMMARY_SQL} AND a.state <> 'proposed' ORDER BY lower(r.title), a.slug`);
  return rows.rows.map(place);
}

export const summaryOf = (p: Placed): ArticleSummary => ({
  id: p.id, slug: p.slug, title: p.title, summary: p.summary, kind: p.kind,
  familyId: p.familyId, kbNumber: p.kbNumber, campuses: p.campuses, audiences: p.audiences,
  state: p.state, authorship: p.authorship, canEdit: p.canEdit,
  ...(p.campus === undefined ? {} : { campus: p.campus }),
  visibility: p.visibility,
  ...(p.category === undefined ? {} : { category: p.category }),
  ...(p.topic === undefined ? {} : { topic: p.topic }),
  ...(p.sub === undefined ? {} : { sub: p.sub }),
  version: p.version, updatedAt: p.updatedAt, firstPublishedAt: p.firstPublishedAt, aiAuthored: p.aiAuthored,
});

const variantOf = (p: Placed): Variant => ({
  slug: p.slug, title: p.title, kbNumber: p.kbNumber, campuses: p.campuses, audiences: p.audiences,
});

const campusLabels = new Map<string, Campus>([['mnl', 'MNL'], ['manila', 'MNL'], ['bne', 'BNE'], ['brisbane', 'BNE'], ['sel', 'SEL'], ['seoul', 'SEL']]);
export const campusOf = (name: string): Campus | undefined => campusLabels.get(name.trim().toLowerCase());

// ------------------------------------------------------------------ tree

interface NodeRow { id: string; kind: TreeNode['kind']; parent_id: string | null; name: string; summary: string; position: number; owned: boolean }

/** The tree, counted after filtering. A node with nothing readable under it is absent. */
export async function tree(tx: Queryable, reader: Reader): Promise<{ categories: TreeNode[]; total: number }> {
  const articles = await readableArticles(tx);
  const nodes = await tx.query<NodeRow>(
    `SELECT id, kind, parent_id, name, summary, position, coalesce(owner_person_id = $1, false) AS owned
     FROM idk.taxonomy_nodes WHERE retired_at IS NULL ORDER BY position, name, id`, [reader.actorId]);
  const counts = new Map<string, Set<string>>();
  for (const article of articles) for (const id of article.path) {
    const families = counts.get(id) ?? new Set<string>();
    families.add(article.familyId);
    counts.set(id, families);
  }
  const build = (parent: string | null): TreeNode[] => nodes.rows
    .filter((n) => n.parent_id === parent && (counts.get(n.id)?.size ?? 0) > 0)
    .map((n) => ({
      id: n.id, kind: n.kind, name: n.name, summary: n.summary, count: counts.get(n.id)?.size ?? 0,
      // Only ever about the reader: whether they own this node. Nobody else's ownership is said.
      ...(n.owned ? { owned: true } : {}),
      children: build(n.id),
    }));
  return { categories: build(null).filter((n) => n.kind === 'category'), total: new Set(articles.map((article) => article.familyId)).size };
}

/** A node id or an old alias, resolved, if it has something this reader may read. Else null. */
export async function resolveNode(tx: Queryable, raw: string, articles?: readonly Placed[]): Promise<string | null> {
  const found = await tx.query<{ id: string }>(
    `SELECT n.id FROM idk.taxonomy_nodes n WHERE n.retired_at IS NULL AND (n.id = $1 OR n.id IN
       (SELECT node_id FROM idk.taxonomy_aliases WHERE alias = $1))
     ORDER BY (n.id = $1) DESC LIMIT 1`, [raw]);
  const id = found.rows[0]?.id;
  if (id === undefined) return null;
  const list = articles ?? await readableArticles(tx);
  return list.some((a) => a.path.includes(id)) ? id : null;
}

// ------------------------------------------------------------------ index and search

export interface Narrow {
  readonly kind?: ArticleKind;
  /** 'all', 'central', or one campus: a campus also keeps the central standards. */
  readonly campus?: string;
  readonly node?: string;
}

/** Narrows a list the reader may already see. It never widens one. */
export function narrow<T extends Placed>(list: readonly T[], f: Narrow): T[] {
  return list.filter((a) =>
    (f.kind === undefined || a.kind === f.kind) &&
    (f.campus === undefined || f.campus === 'all' || (f.campus === 'central' ? a.campuses.length === CAMPUSES.length
      : a.campuses.includes(f.campus as Campus))) &&
    (f.node === undefined || a.path.includes(f.node)));
}

/**
 * How the words of a query must match. `all` is a search box: every word, with the search syntax
 * people type ("quoted phrases", -excluded, or). `typed` is the same while someone is still
 * typing: the last word also matches as the start of a word, so "requ" finds "request". `most`
 * is a question asked in a sentence: an article matches when it holds at least half of the
 * question's words, so "How do I request leave at Favor?" finds the leave article though it
 * never says "Favor".
 */
export type SearchMatch = 'all' | 'typed' | 'most';

/** The last word of what is being typed, when it is a plain word still being typed: else null. */
export function typedPrefix(query: string): { rest: string; prefix: string } | null {
  const found = /^(.*?)([\p{L}\p{N}]+)$/u.exec(query);
  if (found === null) return null;
  const [, rest = '', prefix = ''] = found;
  // A word after a minus or inside an open quote is search syntax, left as it is typed.
  if (/-$/.test(rest) || ((rest.match(/"/g) ?? []).length % 2) === 1) return null;
  // After "or" the last word is one side of a choice: searched whole, "vacation or leave" finds
  // either word. Joined to the rest as a prefix, it would have to match as well.
  if (/(^|\s)or\s+$/i.test(rest)) return null;
  return { rest, prefix };
}

/**
 * Full-text search over the published revisions of articles this reader may read, and nothing
 * else. The readable set is fixed first; ranking, the limit and snippets only ever see it.
 */
export async function search(
  tx: Queryable, query: string, f: Narrow, limit: number, groupFamilies = true, match: SearchMatch = 'all',
): Promise<SearchHit[]> {
  const readable = await readableArticles(tx);
  const allowed = narrow(readable, f);
  if (allowed.length === 0) return [];
  const typed = match === 'typed' ? typedPrefix(query) : null;
  const keyOf = (articleId: string, revisionId: string) => `${articleId}:${revisionId}`;
  const byRevision = new Map(allowed.map((a) => [keyOf(a.id, a.revisionId), a]));
  const rows = await tx.query<{ article_id: string; revision_id: string; snippet: string }>(
    `WITH readable AS (
       SELECT a.id AS article_id, a.family_id, a.published_revision_id AS revision_id
       FROM idk.articles a
       WHERE a.id = ANY ($1::uuid[]) AND a.state IN ('active','outdated') AND idk.can_view(a.campuses, a.audiences)
         AND a.published_revision_id = ANY ($2::uuid[])
     ), indexable AS (
       SELECT r.*, readable.family_id,
         CASE WHEN r.blocks @> '[{"t":"campus"}]'::jsonb THEN '' ELSE r.search_text END AS view_text,
         -- Only the title and summary of an article with campus guidance are searched, weighted as
         -- the published search document weights them, so its title ranks like any other title.
         CASE WHEN r.blocks @> '[{"t":"campus"}]'::jsonb THEN
           setweight(to_tsvector('english', r.title), 'A') || setweight(to_tsvector('english', r.summary), 'B')
           ELSE r.search_document END AS view_document
       FROM readable JOIN idk.revisions r ON r.article_id = readable.article_id AND r.id = readable.revision_id
       WHERE r.change <> 'contribution' AND idk.can_view(r.campuses, r.audiences)
     ), words AS (
       SELECT coalesce(array_agg(DISTINCT w), '{}') AS w FROM unnest(tsvector_to_array(to_tsvector('english', $3))) AS w
     ), q AS (
       SELECT CASE WHEN $6::boolean
         THEN replace(plainto_tsquery('english', $3)::text, ' & ', ' | ')::tsquery
         WHEN $7::text <> ''
         THEN websearch_to_tsquery('english', $8) && to_tsquery('english', $7 || ':*')
         ELSE websearch_to_tsquery('english', $3) END AS q
     ), ranked AS (
     SELECT r.article_id, r.id AS revision_id, r.family_id, r.title,
            ts_headline('english', r.summary || ' ' || r.view_text, q.q,
              'StartSel=**, StopSel=**, MaxWords=28, MinWords=10, ShortWord=2, MaxFragments=1, FragmentDelimiter=" … "') AS snippet,
            ts_rank(r.view_document, q.q) AS rank
     FROM indexable r, q, words WHERE r.view_document @@ q.q AND (NOT $6::boolean OR
       cardinality(ARRAY(SELECT unnest(tsvector_to_array(r.view_document)) INTERSECT SELECT unnest(words.w)))
         >= greatest(1, ceil(cardinality(words.w) / 2.0)))
     ), numbered AS (
       SELECT *, row_number() OVER (PARTITION BY family_id ORDER BY rank DESC, title, revision_id) AS family_rank
       FROM ranked
     )
     SELECT article_id, revision_id, snippet FROM numbered WHERE NOT $5::boolean OR family_rank = 1
     ORDER BY rank DESC, title, revision_id LIMIT $4`,
    [allowed.map((a) => a.id), allowed.map((a) => a.revisionId), query, limit, groupFamilies, match === 'most',
      typed?.prefix ?? '', typed?.rest ?? '']);
  const hits: SearchHit[] = [];
  for (const row of rows.rows) {
    const article = byRevision.get(keyOf(row.article_id, row.revision_id));
    if (article !== undefined) hits.push({
      article: summaryOf(article),
      revisionId: row.revision_id,
      variants: groupFamilies ? readable.filter((p) => p.familyId === article.familyId).map(variantOf) : [],
      snippet: row.snippet.replace(/\s+/g, ' ').trim(),
    });
  }
  return hits;
}

// ------------------------------------------------------------------ one article

interface ArticleRow {
  id: string; slug: string; kind: ArticleKind;
  family_id: string; kb_number: number; audiences: Tier[]; campuses: Campus[]; state: 'active' | 'outdated' | 'proposed';
  published_revision_id: string | null; current_version: number;
  watch_state: Watch['state'] | null; watch_reason: string | null;
}

/** An id, slug or old slug, to the article row, if this reader may read it and it is published. */
export async function findReadable(tx: Queryable, key: string, includeProposed = false): Promise<ArticleRow | null> {
  const kb = /^kb-([1-9][0-9]{0,9})$/i.exec(key);
  // By slug, an article's own slug comes before another's old address, whatever order the rows are read in.
  const bySlug = !UUID.test(key) && !kb;
  const where = UUID.test(key) ? 'a.id = $1::uuid' : kb ? 'a.kb_number::text = $1' :
    `(a.slug = $1 OR a.id IN (SELECT article_id FROM idk.article_slug_aliases WHERE slug = $1))`;
  const rows = await tx.query<ArticleRow>(
    `SELECT a.id, a.slug, a.kind, a.state, a.family_id, a.kb_number, a.audiences, a.campuses,
            a.published_revision_id, a.current_version, a.watch_state, a.watch_reason
     FROM idk.articles a JOIN idk.revisions r ON r.article_id = a.id AND r.id = a.published_revision_id
     WHERE ${where} AND ((a.state IN ('active','outdated') AND idk.can_view(a.campuses, a.audiences)
       AND idk.can_view(r.campuses, r.audiences)) OR ($2::boolean AND a.state = 'proposed'
       AND idk.article_view(a.campuses, a.audiences, a.state, a.proposer_id)))
     ${bySlug ? 'ORDER BY (a.slug = $1) DESC' : ''} LIMIT 1`, [kb?.[1] ?? key, includeProposed]);
  return rows.rows[0] ?? null;
}

/** Only active articles take personal state: stars, answers, ticks, reading. */
export async function findActive(tx: Queryable, key: string): Promise<ArticleRow | null> {
  const row = await findReadable(tx, key);
  return row;
}

interface RevisionRow {
  id: string; title: string; summary: string; blocks: unknown; author_kind: string; author_id: string;
  created_at: unknown; version: number; change: string; agent_path: string | null; agent_commit: string | null;
}

export async function loadRevision(tx: Queryable, articleId: string, revisionId: string): Promise<RevisionRow | null> {
  const rows = await tx.query<RevisionRow>(
    `SELECT id, title, summary, blocks, author_kind, author_id, created_at, version, change, agent_path, agent_commit
     FROM idk.revisions WHERE article_id = $1 AND id = $2`, [articleId, revisionId]);
  return rows.rows[0] ?? null;
}

const asBlocks = (value: unknown): unknown[] => {
  const parsed = typeof value === 'string' ? JSON.parse(value) as unknown : value;
  return Array.isArray(parsed) ? parsed : [];
};

/** Pictures and files this reader may see, among the ones these blocks name. */
async function visibleAssets(tx: Queryable, articleId: string, blocks: readonly unknown[]): Promise<{ images: Set<string>; files: Set<string> }> {
  const named = assetsNamed(blocks);
  const ids = [...named.images, ...named.files];
  const images = new Set<string>();
  const files = new Set<string>();
  if (ids.length === 0) return { images, files };
  const rows = await tx.query<{ id: string; kind: 'image' | 'file' }>(
    `SELECT id, kind FROM idk.assets WHERE id = ANY ($1::text[]) AND state = 'approved' AND article_id = $2`, [ids, articleId]);
  for (const row of rows.rows) (row.kind === 'image' ? images : files).add(row.id);
  return { images, files };
}

async function sourcesOf(tx: Queryable, articleId: string, revisionId: string): Promise<Source[]> {
  const rows = await tx.query<{ title: string | null; kind: Source['kind'] | null; source_id: string; collected_at: unknown }>(
    `SELECT sr.title, sr.kind, rs.source_id, rs.collected_at
     FROM idk.revision_sources rs LEFT JOIN idk.source_registry sr ON sr.id = rs.source_id
     WHERE rs.article_id = $1 AND rs.revision_id = $2 ORDER BY rs.position, rs.source_id, rs.evidence_id`, [articleId, revisionId]);
  return rows.rows.map((r) => ({
    title: r.title !== null && r.title !== '' ? r.title : 'A source',
    kind: r.kind ?? 'Guidelines',
    checked: iso(r.collected_at).slice(0, 10),
  }));
}

/** The article's history: versions published, checks, stamps. About the article, never readers. */
async function historyOf(tx: Queryable, articleId: string): Promise<HistoryLine[]> {
  const rows = await tx.query<{ version: number; at: unknown; kind: string; id: string; action: HistoryLine['action']; note: string }>(
    `SELECT r.version, pa.occurred_at AS at, pa.actor_kind AS kind, pa.actor_id AS id, r.change AS action, r.note
       FROM idk.revisions r JOIN idk.publication_audit pa ON pa.article_id = r.article_id AND pa.revision_id = r.id
      WHERE r.article_id = $1 AND r.change <> 'contribution'
     UNION ALL
     SELECT r.version, c.checked_at, 'worker', '', 'checked',
            CASE c.result WHEN 'match' THEN 'Checked against its sources. They still say this.'
                          WHEN 'changed' THEN 'Checked against its sources. Something changed.'
                          ELSE 'A source could not be reached.' END
       FROM idk.article_checks c JOIN idk.revisions r ON r.article_id = c.article_id AND r.id = c.revision_id
      WHERE c.article_id = $1
     UNION ALL
     SELECT r.version, e.endorsed_at, 'worker', e.endorser_id, 'stamped', ''
       FROM idk.endorsements e JOIN idk.revisions r ON r.article_id = e.article_id AND r.id = e.revision_id
      WHERE e.article_id = $1 AND e.endorser_kind = 'bot'
     UNION ALL
     SELECT r.version, e.withdrawn_at, 'worker', e.endorser_id, 'stamp-withdrawn', ''
       FROM idk.endorsements e JOIN idk.revisions r ON r.article_id = e.article_id AND r.id = e.revision_id
      WHERE e.article_id = $1 AND e.endorser_kind = 'bot' AND e.withdrawn_at IS NOT NULL
     ORDER BY at, version`, [articleId]);
  return rows.rows.map((r) => ({ version: r.version, at: iso(r.at), by: by(r.kind, r.id), action: r.action, note: r.note }));
}

/** Everything a reader needs to render an article, or null when it does not exist for them. */
export async function readArticle(tx: Queryable, reader: Reader, key: string, linkHosts: readonly string[]): Promise<ArticleView | null> {
  const row = await findReadable(tx, key, true);
  if (row === null || row.published_revision_id === null) return null;
  const revision = await loadRevision(tx, row.id, row.published_revision_id);
  if (revision === null || revision.change === 'contribution') return null;
  const family = await tx.query<SummaryRow>(`${SUMMARY_SQL} AND a.family_id = $1 ORDER BY a.kb_number`, [row.family_id]);
  const placed = family.rows.find((variant) => variant.id === row.id);
  if (placed === undefined) return null;
  const summary = place(placed);

  const stored = asBlocks(revision.blocks);
  const sources = await sourcesOf(tx, row.id, revision.id);
  const assets = await visibleAssets(tx, row.id, stored);
  const ctx: ValidationContext = { ...assets, linkHosts, sourceCount: sources.length };
  // The second line of the boundary: a block that fails now is left out, and the rest still reads.
  const blocks = stored.filter((b) => blockProblem(b, ctx) === null) as Block[];
  for (const [i, block] of blocks.entries()) {
    if (block.t !== 'campus') continue;
    blocks[i] = { ...block, campuses: block.campuses.filter((note) => {
      const campus = campusOf(note.name);
      return campus !== undefined && reader.knowledge !== undefined &&
        views(reader.knowledge, { campuses: [campus], audiences: row.audiences });
    }) };
  }

  const publisher = (await tx.query<{ actor_kind: string; actor_id: string }>(
    `SELECT actor_kind, actor_id FROM idk.publication_audit WHERE article_id = $1 AND revision_id = $2
     ORDER BY generation DESC LIMIT 1`, [row.id, revision.id])).rows[0];
  const stampRow = (await tx.query<{ endorsed_at: unknown; version: number }>(
    `SELECT e.endorser_id, e.endorsed_at, r.version FROM idk.endorsements e
       JOIN idk.revisions r ON r.article_id = e.article_id AND r.id = e.revision_id
     WHERE e.article_id = $1 AND e.endorser_kind = 'bot' AND e.withdrawn_at IS NULL ORDER BY e.endorsed_at DESC LIMIT 1`, [row.id])).rows[0];
  const checkRow = (await tx.query<{ checked_at: unknown; result: Check['result'] }>(
    // Only a check of the version shown says anything about it: one of an older version is not shown.
    `SELECT checked_at, result FROM idk.article_checks WHERE article_id = $1 AND revision_id = $2 ORDER BY checked_at DESC LIMIT 1`,
    [row.id, revision.id])).rows[0];
  const related = await tx.query<{ slug: string }>(
    `SELECT a.slug FROM idk.article_related ar JOIN idk.articles a ON a.id = ar.related_id
     JOIN idk.revisions r ON r.article_id = a.id AND r.id = a.published_revision_id
     WHERE ar.article_id = $1 AND a.state IN ('active','outdated') AND idk.can_view(a.campuses, a.audiences)
       AND idk.can_view(r.campuses, r.audiences) ORDER BY ar.position, a.slug`, [row.id]);
  const mine = await mineFor(tx, reader, row.id, row.current_version);

  const stamp: Stamp | null = stampRow === undefined ? null
    : { by: B3, at: iso(stampRow.endorsed_at), version: stampRow.version };
  // No automatic check on record yet: null, never a match and never a made-up failure.
  const check: Check | null = checkRow === undefined ? null : { at: iso(checkRow.checked_at), result: checkRow.result };
  const history = await historyOf(tx, row.id);
  const writtenBy = by(revision.author_kind, revision.author_id);
  const publishedBy = publisher === undefined ? B3 : by(publisher.actor_kind, publisher.actor_id);
  const people = await namesFor(tx, [writtenBy, publishedBy, stamp?.by, ...history.map((h) => h.by)]);
  const answer = blocks.find((b): b is Extract<Block, { t: 'answer' }> => b.t === 'answer');
  const request = blocks.find((b): b is Extract<Block, { t: 'request' }> => b.t === 'request');

  return {
    id: row.id,
    slug: row.slug,
    canonicalSlug: row.slug,
    title: revision.title,
    summary: revision.summary,
    topic: summary.topic ?? '',
    ...(summary.sub === undefined ? {} : { sub: summary.sub }),
    ...(summary.category === undefined ? {} : { category: summary.category }),
    kind: row.kind,
    ...(row.campuses[0] !== undefined && row.campuses.length === 1 ? { campus: campusNames[row.campuses[0]] } : {}),
    visibility: legacyVisibility(row.audiences),
    blocks,
    sources,
    writtenBy,
    version: revision.version,
    publishedBy,
    updatedAt: iso(revision.created_at),
    check,
    stamp,
    watch: row.watch_state === null ? null : { state: row.watch_state, reason: row.watch_reason ?? '' },
    related: related.rows.map((r) => r.slug),
    history,
    keywords: [],
    answer: answer === undefined ? revision.summary : plain(answer.text),
    ...(request === undefined ? {} : { startsRequest: request.kind }),
    // The sections of the blocks shown, so a heading left out above is not offered as a place to land.
    anchors: anchorsOf(blocks),
    aiAuthored: summary.aiAuthored,
    revisionId: revision.id,
    state: row.state,
    familyId: summary.familyId,
    kbNumber: summary.kbNumber,
    campuses: summary.campuses,
    audiences: summary.audiences,
    authorship: summary.authorship,
    canEdit: row.state !== 'proposed' && summary.canEdit,
    variants: family.rows.map((r) => variantOf(place(r))),
    ...(revision.agent_path === null || revision.agent_commit === null ? {} : {
      agentVersion: { repo: 'favorchurch/favor-skills', path: revision.agent_path, commit: revision.agent_commit },
    }),
    unshown: stored.length - blocks.length,
    people,
    mine,
  };
}

async function mineFor(tx: Queryable, reader: Reader, articleId: string, version: number): Promise<ArticleView['mine']> {
  const star = await tx.query('SELECT 1 FROM idk.stars WHERE owner_id = $1 AND article_id = $2', [reader.actorId, articleId]);
  const useful = await tx.query<{ value: 'useful' | 'not' }>(
    'SELECT value FROM idk.helpfulness WHERE owner_id = $1 AND article_id = $2 AND version = $3', [reader.actorId, articleId, version]);
  const ticks = await tx.query<{ checklist_id: string; item: number }>(
    'SELECT checklist_id, item FROM idk.checklist_ticks WHERE owner_id = $1 AND article_id = $2 ORDER BY checklist_id, item',
    [reader.actorId, articleId]);
  const byList: Record<string, number[]> = {};
  for (const t of ticks.rows) (byList[t.checklist_id] ??= []).push(t.item);
  return { starred: star.rows.length > 0, useful: useful.rows[0]?.value ?? null, ticks: byList };
}

/** An old section anchor to the current one, or null when the article has no such section. */
export async function resolveSection(tx: Queryable, key: string, anchor: string): Promise<{ canonicalSlug: string; anchor: string } | null> {
  const row = await findReadable(tx, key);
  if (row === null || row.published_revision_id === null) return null;
  const revision = await loadRevision(tx, row.id, row.published_revision_id);
  if (revision === null) return null;
  const anchors = new Set(anchorsOf(asBlocks(revision.blocks)).map((a) => a.id));
  if (anchors.has(anchor)) return { canonicalSlug: row.slug, anchor };
  const alias = await tx.query<{ anchor: string }>(
    'SELECT anchor FROM idk.section_aliases WHERE article_id = $1 AND alias = $2', [row.id, anchor]);
  const current = alias.rows[0]?.anchor;
  return current !== undefined && anchors.has(current) ? { canonicalSlug: row.slug, anchor: current } : null;
}

// ------------------------------------------------------------------ paths and the record

/** Reading paths with only the articles this reader may open. Fewer than two: the path is absent. */
export async function readingPaths(tx: Queryable): Promise<ReadingPath[]> {
  const readable = new Map((await readableArticles(tx)).map((a) => [a.id, a]));
  const rows = await tx.query<{ id: string; title: string; summary: string; article_id: string }>(
    `SELECT p.id, p.title, p.summary, i.article_id FROM idk.reading_paths p
       JOIN idk.reading_path_items i ON i.path_id = p.id
     WHERE p.retired_at IS NULL ORDER BY p.position, p.id, i.ordinal`);
  const paths = new Map<string, ReadingPath>();
  for (const row of rows.rows) {
    const article = readable.get(row.article_id);
    if (article === undefined) continue;
    const path = paths.get(row.id) ?? { id: row.id, title: row.title, summary: row.summary, articles: [] };
    path.articles.push(summaryOf(article));
    paths.set(row.id, path);
  }
  return [...paths.values()].filter((p) => p.articles.length >= 2);
}

/**
 * What changed in the knowledge base, newest first, for articles this reader may read. Versions
 * published and stamps given: a ledger of the work. Nothing about readers is in it.
 */
export async function changes(tx: Queryable, before: Date | null, limit: number): Promise<{ entries: ChangeEntry[]; next: string | null; people: PersonName[] }> {
  const readable = new Map((await readableArticles(tx)).map((a) => [a.id, a]));
  if (readable.size === 0) return { entries: [], next: null, people: [] };
  type Row = { article_id: string; version: number; at: unknown; kind: string; id: string; action: ChangeEntry['action']; note: string };
  const select = (where: string, at: string | null, max: number) => tx.query<Row>(
    `SELECT * FROM (
       SELECT r.article_id, r.version, pa.occurred_at AS at, pa.actor_kind AS kind, pa.actor_id AS id, r.change AS action, r.note
         FROM idk.revisions r JOIN idk.publication_audit pa ON pa.article_id = r.article_id AND pa.revision_id = r.id
        WHERE r.change <> 'contribution' AND r.article_id = ANY ($1::uuid[])
       UNION ALL
       SELECT e.article_id, r.version, e.endorsed_at, 'worker', e.endorser_id, 'stamped', ''
         FROM idk.endorsements e JOIN idk.revisions r ON r.article_id = e.article_id AND r.id = e.revision_id
        WHERE e.article_id = ANY ($1::uuid[]) AND e.endorser_kind = 'bot' AND e.withdrawn_at IS NULL
     ) entries
     WHERE ${where}
     ORDER BY at DESC, version DESC LIMIT $3`,
    [[...readable.keys()], at, max]);
  const rows = (await select('($2::timestamptz IS NULL OR at < $2::timestamptz)', before === null ? null : before.toISOString(), limit + 1)).rows;
  const more = rows.length > limit;
  let page = rows.slice(0, limit);
  const lastAt = page.length === 0 ? null : iso(page[page.length - 1]?.at);
  // A page that would end between entries of the same instant takes all of them, so `next` misses none.
  if (more && lastAt !== null && iso(rows[limit]?.at) === lastAt) {
    const tied = (await select("date_trunc('milliseconds', at) = $2::timestamptz", lastAt, TIED_CHANGES_MAX)).rows;
    page = [...page.filter((row) => iso(row.at) !== lastAt), ...tied];
  }
  const entries: ChangeEntry[] = [];
  for (const row of page) {
    const article = readable.get(row.article_id);
    if (article === undefined) continue;
    entries.push({
      article: { id: article.id, slug: article.slug, title: article.title },
      version: row.version, at: iso(row.at), by: by(row.kind, row.id), action: row.action, note: row.note,
    });
  }
  // Names for the writers and stampers on this page only.
  return { entries, next: more ? lastAt : null, people: await namesFor(tx, entries.map((e) => e.by)) };
}

/** At most this many entries of the same instant join a page that would otherwise end among them. */
const TIED_CHANGES_MAX = 1000;

/** An approved asset's storage key, if this reader may see it. */
export async function readableAsset(tx: Queryable, id: string): Promise<{ objectKey: string; mediaType: string } | null> {
  const rows = await tx.query<{ object_key: string; media_type: string }>(
    `SELECT x.object_key, x.media_type FROM idk.assets x JOIN idk.articles a ON a.id = x.article_id
     JOIN idk.revisions r ON r.article_id = a.id AND r.id = a.published_revision_id
     WHERE x.id = $1 AND x.state = 'approved' AND a.state IN ('active','outdated')
       AND idk.can_view(a.campuses, a.audiences) AND idk.can_view(r.campuses, r.audiences)
       AND idk.revision_uses_asset(r.blocks, x.id)`, [id]);
  const row = rows.rows[0];
  return row === undefined ? null : { objectKey: row.object_key, mediaType: row.media_type };
}
