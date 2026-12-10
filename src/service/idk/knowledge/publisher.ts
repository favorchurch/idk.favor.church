// The one door through which text reaches readers (src/ports/idk/publisher.ts). Every path comes
// through `publishInTx`: B3's update, a rollback, a person's contribution once B3 has checked it,
// and an owner's decision on an escalation. It validates whoever is asking, publishes only against
// the version the writer read (compare-and-set), and writes the revision, the pointer, the
// publication audit and the audit log in the caller's one transaction. A refusal writes nothing.
import { randomUUID } from 'node:crypto';
import {
  anchorsOf, assetsNamed, describeIssue, LIMITS, movedAnchors, plainFieldProblem, plainText, validateBlocks, withHeadingIds,
} from '../../../domain/idk/blocks.js';
import type { Principal, Worker } from '../../../ports/idk/access.js';
import type { ActorScope, Database, Queryable } from '../../../ports/idk/database.js';
import type { KnowledgePublisher, PublishInput, PublishOutcome } from '../../../ports/idk/publisher.js';

export const KILL_SWITCH = 'knowledge-publish';

const TIER: Record<string, number> = { 'signed-in': 1, leaders: 2, staff: 3 };

export interface SourceInput {
  readonly sourceId: string;
  readonly sourceVersion: string;
  readonly evidenceId: string;
  readonly collectedAt?: string;
}

/** Everything one publication needs. `author` wrote the text; `actor` publishes it. */
export interface CoreInput {
  readonly actor: Principal;
  readonly author: Principal;
  readonly articleId: string;
  readonly baseRevisionId: string | null;
  readonly title: string;
  readonly summary: string;
  readonly blocks: readonly unknown[];
  readonly change: 'published' | 'updated' | 'corrected' | 'rolled-back';
  readonly note: string;
  readonly sources: readonly SourceInput[];
  readonly rollbackOf?: string;
  /** The text was written by B3, whoever publishes it now. */
  readonly writtenByAi: boolean;
}

const refuse = (reason: Exclude<PublishOutcome, { ok: true }>['reason'], ...detail: string[]): PublishOutcome =>
  ({ ok: false, reason, detail });

export async function killSwitchEngaged(tx: Queryable): Promise<boolean> {
  const rows = await tx.query<{ engaged: boolean }>('SELECT engaged FROM idk.kill_switches WHERE name = $1', [KILL_SWITCH]);
  return rows.rows[0]?.engaged === true;
}

/** The checks every text passes before it may reach readers. Returns words a writer can act on. */
export async function checkPublishable(tx: Queryable, input: {
  readonly actor: Principal;
  readonly audience: string;
  readonly title: string;
  readonly summary: string;
  readonly note: string;
  readonly blocks: readonly unknown[];
  readonly sources: readonly SourceInput[];
}, linkHosts: readonly string[]): Promise<string[]> {
  const problems: string[] = [];
  const title = plainFieldProblem(input.title, 'title', LIMITS.title);
  if (title) problems.push(title);
  if (input.summary !== '') {
    const summary = plainFieldProblem(input.summary, 'summary', LIMITS.summary);
    if (summary) problems.push(summary);
  }
  if (typeof input.note !== 'string' || input.note.length > 1000 || /<\/?[a-z!?][^>]*>/i.test(input.note)) {
    problems.push('The note must be text of at most 1000 characters.');
  }
  if (input.sources.length > 40) problems.push('An article may cite at most 40 sources.');
  for (const s of input.sources) {
    if (typeof s.sourceId !== 'string' || typeof s.sourceVersion !== 'string' || typeof s.evidenceId !== 'string' ||
        s.sourceId === '' || s.evidenceId === '' || s.evidenceId.length > 200 || /^[a-z][a-z0-9+.-]*:/i.test(s.evidenceId)) {
      problems.push('A source must name a registered source and an opaque evidence id, never an address.');
      break;
    }
  }
  const sourceIds = [...new Set(input.sources.map((s) => s.sourceId))];
  if (sourceIds.length > 0 && problems.length === 0) {
    if (input.actor.kind === 'worker') {
      const rows = await tx.query<{ id: string; enabled: boolean; audience_keys: string[] }>(
        'SELECT id, enabled, audience_keys FROM idk.source_registry WHERE id = ANY ($1::text[])', [sourceIds]);
      const known = new Map(rows.rows.map((r) => [r.id, r]));
      for (const id of sourceIds) {
        const source = known.get(id);
        if (source === undefined || !source.enabled) problems.push(`Source ${id} is not a registered, enabled source.`);
        // Being able to read a source is not permission to republish it more widely.
        else if (source.audience_keys.length > 0 && !source.audience_keys.includes(input.audience)) {
          problems.push(`Source ${id} may not be republished to readers at this tier. A person decides that.`);
        }
      }
    } else {
      const rows = await tx.query<{ id: string }>('SELECT id FROM idk.source_registry WHERE id = ANY ($1::text[])', [sourceIds]);
      const known = new Set(rows.rows.map((r) => r.id));
      for (const id of sourceIds) if (!known.has(id)) problems.push(`Source ${id} is not a registered source.`);
    }
  }
  const named = assetsNamed(input.blocks);
  const ids = [...named.images, ...named.files];
  const images = new Set<string>();
  const files = new Set<string>();
  if (ids.length > 0) {
    const rows = await tx.query<{ id: string; kind: 'image' | 'file'; audience: string }>(
      `SELECT id, kind, audience FROM idk.assets WHERE id = ANY ($1::text[]) AND state = 'approved'`, [ids]);
    for (const row of rows.rows) {
      // A picture more restricted than the article would be a hole in the page for its readers.
      if ((TIER[row.audience] ?? 99) > (TIER[input.audience] ?? 0)) continue;
      (row.kind === 'image' ? images : files).add(row.id);
    }
  }
  const issues = validateBlocks(input.blocks, { images, files, linkHosts, sourceCount: input.sources.length });
  problems.push(...issues.map(describeIssue));
  return problems;
}

interface Locked {
  id: string; audience: string; state: string; published_revision_id: string | null; generation: string | number;
  current_version: number; first_published_at: unknown;
}

/**
 * Publishes inside the caller's transaction. On any refusal nothing has been written. The caller's
 * scope decides which row policies apply: the worker role for B3, the app role for an owner.
 */
export async function publishInTx(tx: Queryable, input: CoreInput, now: number, linkHosts: readonly string[]): Promise<PublishOutcome> {
  // A true rollback (back to text that was already published) stays possible with the switch
  // engaged, so a mistake can always be taken back. New text never passes it.
  if (await killSwitchEngaged(tx) && input.rollbackOf === undefined) {
    return refuse('switched-off', 'Publishing is switched off. Nothing was published.');
  }
  const locked = (await tx.query<Locked>(
    `SELECT id, audience, state, published_revision_id, generation, current_version, first_published_at
     FROM idk.articles WHERE id = $1 FOR UPDATE`, [input.articleId])).rows[0];
  if (locked === undefined) return refuse('not-found', 'There is no such article.');
  if (locked.state !== 'active') return refuse('invalid', 'The article is retired. Nothing was published.');
  if ((input.baseRevisionId ?? null) !== locked.published_revision_id) {
    return refuse('stale', 'The article changed since this text was written. Read the current version and try again.');
  }
  const blocks = withHeadingIds(input.blocks);
  const problems = await checkPublishable(tx, { ...input, blocks, audience: locked.audience }, linkHosts);
  if (problems.length > 0) return refuse('invalid', ...problems);

  const at = new Date(now).toISOString();
  const version = locked.current_version + 1;
  const revisionId = randomUUID();
  const generation = Number(locked.generation) + 1;
  const searchText = plainText(blocks);
  const aiAuthored = input.writtenByAi || input.author.kind === 'worker' || input.actor.kind === 'worker';

  await tx.query(
    `INSERT INTO idk.revisions (article_id, id, title, schema_version, blocks, author_kind, author_id, created_at, version,
       summary, change, note, base_revision_id, rollback_of_revision_id, ai_authored, search_text, search_document)
     VALUES ($1, $2, $3, 1, $4::jsonb, $5, $6, $7::timestamptz, $8, $9, $10, $11, $12, $13, $14, $15,
       setweight(to_tsvector('english', $3), 'A') || setweight(to_tsvector('english', $9), 'B') ||
       setweight(to_tsvector('english', $15), 'C'))`,
    [input.articleId, revisionId, input.title, JSON.stringify(blocks), input.author.kind, input.author.id, at, version,
      input.summary, input.change, input.note, input.baseRevisionId, input.rollbackOf ?? null, aiAuthored, searchText]);
  for (const [position, s] of input.sources.entries()) {
    await tx.query(
      `INSERT INTO idk.revision_sources (article_id, revision_id, source_id, source_version, evidence_id, collected_at, position)
       VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7) ON CONFLICT DO NOTHING`,
      [input.articleId, revisionId, s.sourceId, s.sourceVersion, s.evidenceId, s.collectedAt ?? at, position]);
  }
  await tx.query(
    `INSERT INTO idk.revision_contributors (article_id, revision_id, contributor_kind, contributor_id) VALUES ($1, $2, $3, $4)`,
    [input.articleId, revisionId, input.author.kind, input.author.id]);
  await tx.query(
    `UPDATE idk.articles SET published_revision_id = $2, generation = $3, current_version = $4,
       first_published_at = coalesce(first_published_at, $5::timestamptz) WHERE id = $1`,
    [input.articleId, revisionId, generation, version, at]);
  await tx.query(
    `INSERT INTO idk.publication_audit (id, article_id, revision_id, previous_revision_id, generation, action, actor_kind, actor_id, occurred_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz)`,
    [randomUUID(), input.articleId, revisionId, locked.published_revision_id, generation,
      input.change === 'rolled-back' ? 'recover' : 'publish', input.actor.kind, input.actor.id, at]);
  await tx.query(
    `INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id, detail)
     VALUES ($1::timestamptz, $2, $3, $4, 'article', $5, $6::jsonb)`,
    [at, input.actor.kind, input.actor.id, input.change === 'rolled-back' ? 'knowledge.rollback' : 'knowledge.publish',
      input.articleId, JSON.stringify({ revisionId, version, change: input.change })]);
  await keepSectionLinks(tx, input.articleId, locked.published_revision_id, blocks);
  return { ok: true, revisionId, version };
}

/** A heading whose id changed leaves an alias, so a copied link to it still lands. */
async function keepSectionLinks(tx: Queryable, articleId: string, previousRevisionId: string | null, blocks: readonly unknown[]): Promise<void> {
  // Aliases are never deleted (the worker role has no DELETE). An alias that names a live anchor
  // again is harmless: a live anchor is always resolved before any alias.
  const after = anchorsOf(blocks);
  if (previousRevisionId === null) return;
  const previous = (await tx.query<{ blocks: unknown }>(
    'SELECT blocks FROM idk.revisions WHERE article_id = $1 AND id = $2', [articleId, previousRevisionId])).rows[0];
  if (previous === undefined) return;
  const before = anchorsOf(Array.isArray(previous.blocks) ? previous.blocks : JSON.parse(String(previous.blocks)) as unknown[]);
  for (const [old, next] of movedAnchors(before, after)) {
    // Older aliases that led to the moved anchor follow it.
    await tx.query('UPDATE idk.section_aliases SET anchor = $3 WHERE article_id = $1 AND anchor = $2', [articleId, old, next]);
    await tx.query(
      `INSERT INTO idk.section_aliases (article_id, alias, anchor) VALUES ($1, $2, $3)
       ON CONFLICT (article_id, alias) DO UPDATE SET anchor = EXCLUDED.anchor`, [articleId, old, next]);
  }
}

interface RevisionText {
  id: string; title: string; summary: string; blocks: unknown; author_kind: 'person' | 'worker'; author_id: string;
  ai_authored: boolean; version: number; base_revision_id: string | null; note: string;
}

export async function revisionSources(tx: Queryable, articleId: string, revisionId: string): Promise<SourceInput[]> {
  const rows = await tx.query<{ source_id: string; source_version: string; evidence_id: string; collected_at: unknown }>(
    `SELECT source_id, source_version, evidence_id, collected_at FROM idk.revision_sources
     WHERE article_id = $1 AND revision_id = $2 ORDER BY position, source_id, evidence_id`, [articleId, revisionId]);
  return rows.rows.map((r) => ({
    sourceId: r.source_id, sourceVersion: r.source_version, evidenceId: r.evidence_id,
    collectedAt: (r.collected_at instanceof Date ? r.collected_at : new Date(String(r.collected_at))).toISOString(),
  }));
}

const blocksOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : JSON.parse(String(value)) as unknown[]);

/**
 * Rolls back one step: a new version carrying the text of the version before the current one, and
 * the reason. History is never erased; the record keeps both.
 */
export async function rollbackInTx(tx: Queryable, input: {
  readonly actor: Principal; readonly articleId: string; readonly expectedRevisionId: string; readonly reason: string;
}, now: number, linkHosts: readonly string[]): Promise<PublishOutcome> {
  if (typeof input.reason !== 'string' || input.reason.trim() === '' || input.reason.length > 1000) {
    return refuse('invalid', 'A rollback needs a reason of at most 1000 characters.');
  }
  const current = (await tx.query<{ current_version: number; published_revision_id: string | null }>(
    'SELECT current_version, published_revision_id FROM idk.articles WHERE id = $1', [input.articleId])).rows[0];
  if (current === undefined) return refuse('not-found', 'There is no such article.');
  if (current.published_revision_id !== input.expectedRevisionId) {
    return refuse('stale', 'The article changed since the rollback was decided. Nothing was rolled back.');
  }
  const target = (await tx.query<RevisionText>(
    `SELECT id, title, summary, blocks, author_kind, author_id, ai_authored, version, base_revision_id, note
     FROM idk.revisions WHERE article_id = $1 AND change <> 'contribution' AND version < $2
     ORDER BY version DESC LIMIT 1`, [input.articleId, current.current_version])).rows[0];
  if (target === undefined) return refuse('invalid', 'There is no earlier version to roll back to.');
  return publishInTx(tx, {
    actor: input.actor,
    author: { kind: target.author_kind, id: target.author_id },
    articleId: input.articleId,
    baseRevisionId: input.expectedRevisionId,
    title: target.title,
    summary: target.summary,
    blocks: blocksOf(target.blocks),
    change: 'rolled-back',
    note: input.reason,
    sources: await revisionSources(tx, input.articleId, target.id),
    rollbackOf: target.id,
    writtenByAi: target.ai_authored,
  }, now, linkHosts);
}

const workerScope = (worker: Worker): ActorScope => ({ role: 'worker', actorId: worker.id, audiences: [] });

/**
 * The `KnowledgePublisher` port for B3. Person publishing does not come through here: a person's
 * correction goes through a contribution, and an owner's decision through `decideEscalation`,
 * both of which call `publishInTx` in the person's own scope.
 */
export class PostgresKnowledgePublisher implements KnowledgePublisher {
  constructor(private readonly deps: { readonly db: Database; readonly now: () => number; readonly linkHosts: readonly string[] }) {}

  async publish(input: PublishInput): Promise<PublishOutcome> {
    if (input.actor.kind !== 'worker') {
      return refuse('forbidden', 'A person publishes through a contribution or an escalation decision.');
    }
    const worker = input.actor;
    return this.deps.db.transaction(workerScope(worker), (tx) => publishInTx(tx, {
      actor: worker,
      author: worker,
      articleId: input.articleId,
      baseRevisionId: input.baseRevisionId,
      title: input.title,
      summary: input.summary,
      blocks: input.blocks,
      change: input.change,
      note: input.note,
      sources: input.sources,
      writtenByAi: true,
    }, this.deps.now(), this.deps.linkHosts));
  }

  async rollback(input: { actor: Principal; articleId: string; expectedRevisionId: string; reason: string }): Promise<PublishOutcome> {
    if (input.actor.kind !== 'worker') return refuse('forbidden', 'Only B3 rolls back through this door.');
    const worker = input.actor;
    return this.deps.db.transaction(workerScope(worker), (tx) => rollbackInTx(tx, { ...input, actor: worker }, this.deps.now(), this.deps.linkHosts));
  }

  /**
   * Retires an article (deprecated), or replaces it (superseded, with a replacement). Against the
   * revision the caller read. The text and its history stay.
   */
  async deprecate(input: { worker: Worker; articleId: string; expectedRevisionId: string; replacementId: string | null; reason: string }): Promise<PublishOutcome> {
    return this.deps.db.transaction(workerScope(input.worker), async (tx) => {
      const row = (await tx.query<{ published_revision_id: string | null; current_version: number; state: string }>(
        'SELECT published_revision_id, current_version, state FROM idk.articles WHERE id = $1 FOR UPDATE', [input.articleId])).rows[0];
      if (row === undefined) return refuse('not-found', 'There is no such article.');
      if (row.state !== 'active') return refuse('invalid', 'The article is already retired.');
      if (row.published_revision_id !== input.expectedRevisionId) return refuse('stale', 'The article changed. Nothing was retired.');
      if (input.replacementId === input.articleId) return refuse('invalid', 'An article cannot replace itself.');
      await tx.query(
        `UPDATE idk.articles SET state = $2, replacement_id = $3, generation = generation + 1 WHERE id = $1`,
        [input.articleId, input.replacementId === null ? 'deprecated' : 'superseded', input.replacementId]);
      await tx.query(
        `INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id, detail)
         VALUES ($1::timestamptz, 'worker', $2, 'knowledge.deprecate', 'article', $3, $4::jsonb)`,
        [new Date(this.deps.now()).toISOString(), input.worker.id, input.articleId,
          JSON.stringify({ replacementId: input.replacementId, reason: input.reason.slice(0, 1000) })]);
      return { ok: true, revisionId: input.expectedRevisionId, version: row.current_version };
    });
  }

  /**
   * B3 publishes a person's contribution after its check: written by the person, published by B3,
   * against the version the person had open. If that fails, the contribution goes back to its
   * writer with what to fix. A switched-off publisher leaves it waiting.
   */
  async publishContribution(worker: Worker, contributionId: string): Promise<PublishOutcome> {
    return this.deps.db.transaction(workerScope(worker), async (tx) => {
      const row = (await tx.query<RevisionText & { article_id: string; owner_id: string; status: string }>(
        `SELECT c.article_id, c.owner_id, c.status, r.id, r.title, r.summary, r.blocks, r.author_kind, r.author_id,
                r.ai_authored, r.version, r.base_revision_id, r.note
         FROM idk.contributions c JOIN idk.revisions r ON r.article_id = c.article_id AND r.id = c.revision_id
         WHERE c.id = $1 FOR UPDATE OF c`, [contributionId])).rows[0];
      if (row === undefined || row.status !== 'checking') return refuse('not-found', 'There is no contribution waiting.');
      const sources = row.base_revision_id === null ? [] : await revisionSources(tx, row.article_id, row.base_revision_id);
      const outcome = await publishInTx(tx, {
        actor: worker,
        author: { kind: 'person', id: row.owner_id },
        articleId: row.article_id,
        baseRevisionId: row.base_revision_id,
        title: row.title,
        summary: row.summary,
        blocks: blocksOf(row.blocks),
        change: 'corrected',
        note: row.note,
        sources,
        writtenByAi: false,
      }, this.deps.now(), this.deps.linkHosts);
      if (!outcome.ok && outcome.reason === 'switched-off') return outcome;
      const words = outcome.ok ? `Published as version ${outcome.version}.`
        : outcome.reason === 'stale' ? 'The article changed while you were writing. Read the current version and write your correction again.'
          : `Not published. ${outcome.detail.join(' ')}`.slice(0, 2000);
      await tx.query(
        `UPDATE idk.contributions SET status = $2, outcome = $3, updated_at = $4::timestamptz WHERE id = $1`,
        [contributionId, outcome.ok ? 'published' : 'returned', words, new Date(this.deps.now()).toISOString()]);
      return outcome;
    });
  }
}
