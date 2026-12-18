import type { B3Kind } from '../../../domain/idk/activity.js';
import type { Database } from '../../../ports/idk/database.js';
import type { PersonContext, RequestAuthenticator } from '../../../ports/idk/request-context.js';
import { jsonResponse, type RouteDefinition } from '../../router.js';
import { personRoute, personScope } from '../steward/http.js';

/**
 * `GET /v1/b3/activity?after=`: what B3 is doing now, for this person. Only live events about
 * articles this person may read: a kind, an article id and an expiry. Never a title, a source, a
 * conversation, a person or a raw log. One event per article, the newest. Nothing live, or
 * nothing this person may see, is the same answer: idle.
 *
 * Every poll returns every live event this person may see, not only those issued after the
 * cursor: B3 stamps its own issue times, so an event can arrive after a later-issued one about
 * another article, or share its millisecond with the one before it, and a filter on the cursor
 * would hide it for good. Events live 30 seconds at most, so this stays small. Each item carries its
 * own issue time, which the page uses to skip what it already showed.
 *
 * The cursor is the issue time of the newest event returned, not a counter, so a viewer cannot
 * count events about articles they may not read from gaps between cursors. It never goes back.
 */
export interface ActivityItem {
  readonly articleId: string;
  readonly kind: B3Kind;
  readonly issuedAt: number;
  readonly expiresAt: number;
}

export interface ActivityFeed {
  readonly items: readonly ActivityItem[];
  readonly idle: boolean;
  readonly cursor: number;
}

export async function activityFor(db: Database, person: PersonContext, after: number, now: number): Promise<ActivityFeed> {
  if (person.audiences.length === 0) return { items: [], idle: true, cursor: after };
  return db.transaction(personScope(person), async (tx) => {
    const rows = await tx.query<{ article_id: string; kind: B3Kind; issued_at: string | Date; expires_at: string | Date }>(
      `SELECT DISTINCT ON (e.article_id) e.article_id, e.kind, e.issued_at, e.expires_at
       FROM idk.activity_events e
       JOIN idk.articles a ON a.id = e.article_id AND a.state IN ('active','outdated') AND idk.can_view(a.campuses, a.audiences)
       JOIN idk.revisions r ON r.article_id = a.id AND r.id = a.published_revision_id AND idk.can_view(r.campuses, r.audiences)
       WHERE e.expires_at > $1::timestamptz
       ORDER BY e.article_id, e.issued_at DESC, e.seq DESC`,
      [new Date(now).toISOString()]);
    let cursor = after;
    const items = rows.rows.map((row) => {
      const issuedAt = new Date(row.issued_at).getTime();
      cursor = Math.max(cursor, issuedAt);
      return { articleId: row.article_id, kind: row.kind, issuedAt, expiresAt: new Date(row.expires_at).getTime() };
    }).sort((a, b) => (a.articleId < b.articleId ? -1 : 1));
    return { items, idle: items.length === 0, cursor };
  });
}

export function b3ActivityRoutes(options: { db: Database; auth: RequestAuthenticator; clock: () => number }): RouteDefinition[] {
  return [{
    pattern: '/v1/b3/activity',
    methods: {
      GET: personRoute(options.auth, null, async (person, request) => {
        const raw = new URL(request.url).searchParams.get('after');
        const after = raw !== null && /^\d{1,15}$/.test(raw) ? Number(raw) : 0;
        return jsonResponse(200, await activityFor(options.db, person, after, options.clock()));
      }),
    },
  }];
}
