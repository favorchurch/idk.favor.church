// The knowledge read model, over the Database port. Every query runs inside the caller's own
// transaction (app role, their audiences set), so the row policies see the same person. The
// queries also filter by audience themselves: a missed policy must not be the only thing between
// a reader and an article. Lists, counts, snippets and facets are built only after that filter.
import type { ArticleKind, Block, Check, Revision as HistoryLine, Source, Stamp, Visibility, Watch } from '../../../contract/idk.js';
import { anchorsOf, assetsNamed, blockProblem, plain, type ValidationContext } from '../../../domain/idk/blocks.js';
import type { Queryable } from '../../../ports/idk/database.js';
import type { PersonName } from '../../../ports/idk/people.js';
import { namesFor } from '../people.js';
import { iso, isoOrNull, UUID } from './http.js';
import { B3, type ArticleSummary, type ArticleView, type ChangeEntry, type ReadingPath, type SearchHit, type TreeNode } from './types.js';

export interface Reader {
  readonly actorId: string;
  readonly audiences: readonly string[];
}

const KINDS: readonly ArticleKind[] = ['guide', 'sop', 'tutorial', 'troubleshooting', 'policy', 'reference', 'onboarding'];
export const isKind = (value: string): value is ArticleKind => (KINDS as readonly string[]).includes(value);

const by = (kind: unknown, id: unknown): string => (kind === 'worker' ? B3 : String(id));

interface SummaryRow {
  id: string; slug: string; kind: ArticleKind; campus: string | null; audience: Visibility;
  current_version: number; first_published_at: unknown; revision_id: string; title: string; summary: string;
  created_at: unknown; author_kind: string; ai_authored: boolean; publisher_kind: string | null;
  node_id: string | null; node_kind: string | null; node_parent: string | null; node_grandparent: string | null;
}

export interface Placed extends ArticleSummary {
  readonly revisionId: string;
  readonly nodeId: string | null;
  /** The node and its ancestors, nearest first. */
  readonly path: readonly string[];
}

const SUMMARY_SQL = `
  SELECT a.id, a.slug, a.kind, a.campus, a.audience, a.current_version, a.first_published_at,
         r.id AS revision_id, r.title, r.summary, r.created_at, r.author_kind, r.ai_authored,
         (SELECT pa.actor_kind FROM idk.publication_audit pa
           WHERE pa.article_id = a.id AND pa.revision_id = r.id ORDER BY pa.generation DESC LIMIT 1) AS publisher_kind,
         n.id AS node_id, n.kind AS node_kind, n.parent_id AS node_parent, p.parent_id AS node_grandparent
  FROM idk.articles a
  JOIN idk.revisions r ON r.article_id = a.id AND r.id = a.published_revision_id
  LEFT JOIN idk.taxonomy_nodes n ON n.id = a.node_id AND n.retired_at IS NULL
  LEFT JOIN idk.taxonomy_nodes p ON p.id = n.parent_id AND p.retired_at IS NULL
  WHERE a.audience = ANY ($1::text[]) AND r.change <> 'contribution'`;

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
    title: row.title,
    summary: row.summary,
    kind: row.kind,
    ...(row.campus === null ? {} : { campus: row.campus }),
    visibility: row.audience,
    ...(category === undefined ? {} : { category }),
    ...(topic === undefined ? {} : { topic }),
    ...(sub === undefined ? {} : { sub }),
    version: row.current_version,
    updatedAt: iso(row.created_at),
    firstPublishedAt: isoOrNull(row.first_published_at),
    aiAuthored: row.ai_authored || row.author_kind === 'worker' || row.publisher_kind === 'worker',
    revisionId: row.revision_id,
    nodeId: row.node_id,
    path,
  };
}

/** Readable, active, published articles, for this reader only. */
export async function readableArticles(tx: Queryable, reader: Reader): Promise<Placed[]> {
  const rows = await tx.query<SummaryRow>(`${SUMMARY_SQL} AND a.state = 'active' ORDER BY lower(r.title), a.slug`, [reader.audiences]);
  return rows.rows.map(place);
}

export const summaryOf = (p: Placed): ArticleSummary => ({
  id: p.id, slug: p.slug, title: p.title, summary: p.summary, kind: p.kind,
  ...(p.campus === undefined ? {} : { campus: p.campus }),
  visibility: p.visibility,
  ...(p.category === undefined ? {} : { category: p.category }),
  ...(p.topic === undefined ? {} : { topic: p.topic }),
  ...(p.sub === undefined ? {} : { sub: p.sub }),
  version: p.version, updatedAt: p.updatedAt, firstPublishedAt: p.firstPublishedAt, aiAuthored: p.aiAuthored,
});

// ------------------------------------------------------------------ tree

interface NodeRow { id: string; kind: TreeNode['kind']; parent_id: string | null; name: string; summary: string; position: number; owned: boolean }

/** The tree, counted after filtering. A node with nothing readable under it is absent. */
export async function tree(tx: Queryable, reader: Reader): Promise<{ categories: TreeNode[]; total: number }> {
  const articles = await readableArticles(tx, reader);
  const nodes = await tx.query<NodeRow>(
    `SELECT id, kind, parent_id, name, summary, position, coalesce(owner_person_id = $1, false) AS owned
     FROM idk.taxonomy_nodes WHERE retired_at IS NULL ORDER BY position, name, id`, [reader.actorId]);
  const counts = new Map<string, number>();
  for (const article of articles) for (const id of article.path) counts.set(id, (counts.get(id) ?? 0) + 1);
  const build = (parent: string | null): TreeNode[] => nodes.rows
    .filter((n) => n.parent_id === parent && (counts.get(n.id) ?? 0) > 0)
    .map((n) => ({
      id: n.id, kind: n.kind, name: n.name, summary: n.summary, count: counts.get(n.id) ?? 0,
      // Only ever about the reader: whether they own this node. Nobody else's ownership is said.
      ...(n.owned ? { owned: true } : {}),
      children: build(n.id),
    }));
  return { categories: build(null).filter((n) => n.kind === 'category'), total: articles.length };
}

/** A node id or an old alias, resolved, if it has something this reader may read. Else null. */
export async function resolveNode(tx: Queryable, reader: Reader, raw: string, articles?: readonly Placed[]): Promise<string | null> {
  const found = await tx.query<{ id: string }>(
    `SELECT n.id FROM idk.taxonomy_nodes n WHERE n.retired_at IS NULL AND (n.id = $1 OR n.id IN
       (SELECT node_id FROM idk.taxonomy_aliases WHERE alias = $1)) LIMIT 1`, [raw]);
  const id = found.rows[0]?.id;
  if (id === undefined) return null;
  const list = articles ?? await readableArticles(tx, reader);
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
    (f.campus === undefined || f.campus === 'all' || (f.campus === 'central' ? a.campus === undefined
      : a.campus === undefined || a.campus === f.campus)) &&
    (f.node === undefined || a.path.includes(f.node)));
}

/**
 * Full-text search over the published revisions of articles this reader may read, and nothing
 * else. The readable set is fixed first; ranking, the limit and snippets only ever see it.
 */
export async function search(tx: Queryable, reader: Reader, query: string, f: Narrow, limit: number): Promise<SearchHit[]> {
  const allowed = narrow(await readableArticles(tx, reader), f);
  if (allowed.length === 0) return [];
  const byRevision = new Map(allowed.map((a) => [a.revisionId, a]));
  const rows = await tx.query<{ revision_id: string; snippet: string }>(
    `WITH readable AS (
       SELECT a.id AS article_id, a.published_revision_id AS revision_id
       FROM idk.articles a
       WHERE a.id = ANY ($1::uuid[]) AND a.state = 'active' AND a.audience = ANY ($2::text[])
         AND a.published_revision_id = ANY ($3::uuid[])
     ), q AS (SELECT websearch_to_tsquery('english', $4) AS q)
     SELECT r.id AS revision_id,
            ts_headline('english', r.summary || ' ' || r.search_text, q.q,
              'StartSel=**, StopSel=**, MaxWords=28, MinWords=10, ShortWord=2, MaxFragments=1, FragmentDelimiter=" … "') AS snippet,
            ts_rank(r.search_document, q.q) AS rank
     FROM readable JOIN idk.revisions r ON r.article_id = readable.article_id AND r.id = readable.revision_id, q
     WHERE r.change <> 'contribution' AND r.search_document @@ q.q
     ORDER BY rank DESC, r.title
     LIMIT $5`,
    [allowed.map((a) => a.id), reader.audiences, allowed.map((a) => a.revisionId), query, limit]);
  const hits: SearchHit[] = [];
  for (const row of rows.rows) {
    const article = byRevision.get(row.revision_id);
    if (article !== undefined) hits.push({ article: summaryOf(article), snippet: row.snippet.replace(/\s+/g, ' ').trim() });
  }
  return hits;
}

// ------------------------------------------------------------------ one article

interface ArticleRow {
  id: string; slug: string; audience: Visibility; campus: string | null; kind: ArticleKind; state: 'active' | 'deprecated' | 'superseded';
  replacement_id: string | null; published_revision_id: string | null; current_version: number;
  watch_state: Watch['state'] | null; watch_reason: string | null;
}

/** An id, slug or old slug, to the article row, if this reader may read it and it is published. */
export async function findReadable(tx: Queryable, reader: Reader, key: string): Promise<ArticleRow | null> {
  const where = UUID.test(key) ? 'a.id = $1::uuid'
    : `(a.slug = $1 OR a.id IN (SELECT article_id FROM idk.article_slug_aliases WHERE slug = $1))`;
  const rows = await tx.query<ArticleRow>(
    `SELECT a.id, a.slug, a.audience, a.campus, a.kind, a.state, a.replacement_id, a.published_revision_id,
            a.current_version, a.watch_state, a.watch_reason
     FROM idk.articles a WHERE ${where} AND a.audience = ANY ($2::text[]) AND a.published_revision_id IS NOT NULL LIMIT 1`,
    [key, reader.audiences]);
  return rows.rows[0] ?? null;
}

/** Only active articles take personal state: stars, answers, ticks, reading. */
export async function findActive(tx: Queryable, reader: Reader, key: string): Promise<ArticleRow | null> {
  const row = await findReadable(tx, reader, key);
  return row?.state === 'active' ? row : null;
}

interface RevisionRow {
  id: string; title: string; summary: string; blocks: unknown; author_kind: string; author_id: string;
  created_at: unknown; version: number; ai_authored: boolean; change: string;
}

export async function loadRevision(tx: Queryable, articleId: string, revisionId: string): Promise<RevisionRow | null> {
  const rows = await tx.query<RevisionRow>(
    `SELECT id, title, summary, blocks, author_kind, author_id, created_at, version, ai_authored, change
     FROM idk.revisions WHERE article_id = $1 AND id = $2`, [articleId, revisionId]);
  return rows.rows[0] ?? null;
}

const asBlocks = (value: unknown): unknown[] => {
  const parsed = typeof value === 'string' ? JSON.parse(value) as unknown : value;
  return Array.isArray(parsed) ? parsed : [];
};

/** Pictures and files this reader may see, among the ones these blocks name. */
async function visibleAssets(tx: Queryable, blocks: readonly unknown[]): Promise<{ images: Set<string>; files: Set<string> }> {
  const named = assetsNamed(blocks);
  const ids = [...named.images, ...named.files];
  const images = new Set<string>();
  const files = new Set<string>();
  if (ids.length === 0) return { images, files };
  const rows = await tx.query<{ id: string; kind: 'image' | 'file' }>(
    `SELECT id, kind FROM idk.assets WHERE id = ANY ($1::text[]) AND state = 'approved'`, [ids]);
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
     SELECT r.version, e.endorsed_at, 'person', e.person_id, 'stamped', ''
       FROM idk.endorsements e JOIN idk.revisions r ON r.article_id = e.article_id AND r.id = e.revision_id
      WHERE e.article_id = $1
     UNION ALL
     SELECT r.version, e.withdrawn_at, 'person', e.person_id, 'stamp-withdrawn', ''
       FROM idk.endorsements e JOIN idk.revisions r ON r.article_id = e.article_id AND r.id = e.revision_id
      WHERE e.article_id = $1 AND e.withdrawn_at IS NOT NULL
     ORDER BY at, version`, [articleId]);
  return rows.rows.map((r) => ({ version: r.version, at: iso(r.at), by: by(r.kind, r.id), action: r.action, note: r.note }));
}

/** Everything a reader needs to render an article, or null when it does not exist for them. */
export async function readArticle(tx: Queryable, reader: Reader, key: string, linkHosts: readonly string[]): Promise<ArticleView | null> {
  const row = await findReadable(tx, reader, key);
  if (row === null || row.published_revision_id === null) return null;
  const revision = await loadRevision(tx, row.id, row.published_revision_id);
  if (revision === null || revision.change === 'contribution') return null;
  const placed = (await tx.query<SummaryRow>(`${SUMMARY_SQL} AND a.id = $2`, [reader.audiences, row.id])).rows[0];
  if (placed === undefined) return null;
  const summary = place(placed);

  const stored = asBlocks(revision.blocks);
  const sources = await sourcesOf(tx, row.id, revision.id);
  const assets = await visibleAssets(tx, stored);
  const ctx: ValidationContext = { ...assets, linkHosts, sourceCount: sources.length };
  // The second line of the boundary: a block that fails now is left out, and the rest still reads.
  const blocks = stored.filter((b) => blockProblem(b, ctx) === null) as Block[];

  const publisher = (await tx.query<{ actor_kind: string; actor_id: string }>(
    `SELECT actor_kind, actor_id FROM idk.publication_audit WHERE article_id = $1 AND revision_id = $2
     ORDER BY generation DESC LIMIT 1`, [row.id, revision.id])).rows[0];
  const stampRow = (await tx.query<{ person_id: string; endorsed_at: unknown; version: number }>(
    `SELECT e.person_id, e.endorsed_at, r.version FROM idk.endorsements e
       JOIN idk.revisions r ON r.article_id = e.article_id AND r.id = e.revision_id
     WHERE e.article_id = $1 AND e.withdrawn_at IS NULL ORDER BY e.endorsed_at DESC LIMIT 1`, [row.id])).rows[0];
  const checkRow = (await tx.query<{ checked_at: unknown; result: Check['result'] }>(
    `SELECT checked_at, result FROM idk.article_checks WHERE article_id = $1 ORDER BY checked_at DESC LIMIT 1`, [row.id])).rows[0];
  const related = await tx.query<{ slug: string }>(
    `SELECT a.slug FROM idk.article_related ar JOIN idk.articles a ON a.id = ar.related_id
     WHERE ar.article_id = $1 AND a.state = 'active' AND a.published_revision_id IS NOT NULL
       AND a.audience = ANY ($2::text[]) ORDER BY ar.position, a.slug`, [row.id, reader.audiences]);
  let replacedBy: string | undefined;
  if (row.state === 'superseded' && row.replacement_id !== null) {
    replacedBy = (await findReadable(tx, reader, row.replacement_id))?.slug;
  }
  const mine = await mineFor(tx, reader, row.id, row.current_version);

  const stamp: Stamp | null = stampRow === undefined ? null
    : { by: stampRow.person_id, at: iso(stampRow.endorsed_at), version: stampRow.version };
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
    ...(row.campus === null ? {} : { campus: row.campus }),
    visibility: row.audience,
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
    anchors: anchorsOf(stored),
    aiAuthored: summary.aiAuthored,
    revisionId: revision.id,
    state: row.state,
    ...(replacedBy === undefined ? {} : { replacedBy }),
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
export async function resolveSection(tx: Queryable, reader: Reader, key: string, anchor: string): Promise<{ canonicalSlug: string; anchor: string } | null> {
  const row = await findReadable(tx, reader, key);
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
export async function readingPaths(tx: Queryable, reader: Reader): Promise<ReadingPath[]> {
  const readable = new Map((await readableArticles(tx, reader)).map((a) => [a.id, a]));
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
export async function changes(tx: Queryable, reader: Reader, before: Date | null, limit: number): Promise<{ entries: ChangeEntry[]; next: string | null; people: PersonName[] }> {
  const readable = new Map((await readableArticles(tx, reader)).map((a) => [a.id, a]));
  if (readable.size === 0) return { entries: [], next: null, people: [] };
  const rows = await tx.query<{ article_id: string; version: number; at: unknown; kind: string; id: string; action: ChangeEntry['action']; note: string }>(
    `SELECT * FROM (
       SELECT r.article_id, r.version, pa.occurred_at AS at, pa.actor_kind AS kind, pa.actor_id AS id, r.change AS action, r.note
         FROM idk.revisions r JOIN idk.publication_audit pa ON pa.article_id = r.article_id AND pa.revision_id = r.id
        WHERE r.change <> 'contribution' AND r.article_id = ANY ($1::uuid[])
       UNION ALL
       SELECT e.article_id, r.version, e.endorsed_at, 'person', e.person_id, 'stamped', ''
         FROM idk.endorsements e JOIN idk.revisions r ON r.article_id = e.article_id AND r.id = e.revision_id
        WHERE e.article_id = ANY ($1::uuid[]) AND e.withdrawn_at IS NULL
     ) entries
     WHERE ($2::timestamptz IS NULL OR at < $2::timestamptz)
     ORDER BY at DESC, version DESC LIMIT $3`,
    [[...readable.keys()], before === null ? null : before.toISOString(), limit + 1]);
  const entries: ChangeEntry[] = [];
  for (const row of rows.rows.slice(0, limit)) {
    const article = readable.get(row.article_id);
    if (article === undefined) continue;
    entries.push({
      article: { id: article.id, slug: article.slug, title: article.title },
      version: row.version, at: iso(row.at), by: by(row.kind, row.id), action: row.action, note: row.note,
    });
  }
  const last = entries.at(-1);
  // Names for the writers and stampers on this page only.
  return { entries, next: rows.rows.length > limit && last !== undefined ? last.at : null, people: await namesFor(tx, entries.map((e) => e.by)) };
}

/** An approved asset's storage key, if this reader may see it. */
export async function readableAsset(tx: Queryable, reader: Reader, id: string): Promise<{ objectKey: string; mediaType: string } | null> {
  const rows = await tx.query<{ object_key: string; media_type: string }>(
    `SELECT object_key, media_type FROM idk.assets WHERE id = $1 AND state = 'approved' AND audience = ANY ($2::text[])`,
    [id, reader.audiences]);
  const row = rows.rows[0];
  return row === undefined ? null : { objectKey: row.object_key, mediaType: row.media_type };
}
