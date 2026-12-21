import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { GapResolution, GapStatus, GapTriage } from '../../../domain/idk/steward.js';
import type { ActorScope, Database, Queryable } from '../../../ports/idk/database.js';
import type { PersonContext, RequestAuthenticator } from '../../../ports/idk/request-context.js';
import { jsonResponse, type RouteDefinition, type RouteParams } from '../../router.js';
import { at as sealedAt, unlessWithheld, type Sealer } from '../sealing.js';
import type { StewardConfig } from '../steward/config.js';
import { fail, iso, personRoute, readJson, UUID, uuidParam } from '../steward/http.js';
import type { GapPayload } from './intake.js';

/**
 * The operator's view of questions people chose to send to B3 (founder decision #58): for a person
 * with the `operate` capability (Marco). It shows only what each asker confirmed sending, never
 * their conversation, never a file they did not tick, and never their name: the payload's `from`
 * is left out. A question that was taken back, or closed and deleted, shows no content at all.
 * An operator may add an answer; Bananabot reads it through its control plane, and the asker sees
 * it only if Bananabot publishes or follows up with it.
 *
 * Everyone else gets `404`: for them the address does not exist. Every read and write is audited
 * as the operator.
 *
 * The database cannot see capabilities, so the service checks `operate` and then works in the
 * operator scope: the `idk_worker` login, with the operator's own person id as actor. Migration
 * 0010's policies let that actor add answers in its own name and append `admin.*` audit rows as
 * itself, and nothing else new.
 *
 * Payloads and answers are sealed (migration 0013). The service opens them here for the operator;
 * a payload or answer that will not open (moved, tampered) is withheld, never shown in part.
 */

export const OPERATE = 'operate';

export interface AdminGapOptions {
  readonly db: Database;
  readonly auth: RequestAuthenticator;
  readonly serviceOrigin: string | null;
  readonly clock: () => number;
  readonly config: Pick<StewardConfig, 'operatorAnswersPerDay'>;
  readonly sealer: Sealer;
}

interface CaseRow {
  id: string;
  status: GapStatus;
  resolution: GapResolution | null;
  triage: GapTriage | null;
  payload: GapPayload | null;
  cleared_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
  expected_by: string | Date | null;
  answers: number | string;
}

type StoredCase = Omit<CaseRow, 'payload'> & { payload_enc: Uint8Array | null; asker_id: string | null };

// The asker's id is read only to open the payload (it is bound to them); it is never shown.
const CASE_SELECT = `SELECT c.id, c.status, c.resolution, c.triage, c.payload_enc, r.owner_id AS asker_id, c.cleared_at,
    c.created_at, c.updated_at, c.expected_by, (SELECT count(*) FROM idk.gap_answers a WHERE a.case_id = c.id) AS answers
  FROM idk.gap_cases c LEFT JOIN idk.gap_receipts r ON r.id = c.receipt_id`;

/** The case with its payload opened, or null when a kept payload will not open. */
async function openCase(sealer: Sealer, row: StoredCase): Promise<CaseRow | null> {
  const { payload_enc: sealed, asker_id: asker, ...rest } = row;
  if (sealed === null) return { ...rest, payload: null };
  if (asker === null) return null;
  const payload = await unlessWithheld(() => sealer.openJson<GapPayload>(sealed, sealedAt.casePayload(asker, row.id)));
  return payload === null ? null : { ...rest, payload };
}

interface StoredAnswer { id: string; case_id: string; contributor_id: string; body_enc: Uint8Array | null; links: string[];
  created_at: string | Date }

/** The answers on a case that open, oldest first. */
export async function openAnswers(tx: Queryable, sealer: Sealer, caseId: string) {
  const rows = await tx.query<StoredAnswer>(
    'SELECT id, case_id, contributor_id, body_enc, links, created_at FROM idk.gap_answers WHERE case_id = $1 ORDER BY created_at, id',
    [caseId]);
  const answers: { id: string; contributor_id: string; body: string; links: string[]; created_at: string | Date }[] = [];
  for (const { body_enc: sealed, case_id: kase, ...row } of rows.rows) {
    const body = await unlessWithheld(() => sealer.openText(sealed, sealedAt.answerBody(row.contributor_id, kase, row.id)));
    if (body !== null) answers.push({ ...row, body });
  }
  return answers;
}

const Answer = z.object({
  body: z.string().trim().min(1).max(8000),
  links: z.array(z.string().url().max(2000).refine((u) => u.startsWith('https://'), 'https only')).max(10).default([]),
}).strict();

function operatorScope(person: PersonContext): ActorScope {
  return { role: 'worker', actorId: person.principal.id, audiences: [] };
}

/** What the asker confirmed, without who they are. Nothing at all once it is no longer kept. */
function shown(row: CaseRow) {
  const kept = row.cleared_at === null && row.payload !== null;
  const payload = kept ? row.payload : null;
  return {
    id: row.id,
    status: row.status,
    resolution: row.resolution,
    triage: row.triage,
    kept,
    sentAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    expectedBy: iso(row.expected_by),
    answers: Number(row.answers),
    shared: payload === null ? null : {
      kind: payload.shared,
      summary: payload.summary,
      messages: payload.messages,
      files: payload.files.map((f) => ({ name: f.name, size: f.size, kind: f.kind })),
    },
  };
}

async function audit(tx: Queryable, person: PersonContext, now: string, action: string, targetId: string,
  detail: Record<string, unknown> = {}): Promise<void> {
  await tx.query(`INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id, detail)
    VALUES ($1::timestamptz, 'person', $2, $3, 'gap_case', $4, $5::jsonb)`,
  [now, person.principal.id, action, targetId, JSON.stringify(detail)]);
}

/** At most this many more cases sent at the same instant as a full page's last one join that page. */
const TIED_MAX = 1000;

export class AdminGaps {
  constructor(private readonly options: AdminGapOptions) {}

  #now(): string {
    return new Date(this.options.clock()).toISOString();
  }

  async list(person: PersonContext, filter: { status: GapStatus | null; before: string | null; limit: number }) {
    return this.options.db.transaction(operatorScope(person), async (tx) => {
      const rows = (await tx.query<StoredCase>(
        `${CASE_SELECT} WHERE ($1::text IS NULL OR c.status = $1) AND ($2::timestamptz IS NULL OR c.created_at < $2::timestamptz)
         ORDER BY c.created_at DESC, c.id LIMIT $3`, [filter.status, filter.before, filter.limit])).rows;
      // A full page takes every case sent at the same instant as its last one, so `before` misses none.
      const full = rows.length === filter.limit;
      const last = rows.at(-1);
      if (full && last !== undefined) {
        rows.push(...(await tx.query<StoredCase>(
          `${CASE_SELECT} WHERE ($1::text IS NULL OR c.status = $1) AND c.created_at = $2::timestamptz AND c.id > $3
           ORDER BY c.id LIMIT ${TIED_MAX}`, [filter.status, last.created_at, last.id])).rows);
      }
      await audit(tx, person, this.#now(), 'admin.gap.list', 'list', { status: filter.status, count: rows.length });
      const opened: CaseRow[] = [];
      for (const row of rows) {
        const kase = await openCase(this.options.sealer, row);
        if (kase !== null) opened.push(kase);
      }
      // The next page follows the rows read, not the rows that opened: one that will not open is
      // left out of this page without ending the list.
      const end = rows.at(-1);
      return { gaps: opened.map(shown), next: full && end !== undefined ? new Date(end.created_at).toISOString() : null };
    });
  }

  async read(person: PersonContext, caseId: string) {
    return this.options.db.transaction(operatorScope(person), async (tx) => {
      const stored = (await tx.query<StoredCase>(`${CASE_SELECT} WHERE c.id = $1`, [caseId])).rows[0];
      const row = stored === undefined ? null : await openCase(this.options.sealer, stored);
      if (row === null) return fail(404, 'not_found');
      const answers = await openAnswers(tx, this.options.sealer, caseId);
      await audit(tx, person, this.#now(), 'admin.gap.read', caseId);
      return {
        gap: shown(row),
        answers: answers.map((a) => ({ id: a.id, mine: a.contributor_id === person.principal.id, body: a.body,
          links: a.links, createdAt: iso(a.created_at) })),
      };
    });
  }

  async answer(person: PersonContext, caseId: string, input: { body: string; links: readonly string[] }) {
    const { db, clock, config, sealer } = this.options;
    return db.transaction(operatorScope(person), async (tx) => {
      // Locked for writing, not shared: the answer updates this row below, and two answers each
      // holding a share lock would wait on each other until Postgres aborted one.
      const found = await tx.query<{ kept: boolean; view_scope: unknown }>(
        `SELECT cleared_at IS NULL AND (payload IS NOT NULL OR payload_enc IS NOT NULL) AS kept, view_scope FROM idk.gap_cases
         WHERE id = $1 FOR NO KEY UPDATE`, [caseId]);
      const kase = found.rows[0];
      if (kase === undefined) return fail(404, 'not_found');
      if (!kase.kept) return fail(409, 'not_kept', ['This question was taken back or closed. There is nothing to answer.']);
      const now = clock();
      // One count at a time per operator: answers to different cases lock different rows, so two at
      // once could each see room under the daily limit and both go in.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('idk.gap-answer:' || $1, 0))`, [person.principal.id]);
      const recent = await tx.query<{ n: number | string }>(
        'SELECT count(*) AS n FROM idk.gap_answers WHERE contributor_id = $1 AND created_at > $2::timestamptz',
        [person.principal.id, new Date(now - 24 * 3_600_000).toISOString()]);
      if (Number(recent.rows[0]?.n ?? 0) >= config.operatorAnswersPerDay) fail(429, 'too_many');
      const id = randomUUID();
      const at = new Date(now).toISOString();
      await tx.query(`INSERT INTO idk.gap_answers (id, case_id, contributor_id, body_enc, key_id, links, created_at, view_scope)
        VALUES ($1, $2, $3, $4, $5, $6::text[], $7::timestamptz, $8::jsonb)`,
      [id, caseId, person.principal.id, await sealer.text(input.body, sealedAt.answerBody(person.principal.id, caseId, id)),
        sealer.keyId, [...input.links], at, JSON.stringify(kase.view_scope ?? null)]);
      await tx.query('UPDATE idk.gap_cases SET updated_at = $2::timestamptz WHERE id = $1', [caseId, at]);
      await audit(tx, person, at, 'admin.gap.answer', caseId, { answer: id, links: input.links.length });
      return { id, caseId, createdAt: at };
    });
  }
}

const STATUSES = new Set<string>(['received', 'researching', 'answered', 'working', 'closed', 'withdrawn']);

export function adminGapRoutes(options: AdminGapOptions): RouteDefinition[] {
  const admin = new AdminGaps(options);
  const { auth, serviceOrigin } = options;
  /** For anyone without `operate`, the address does not exist. */
  const operator = (handle: (person: PersonContext, request: Request, params: RouteParams) => Promise<Response>) =>
    personRoute(auth, serviceOrigin, async (person, request, params) => {
      if (!person.capabilities.has(OPERATE)) return jsonResponse(404, { error: 'not_found' });
      return handle(person, request, params);
    });
  return [
    {
      pattern: '/v1/admin/gaps',
      methods: {
        GET: operator(async (person, request) => {
          const url = new URL(request.url);
          const status = url.searchParams.get('status');
          if (status !== null && !STATUSES.has(status)) fail(400, 'invalid_request', ['status']);
          const before = url.searchParams.get('before');
          const year = before === null ? 0 : new Date(before).getUTCFullYear();
          // A date Postgres cannot store is refused here, not passed on to fail there as an outage.
          if (before !== null && (Number.isNaN(Date.parse(before)) || year < 1 || year > 9999)) fail(400, 'invalid_request', ['before']);
          const raw = Number(url.searchParams.get('limit') ?? '50');
          const limit = Number.isInteger(raw) && raw > 0 ? Math.min(raw, 200) : 50;
          return jsonResponse(200, await admin.list(person, { status: status as GapStatus | null,
            before: before === null ? null : new Date(before).toISOString(), limit }));
        }),
      },
    },
    {
      pattern: '/v1/admin/gaps/:id',
      methods: {
        GET: operator(async (person, _request, params) => jsonResponse(200, await admin.read(person, uuidParam(params, 'id')))),
      },
    },
    {
      pattern: '/v1/admin/gaps/:id/answers',
      methods: {
        POST: operator(async (person, request, params) => {
          const id = params['id'] ?? '';
          if (!UUID.test(id)) fail(404, 'not_found');
          const parsed = Answer.safeParse(await readJson(request, 32_768));
          if (!parsed.success) fail(400, 'invalid_request', parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`));
          return jsonResponse(201, await admin.answer(person, id.toLowerCase(), parsed.data));
        }),
      },
    },
  ];
}
