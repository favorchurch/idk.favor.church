// A person's own corner of the knowledge base, and the few things a person does to shared
// knowledge: contribute a correction, stamp a version, decide an escalation in a section they own.
// Every function runs inside the person's own transaction (app role), and touches an article only
// after finding it readable for them. Something they may not read answers like something missing.
import { createHash, randomUUID } from 'node:crypto';
import type { Block, Personal } from '../../../contract/idk.js';
import { parseView, withinView, type Campus, type Tier } from '../../../domain/idk/access-v2.js';
import { checklistOf, withHeadingIds } from '../../../domain/idk/blocks.js';
import type { Person } from '../../../ports/idk/access.js';
import type { Queryable } from '../../../ports/idk/database.js';
import { iso, SLUG } from './http.js';
import { checkPublishable, publishInTx, revisionSources, validScope } from './publisher.js';
import { campusNames, findActive, legacyVisibility, loadRevision, readableArticles, summaryOf, type Reader } from './read.js';
import { AudienceSettings, CampusSettings } from './settings.js';
import { B3, type ContributionView, type EscalationView, type MyKnowledge, type Preferences } from './types.js';

export type Result<T> = { readonly ok: true; readonly value: T } |
  { readonly ok: false; readonly error: 'not_found' | 'bad_request' | 'forbidden' | 'stale' | 'invalid' | 'switched_off' | 'already_decided' | 'rate_limit'; readonly detail: string[] };

const fail = <T>(error: Exclude<Result<T>, { ok: true }>['error'], ...detail: string[]): Result<T> => ({ ok: false, error, detail });
const done = <T>(value: T): Result<T> => ({ ok: true, value });

// ------------------------------------------------------------------ stars

export async function star(tx: Queryable, reader: Reader, articleKey: string, at: number): Promise<Result<null>> {
  const article = await findActive(tx, articleKey);
  if (article === null) return fail('not_found');
  await tx.query(
    `INSERT INTO idk.stars (owner_id, article_id, starred_at) VALUES ($1, $2, $3::timestamptz) ON CONFLICT DO NOTHING`,
    [reader.actorId, article.id, new Date(at).toISOString()]);
  return done(null);
}

/**
 * Unstarring never needs the article to be readable: a person may always clear their own state.
 * It takes the same keys as starring: the article's id, its slug, or an old slug.
 */
export async function unstar(tx: Queryable, reader: Reader, articleKey: string): Promise<void> {
  await tx.query(
    `DELETE FROM idk.stars WHERE owner_id = $1 AND (article_id::text = $2
       OR article_id IN (SELECT id FROM idk.articles WHERE slug = $2)
       OR article_id IN (SELECT article_id FROM idk.article_slug_aliases WHERE slug = $2))`,
    [reader.actorId, articleKey]);
}

// ------------------------------------------------------------------ was this useful?

/**
 * One answer per person per article version. Answering again changes it; null takes it back. An
 * answer about a version that is no longer the current one is refused: the question is open again.
 */
export async function answerHelpfulness(tx: Queryable, reader: Reader, articleKey: string, body: Record<string, unknown>, at: number): Promise<Result<null>> {
  const { version, value, note } = body;
  if (!Number.isInteger(version) || (value !== null && value !== 'useful' && value !== 'not')) {
    return fail('bad_request', 'Send { version, value: "useful" | "not" | null, note? }.');
  }
  if (note !== undefined && note !== null && (typeof note !== 'string' || note.length > 2000)) {
    return fail('bad_request', 'A note is text of at most 2000 characters.');
  }
  if (value !== 'not' && typeof note === 'string' && note.trim() !== '') {
    return fail('bad_request', 'A note goes only with "Not useful".');
  }
  const article = await findActive(tx, articleKey);
  if (article === null) return fail('not_found');
  if (version !== article.current_version) return fail('stale', 'The article has changed. Read the current version first.');
  if (value === null) {
    await tx.query('DELETE FROM idk.helpfulness WHERE owner_id = $1 AND article_id = $2 AND version = $3',
      [reader.actorId, article.id, version]);
    return done(null);
  }
  const kept = value === 'not' && typeof note === 'string' && note.trim() !== '' ? note.trim() : null;
  await tx.query(
    `INSERT INTO idk.helpfulness (owner_id, article_id, version, value, note, answered_at)
     VALUES ($1, $2, $3, $4, $5, $6::timestamptz)
     ON CONFLICT (owner_id, article_id, version) DO UPDATE SET value = EXCLUDED.value, note = EXCLUDED.note,
       answered_at = EXCLUDED.answered_at`,
    [reader.actorId, article.id, version, value, kept, new Date(at).toISOString()]);
  return done(null);
}

// ------------------------------------------------------------------ checklist ticks

export async function setTicks(tx: Queryable, reader: Reader, articleKey: string, checklistId: string, body: Record<string, unknown>, at: number): Promise<Result<number[]>> {
  const items = body.items;
  if (!Array.isArray(items) || items.length > 200 || !items.every((n) => Number.isInteger(n) && (n as number) >= 0)) {
    return fail('bad_request', 'Send { items: number[] }.');
  }
  const article = await findActive(tx, articleKey);
  if (article === null || article.published_revision_id === null) return fail('not_found');
  const revision = await loadRevision(tx, article.id, article.published_revision_id);
  const list = revision === null ? null : checklistOf(Array.isArray(revision.blocks) ? revision.blocks : [], checklistId);
  if (list === null) return fail('not_found');
  // A newer version may have shortened the list: ticks kept for items it no longer has are let go,
  // rather than refusing every later tick on it.
  const ticked = [...new Set(items as number[])].filter((n) => n < list.items).sort((a, b) => a - b);
  // Two quick taps on the same checklist would both delete and then both insert, and the second
  // insert would hit the first one's rows. One at a time, per person and checklist.
  await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('idk.ticks:' || $1 || ':' || $2 || ':' || $3, 0))`,
    [reader.actorId, article.id, checklistId]);
  await tx.query('DELETE FROM idk.checklist_ticks WHERE owner_id = $1 AND article_id = $2 AND checklist_id = $3',
    [reader.actorId, article.id, checklistId]);
  for (const item of ticked) {
    await tx.query(
      `INSERT INTO idk.checklist_ticks (owner_id, article_id, checklist_id, item, ticked_at) VALUES ($1, $2, $3, $4, $5::timestamptz)`,
      [reader.actorId, article.id, checklistId, item, new Date(at).toISOString()]);
  }
  return done(ticked);
}

// ------------------------------------------------------------------ reading history

/** Where the person is in an article. Ignored, and nothing stored, while history is paused. */
export async function recordReading(tx: Queryable, reader: Reader, body: Record<string, unknown>, at: number): Promise<Result<{ recorded: boolean }>> {
  const { articleId, version, section, progress } = body;
  if (typeof articleId !== 'string' || !Number.isInteger(version) || (version as number) < 1 ||
      typeof progress !== 'number' || !(progress >= 0 && progress <= 1) ||
      (section !== null && section !== undefined && (typeof section !== 'string' || !SLUG.test(section) || section.length > 80))) {
    return fail('bad_request', 'Send { articleId, version, section, progress } with progress between 0 and 1.');
  }
  // The same lock a preference change takes, so a pause that has been confirmed is never followed
  // by one more entry from a reading that read the old setting.
  await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('idk.preferences:' || $1, 0))`, [reader.actorId]);
  const prefs = await tx.query<{ history_paused: boolean }>('SELECT history_paused FROM idk.preferences WHERE owner_id = $1', [reader.actorId]);
  if (prefs.rows[0]?.history_paused === true) return done({ recorded: false });
  const article = await findActive(tx, articleId);
  if (article === null) return fail('not_found');
  if ((version as number) > article.current_version) return fail('bad_request', 'There is no such version.');
  await tx.query(
    `INSERT INTO idk.reading_history (id, owner_id, article_id, section_key, viewed_at, version, progress)
     VALUES ($1, $2, $3, $4, $5::timestamptz, $6, $7)
     ON CONFLICT (owner_id, article_id) DO UPDATE SET section_key = EXCLUDED.section_key, viewed_at = EXCLUDED.viewed_at,
       version = EXCLUDED.version, progress = EXCLUDED.progress`,
    [randomUUID(), reader.actorId, article.id, section ?? null, new Date(at).toISOString(), version, progress]);
  return done({ recorded: true });
}

export async function clearReading(tx: Queryable, reader: Reader): Promise<void> {
  await tx.query('DELETE FROM idk.reading_history WHERE owner_id = $1', [reader.actorId]);
}

// ------------------------------------------------------------------ preferences

interface PrefRow {
  campus: string | null; history_paused: boolean; suggestions: boolean; rock_usage_personalization: boolean;
  quick_links: string[] | null; signals_off: string[]; dismissed: string[];
}

/** Rock usage is off unless the person turns it on. Campus is their own choice. */
export const DEFAULT_PREFERENCES: Preferences = Object.freeze({
  campus: null, historyPaused: false, suggestions: true, rockUsage: false, quickLinks: null, signalsOff: [], dismissed: [],
});

export async function preferences(tx: Queryable, reader: Reader): Promise<Preferences> {
  const row = (await tx.query<PrefRow>(
    `SELECT campus, history_paused, suggestions, rock_usage_personalization, quick_links, signals_off, dismissed
     FROM idk.preferences WHERE owner_id = $1`, [reader.actorId])).rows[0];
  if (row === undefined) return { ...DEFAULT_PREFERENCES, signalsOff: [], dismissed: [] };
  return {
    campus: row.campus, historyPaused: row.history_paused, suggestions: row.suggestions, rockUsage: row.rock_usage_personalization,
    quickLinks: row.quick_links, signalsOff: row.signals_off, dismissed: row.dismissed,
  };
}

const SIGNAL_KINDS = ['role', 'tenure', 'feature', 'requests'];
const idList = (v: unknown, max: number): v is string[] =>
  Array.isArray(v) && v.length <= max && v.every((x) => typeof x === 'string' && x.length <= 120 && x.trim() !== '');

export async function updatePreferences(tx: Queryable, reader: Reader, body: Record<string, unknown>, at: number): Promise<Result<Preferences>> {
  const allowed = ['campus', 'historyPaused', 'suggestions', 'rockUsage', 'quickLinks', 'signalsOff', 'dismissed', 'dismiss'];
  const unknown = Object.keys(body).filter((k) => !allowed.includes(k));
  if (unknown.length > 0) return fail('bad_request', `Unknown preference: ${unknown.join(', ').slice(0, 80)}.`);
  // A change is merged into what is stored and written back whole, so two at once would each
  // write the other's field back as it was. One at a time, per person.
  await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('idk.preferences:' || $1, 0))`, [reader.actorId]);
  const next = { ...await preferences(tx, reader) };
  if ('campus' in body) {
    // Articles name their campus as people read it ("Manila"), and the page offers those names, so
    // a campus is one of those names. An id is still taken, as before.
    const campus = body.campus;
    if (campus !== null) {
      if (typeof campus !== 'string') return fail('bad_request', 'A campus is a campus name, or null for none.');
      const named = Object.values(campusNames).includes(campus);
      if (!named && (!SLUG.test(campus) || campus.length > 60)) return fail('bad_request', 'A campus is a campus name, or null for none.');
    }
    next.campus = campus;
  }
  for (const key of ['historyPaused', 'suggestions', 'rockUsage'] as const) {
    if (key in body) {
      if (typeof body[key] !== 'boolean') return fail('bad_request', `${key} is true or false.`);
      next[key] = body[key];
    }
  }
  if ('quickLinks' in body) {
    if (body.quickLinks !== null && !idList(body.quickLinks, 20)) return fail('bad_request', 'quickLinks is a list of ids, or null.');
    next.quickLinks = body.quickLinks;
  }
  if ('signalsOff' in body) {
    if (!idList(body.signalsOff, 4) || !body.signalsOff.every((k) => SIGNAL_KINDS.includes(k))) return fail('bad_request', 'Unknown signal kind.');
    next.signalsOff = body.signalsOff;
  }
  if ('dismissed' in body) {
    if (!idList(body.dismissed, 500)) return fail('bad_request', 'dismissed is a list of ids.');
    next.dismissed = body.dismissed;
  }
  // One more suggestion set aside, added to what is stored rather than replacing it, so two tabs
  // each keep theirs. The list keeps the newest 500; the oldest is forgotten first.
  if ('dismiss' in body) {
    const one = body.dismiss;
    if (typeof one !== 'string' || one.trim() === '' || one.length > 120) return fail('bad_request', 'dismiss is one id.');
    next.dismissed = [...next.dismissed.filter((id) => id !== one), one].slice(-500);
  }
  await tx.query(
    `INSERT INTO idk.preferences (owner_id, campus, history_paused, suggestions, rock_usage_personalization, quick_links,
       signals_off, dismissed, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6::text[], $7::text[], $8::text[], $9::timestamptz)
     ON CONFLICT (owner_id) DO UPDATE SET campus = EXCLUDED.campus, history_paused = EXCLUDED.history_paused,
       suggestions = EXCLUDED.suggestions, rock_usage_personalization = EXCLUDED.rock_usage_personalization,
       quick_links = EXCLUDED.quick_links, signals_off = EXCLUDED.signals_off, dismissed = EXCLUDED.dismissed,
       updated_at = EXCLUDED.updated_at`,
    [reader.actorId, next.campus, next.historyPaused, next.suggestions, next.rockUsage, next.quickLinks, next.signalsOff,
      next.dismissed, new Date(at).toISOString()]);
  return done(next);
}

// ------------------------------------------------------------------ the corner

/**
 * The person's corner. Stars, reading, answers and ticks are resolved only for articles they may
 * read now: an article that stopped being theirs to read leaves without a trace.
 */
export async function myKnowledge(tx: Queryable, reader: Reader): Promise<MyKnowledge> {
  const readable = new Map((await readableArticles(tx)).map((a) => [a.id, a]));
  const prefs = await preferences(tx, reader);
  const stars = await tx.query<{ article_id: string }>(
    'SELECT article_id FROM idk.stars WHERE owner_id = $1 ORDER BY starred_at DESC', [reader.actorId]);
  const reading = await tx.query<{ article_id: string; viewed_at: unknown; progress: number; section_key: string | null; version: number | null }>(
    'SELECT article_id, viewed_at, progress, section_key, version FROM idk.reading_history WHERE owner_id = $1 ORDER BY viewed_at DESC',
    [reader.actorId]);
  const useful = await tx.query<{ article_id: string; value: 'useful' | 'not'; version: number; answered_at: unknown }>(
    'SELECT article_id, value, version, answered_at FROM idk.helpfulness WHERE owner_id = $1 ORDER BY version', [reader.actorId]);
  const ticks = await tx.query<{ article_id: string; checklist_id: string; item: number }>(
    'SELECT article_id, checklist_id, item FROM idk.checklist_ticks WHERE owner_id = $1 ORDER BY checklist_id, item', [reader.actorId]);

  const used = new Set<string>();
  const slug = (id: string): string | null => {
    const a = readable.get(id);
    if (a === undefined) return null;
    used.add(id);
    return a.slug;
  };
  const personal: Personal = {
    stars: [], useful: {}, reading: {}, ticks: {},
    historyPaused: prefs.historyPaused, dismissed: prefs.dismissed, signalsOff: prefs.signalsOff as Personal['signalsOff'],
    campus: prefs.campus, rockUsage: prefs.rockUsage, suggestions: prefs.suggestions, quickLinks: prefs.quickLinks,
  };
  for (const row of stars.rows) {
    const s = slug(row.article_id);
    if (s !== null) personal.stars.push(s);
  }
  for (const row of reading.rows) {
    const s = slug(row.article_id);
    if (s !== null) personal.reading[s] = { at: iso(row.viewed_at), progress: row.progress, section: row.section_key, version: row.version ?? 1 };
  }
  for (const row of useful.rows) {
    const s = slug(row.article_id);
    // Ordered by version, so the answer about the latest version a person answered wins.
    if (s !== null) personal.useful[s] = { value: row.value, version: row.version, at: iso(row.answered_at) };
  }
  for (const row of ticks.rows) {
    const s = slug(row.article_id);
    if (s !== null) ((personal.ticks[s] ??= {})[row.checklist_id] ??= []).push(row.item);
  }
  const articles: MyKnowledge['articles'] = {};
  for (const id of used) {
    const a = readable.get(id);
    if (a !== undefined) articles[a.slug] = summaryOf(a);
  }
  return { personal, articles, contributions: await contributionsOf(tx, reader, readable) };
}

async function contributionsOf(tx: Queryable, reader: Reader, readable: ReadonlyMap<string, { slug: string }>): Promise<ContributionView[]> {
  const rows = await tx.query<{ id: string; article_id: string; title: string; status: ContributionView['status']; outcome: string | null;
    version: number | null; base: string | null; updated_at: unknown; summary: string | null; blocks: unknown; note: string | null }>(
    // A correction B3 returned comes back with the writer's own words, so they fix it rather than start again.
    `SELECT c.id, c.article_id, r.title, c.status, c.outcome, b.version, r.base_revision_id AS base, c.updated_at,
       CASE WHEN c.status = 'returned' THEN r.summary END AS summary,
       CASE WHEN c.status = 'returned' THEN r.blocks END AS blocks,
       CASE WHEN c.status = 'returned' THEN r.note END AS note
     FROM idk.contributions c
     JOIN idk.revisions r ON r.article_id = c.article_id AND r.id = c.revision_id
     LEFT JOIN idk.revisions b ON b.article_id = r.article_id AND b.id = r.base_revision_id
     WHERE c.owner_id = $1 ORDER BY c.updated_at DESC LIMIT 100`, [reader.actorId]);
  return rows.rows.map((r) => ({
    id: r.id, articleId: r.article_id, slug: readable.get(r.article_id)?.slug ?? null, title: r.title, status: r.status,
    outcome: r.outcome, from: r.version, at: iso(r.updated_at),
    ...(r.status === 'returned' && Array.isArray(r.blocks) ? { summary: r.summary ?? '', blocks: r.blocks, note: r.note ?? '' } : {}),
  }));
}

// ------------------------------------------------------------------ contributions

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A contribution's id from its writer and the id their page made for it: the same pair, the same id. */
function contributionIdFor(owner: string, clientId: string): string {
  const h = createHash('sha256').update(`idk.contribution:${owner}:${clientId.toLowerCase()}`).digest('hex');
  // Shaped as a version 8 (custom) UUID with the RFC variant bits.
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${((parseInt(h.slice(16, 17), 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * A person's correction, against the revision they had open. It is checked by the same rules as
 * any publication now, and refused with what to fix. A correction that passes waits for B3, which
 * publishes it (written by the person, published by B3) or returns it.
 */
export async function contribute(tx: Queryable, reader: Reader, person: Person, body: Record<string, unknown>, at: number, linkHosts: readonly string[]): Promise<Result<ContributionView>> {
  const { articleId, baseRevisionId, title, summary, blocks, note, audiences, campuses, clientId } = body;
  if (clientId !== undefined && (typeof clientId !== 'string' || !UUID_SHAPE.test(clientId))) {
    return fail('bad_request', 'clientId is a UUID the writer\'s page makes once per correction.');
  }
  if (typeof articleId !== 'string' || typeof baseRevisionId !== 'string' || typeof title !== 'string' ||
      (summary !== undefined && typeof summary !== 'string') || !Array.isArray(blocks) || blocks.length > 400 ||
      (note !== undefined && typeof note !== 'string')) {
    return fail('bad_request', 'Send { articleId, baseRevisionId, title, summary, blocks, note }. New articles are not taken here yet.');
  }
  const article = await findActive(tx, articleId);
  if (article === null || article.published_revision_id === null) return fail('not_found');
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('idk:suggest:' || $1, 0))", [person.id]);
  // The same correction sent again (a double press, a retry after a lost answer) is the one already
  // taken, not a second one that would also count against the day's limit.
  // It is looked for before the article is checked: the article may have changed since the first
  // send, and the writer must not be told to write a correction again that was already taken.
  // Made from the writer and the page's id, so a retry finds the same row and nobody else's id can
  // ever meet it.
  const id = typeof clientId === 'string' ? contributionIdFor(person.id, clientId) : randomUUID();
  if (typeof clientId === 'string') {
    const had = await tx.query<{ owner_id: string; article_id: string; status: string; outcome: string | null; created_at: string | Date; title: string; version: number }>(
      `SELECT c.owner_id, c.article_id, c.status, c.outcome, c.created_at, r.title, r.version
       FROM idk.contributions c JOIN idk.revisions r ON r.article_id = c.article_id AND r.id = c.revision_id
       WHERE c.id = $1 AND c.owner_id = $2`, [id, person.id]);
    const row = had.rows[0];
    if (row !== undefined) {
      if (row.article_id !== article.id) return fail('bad_request', 'That correction id was used for another article.');
      const createdAt = row.created_at instanceof Date ? row.created_at.toISOString() : new Date(row.created_at).toISOString();
      return done({ id, articleId: article.id, slug: article.slug, title: row.title, status: row.status as ContributionView['status'],
        outcome: row.outcome, from: row.version, at: createdAt });
    }
  }
  if (article.published_revision_id !== baseRevisionId) {
    return fail('stale', 'The article changed since you opened it. Read the current version and write your correction again.');
  }
  const view = parseView(reader.knowledge);
  if (view === null) return fail('forbidden');
  const scoped = audiences !== undefined || campuses !== undefined;
  const proposedAudiences = AudienceSettings.safeParse(audiences ?? article.audiences);
  const proposedCampuses = CampusSettings.safeParse(campuses ?? article.campuses);
  if (!proposedAudiences.success || !proposedCampuses.success) return fail('bad_request', 'Choose valid View settings.');
  const scope = { audiences: proposedAudiences.data, campuses: proposedCampuses.data };
  if (!validScope(scope)) return fail('bad_request', 'Choose each setting once.');
  if (scoped && !withinView(view, scope)) return fail('forbidden', 'Suggest changes within your own View.');
  const base = await loadRevision(tx, article.id, baseRevisionId);
  if (base === null) return fail('not_found');
  const sources = await revisionSources(tx, article.id, baseRevisionId);
  const normalized = withHeadingIds(blocks);
  const problems = await checkPublishable(tx, {
    actor: person, articleId: article.id, scope, title, summary: summary ?? '', note: note ?? '', blocks: normalized, sources,
  }, linkHosts);
  if (problems.length > 0) return fail('invalid', ...problems);
  const count = await tx.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM idk.contributions WHERE owner_id = $1 AND created_at >= $2::timestamptz',
    [person.id, new Date(at - 24 * 60 * 60 * 1000).toISOString()]);
  if ((count.rows[0]?.n ?? 0) >= 10) return fail('rate_limit', 'You can send up to 10 suggestions per day.');
  const revisionId = randomUUID();
  const when = new Date(at).toISOString();
  await tx.query(
    `INSERT INTO idk.revisions (article_id, id, title, schema_version, blocks, author_kind, author_id, created_at, version,
       summary, change, note, base_revision_id)
     VALUES ($1, $2, $3, 1, $4::jsonb, 'person', $5, $6::timestamptz, $7, $8, 'contribution', $9, $10)`,
    [article.id, revisionId, title, JSON.stringify(normalized), person.id, when, base.version, summary ?? '', note ?? '', baseRevisionId]);
  await tx.query(
    `INSERT INTO idk.contributions (id, owner_id, article_id, revision_id, status, created_at, updated_at,
        view_scope, proposed_audiences, proposed_campuses)
     VALUES ($1, $2, $3, $4, 'checking', $5::timestamptz, $5::timestamptz, $6::jsonb, $7, $8)`,
    [id, person.id, article.id, revisionId, when, JSON.stringify(view), scoped ? scope.audiences : null, scoped ? scope.campuses : null]);
  return done({ id, articleId: article.id, slug: article.slug, title, status: 'checking', outcome: null, from: base.version, at: when });
}

async function audit(tx: Queryable, actorId: string, action: string, articleId: string, detail: object, at: number): Promise<void> {
  await tx.query(
    `INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id, detail)
     VALUES ($1::timestamptz, 'person', $2, $3, 'article', $4, $5::jsonb)`,
    [new Date(at).toISOString(), actorId, action, articleId, JSON.stringify(detail)]);
}

// ------------------------------------------------------------------ escalations

interface EscalationRow {
  id: string; article_id: string; slug: string; node_id: string | null; audiences: Tier[]; campuses: Campus[]; raised_at: unknown;
  reason: EscalationView['reason']; summary: string; why: string; evidence: unknown; proposal_revision_id: string | null;
  status: 'open' | 'decided'; published_revision_id: string | null; current_version: number;
}

const ESCALATION_SQL = `
  SELECT e.id, e.article_id, a.slug, a.node_id, e.audiences, e.campuses, e.raised_at, e.reason, e.summary, e.why, e.evidence,
         e.proposal_revision_id, e.status, a.published_revision_id, a.current_version
  FROM idk.escalations e JOIN idk.articles a ON a.id = e.article_id
  WHERE a.state IN ('active','outdated') AND idk.can_view(e.campuses,e.audiences)
    AND idk.can_view(a.campuses,a.audiences) AND idk.owns_article(e.article_id)`;

async function viewOf(tx: Queryable, row: EscalationRow): Promise<EscalationView> {
  let proposal: EscalationView['proposal'] = null;
  if (row.proposal_revision_id !== null) {
    const p = (await tx.query<{ id: string; title: string; summary: string; blocks: unknown; author_kind: string; author_id: string; base_version: number | null }>(
      `SELECT r.id, r.title, r.summary, r.blocks, r.author_kind, r.author_id, b.version AS base_version
       FROM idk.revisions r LEFT JOIN idk.revisions b ON b.article_id = r.article_id AND b.id = r.base_revision_id
       WHERE r.article_id = $1 AND r.id = $2`, [row.article_id, row.proposal_revision_id])).rows[0];
    if (p !== undefined) {
      proposal = {
        revisionId: p.id, title: p.title, summary: p.summary, blocks: (Array.isArray(p.blocks) ? p.blocks : []) as Block[],
        writtenBy: p.author_kind === 'worker' ? B3 : p.author_id, from: p.base_version,
      };
    }
  }
  return {
    id: row.id, articleId: row.article_id, slug: row.slug, topic: row.node_id, visibility: legacyVisibility(row.audiences),
    audiences: row.audiences, campuses: row.campuses, raisedAt: iso(row.raised_at),
    reason: row.reason, summary: row.summary, why: row.why, evidence: Array.isArray(row.evidence) ? row.evidence : [],
    currentRevisionId: row.published_revision_id, currentVersion: row.current_version, proposal, status: row.status,
  };
}

/** Open escalations in sections this person owns, about articles they may read. Usually empty. */
export async function escalations(tx: Queryable): Promise<EscalationView[]> {
  const rows = await tx.query<EscalationRow>(`${ESCALATION_SQL} AND e.status = 'open' ORDER BY e.raised_at`);
  const out: EscalationView[] = [];
  for (const row of rows.rows) out.push(await viewOf(tx, row));
  return out;
}

/**
 * The owner decides: publish the proposal, or keep the current version. The decision names the
 * version the owner had on screen. If that is no longer the current one, nothing is decided.
 */
export async function decideEscalation(tx: Queryable, reader: Reader, person: Person, id: string, body: Record<string, unknown>, at: number, linkHosts: readonly string[]): Promise<Result<{ decision: 'publish' | 'keep'; version: number }>> {
  const { choice, note, sawRevisionId } = body;
  if ((choice !== 'publish' && choice !== 'keep') || typeof sawRevisionId !== 'string' ||
      (note !== undefined && (typeof note !== 'string' || note.length > 1000))) {
    return fail('bad_request', 'Send { choice: "publish" | "keep", sawRevisionId, note? }.');
  }
  const row = (await tx.query<EscalationRow>(`${ESCALATION_SQL} AND e.id::text = $1 FOR UPDATE OF e`, [id])).rows[0];
  if (row === undefined) return fail('not_found');
  if (row.status !== 'open') return fail('already_decided', 'This was already decided.');
  if (row.published_revision_id !== sawRevisionId) {
    return fail('stale', 'The article has moved on since you looked. Look again before you decide.');
  }
  let version = row.current_version;
  if (choice === 'publish') {
    if (row.proposal_revision_id === null) return fail('invalid', 'There is no proposal to publish.');
    const proposal = (await tx.query<{ title: string; summary: string; blocks: unknown; author_kind: 'person' | 'worker'; author_id: string; authorship: string | null; note: string; base_revision_id: string | null }>(
      'SELECT title, summary, blocks, author_kind, author_id, authorship, note, base_revision_id FROM idk.revisions WHERE article_id = $1 AND id = $2',
      [row.article_id, row.proposal_revision_id])).rows[0];
    if (proposal === undefined) return fail('not_found');
    // A proposal written against an older version would undo whatever was published since. The
    // owner seeing the current version is not enough: the proposal must have been written on it too.
    if (proposal.base_revision_id !== row.published_revision_id) {
      return fail('stale', 'This proposal was written against an older version. Ask for it to be written again on the current one.');
    }
    const outcome = await publishInTx(tx, {
      actor: person,
      author: person,
      ...(reader.knowledge === undefined ? {} : { access: reader.knowledge }),
      articleId: row.article_id,
      baseRevisionId: sawRevisionId,
      title: proposal.title,
      summary: proposal.summary,
      blocks: Array.isArray(proposal.blocks) ? proposal.blocks : [],
      change: 'updated',
      note: typeof note === 'string' && note.trim() !== '' ? note : proposal.note,
      sources: await revisionSources(tx, row.article_id, row.proposal_revision_id),
      writtenByAi: proposal.authorship === 'fully-ai' || proposal.authorship === 'partially-ai' || proposal.author_kind === 'worker',
    }, at, linkHosts);
    if (!outcome.ok) {
      const error = outcome.reason === 'stale' ? 'stale' : outcome.reason === 'switched-off' ? 'switched_off'
        : outcome.reason === 'invalid' ? 'invalid' : outcome.reason === 'forbidden' ? 'forbidden' : 'not_found';
      return fail(error, ...outcome.detail);
    }
    await tx.query(
      `INSERT INTO idk.revision_contributors (article_id, revision_id, contributor_kind, contributor_id)
       VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [row.article_id, outcome.revisionId, proposal.author_kind, proposal.author_id]);
    version = outcome.version;
  }
  // Clear the watch while the escalation is still open: the owner may write only while deciding.
  await tx.query(`UPDATE idk.articles SET watch_state = NULL, watch_reason = NULL WHERE id = $1 AND watch_state = 'escalated'`, [row.article_id]);
  await tx.query(
    `UPDATE idk.escalations SET status = 'decided', decided_by = $2, decided_at = $3::timestamptz, decision = $4,
       decision_note = $5, decided_against_revision_id = $6 WHERE id = $1`,
    [row.id, reader.actorId, new Date(at).toISOString(), choice, typeof note === 'string' ? note : null, sawRevisionId]);
  await audit(tx, reader.actorId, 'knowledge.decide', row.article_id, { escalationId: row.id, choice, sawRevisionId }, at);
  return done({ decision: choice, version });
}
