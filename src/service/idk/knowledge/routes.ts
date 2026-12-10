// The knowledge routes of the API map (docs/architecture/idk-api.md, "Knowledge"). Person routes
// only: a verified session, decided before anything is read; 401 with nothing else when signed out;
// 404 for anything the caller may not read, exactly like something that does not exist.
import { z } from 'zod';
import { edits } from '../../../domain/idk/access-v2.js';
import type { PublishOutcome } from '../../../ports/idk/publisher.js';
import type { Database, Queryable } from '../../../ports/idk/database.js';
import type { PersonContext, RequestAuthenticator } from '../../../ports/idk/request-context.js';
import type { RouteDefinition } from '../../router.js';
import {
  badRequest, conflict, forbidden, invalid, noContent, notFound, ok, personRoute, personScope, readJson, SLUG,
} from './http.js';
import {
  answerHelpfulness, clearReading, contribute, decideEscalation, endorse, escalations, myKnowledge, preferences,
  recordReading, setTicks, star, unstar, updatePreferences, withdrawStamp, type Result,
} from './personal.js';
import {
  campusOf, changes, findReadable, isKind, narrow, readableArticles, readableAsset, readArticle, readingPaths, resolveNode, resolveSection, search,
  summaryOf, tree, type Narrow, type Reader,
} from './read.js';
import { jsonResponse } from '../../router.js';
import { publishInTx, revisionSources, rollbackInTx } from './publisher.js';
import { AuthorshipSetting, SettingsBody } from './settings.js';
import { namesFor } from '../people.js';

/** Reads an approved asset's bytes. Bound when object storage is provisioned (ADR 0019, item 4). */
export interface AssetObjects {
  read(objectKey: string): Promise<Uint8Array | null>;
}

export interface KnowledgeRouteDeps {
  readonly db: Database;
  readonly auth: RequestAuthenticator;
  readonly now: () => number;
  /** Outside hosts an article may link to. A placeholder list until the founder settles it. */
  readonly linkHosts: readonly string[];
  /** Absent until object storage exists: the asset route then answers 404. */
  readonly objects?: AssetObjects;
}

const SMALL = 8 * 1024;
const ARTICLE_BODY = 512 * 1024;

const readerOf = (person: PersonContext): Reader => ({ actorId: person.principal.id, audiences: person.audiences, ...(person.knowledge === undefined ? {} : { knowledge: person.knowledge }) });

function answer<T>(result: Result<T>, success: (value: T) => Response): Response {
  if (result.ok) return success(result.value);
  switch (result.error) {
    case 'not_found': return notFound();
    case 'forbidden': return forbidden();
    case 'bad_request': return badRequest(result.detail);
    case 'invalid': return invalid(result.detail);
    case 'stale': return conflict('stale', result.detail);
    case 'already_decided': return conflict('already_decided', result.detail);
    case 'rate_limit': return jsonResponse(429, { error: 'rate_limit', detail: result.detail });
    case 'switched_off': return jsonResponse(503, { error: 'switched_off', detail: result.detail });
  }
}

function narrowFrom(url: URL): Narrow | null {
  const kind = url.searchParams.get('kind');
  const campus = url.searchParams.get('campus');
  if (kind !== null && kind !== '' && kind !== 'all' && !isKind(kind)) return null;
  if (campus !== null && campus !== '' && campus !== 'all' && campus !== 'central' && campusOf(campus) === undefined) return null;
  return {
    ...(kind !== null && kind !== '' && kind !== 'all' && isKind(kind) ? { kind } : {}),
    ...(campus !== null && campus !== '' ? { campus: campusOf(campus) ?? campus } : {}),
  };
}

const EditBody = z.object({
  baseRevisionId: z.uuid(),
  title: z.string().trim().min(1).max(200),
  summary: z.string().max(600),
  blocks: z.array(z.unknown()).max(400),
  note: z.string().max(1000).default(''),
  settings: SettingsBody.extend({ authorship: AuthorshipSetting }),
}).strict();
const RollbackBody = z.object({ expectedRevisionId: z.uuid(), reason: z.string().trim().min(1).max(1000) }).strict();

function published(outcome: PublishOutcome): Response {
  if (outcome.ok) return ok(outcome);
  switch (outcome.reason) {
    case 'forbidden': return forbidden();
    case 'not-found': return notFound();
    case 'invalid': return invalid(outcome.detail);
    case 'stale': return conflict('stale', outcome.detail);
    case 'switched-off': return jsonResponse(503, { error: 'switched_off', detail: outcome.detail });
  }
}

export function createKnowledgeRoutes(deps: KnowledgeRouteDeps): RouteDefinition[] {
  const { db, auth, now, linkHosts } = deps;
  const route = (handler: Parameters<typeof personRoute>[1]) => personRoute(auth, handler);
  const inScope = <T>(person: PersonContext, work: (tx: Queryable) => Promise<T>): Promise<T> =>
    db.transaction(personScope(person), work);
  const can = (person: PersonContext, capability: Parameters<PersonContext['capabilities']['has']>[0]) => person.capabilities.has(capability);

  return [
    // ---------------------------------------------------------------- reading the knowledge base
    {
      pattern: '/v1/knowledge/tree',
      methods: { GET: route(async (_request, _params, person) => ok(await inScope(person, (tx) => tree(tx, readerOf(person))))) },
    },
    {
      pattern: '/v1/knowledge/index',
      methods: {
        GET: route(async (request, _params, person) => {
          const url = new URL(request.url);
          const filter = narrowFrom(url);
          if (filter === null) return badRequest(['Unknown kind or campus.']);
          const rawNode = url.searchParams.get('node');
          return inScope(person, async (tx) => {
            const all = await readableArticles(tx);
            let node: string | undefined;
            if (rawNode !== null && rawNode !== '') {
              const resolved = await resolveNode(tx, rawNode, all);
              // A node with nothing this reader may read answers like one that does not exist.
              if (resolved === null) return notFound();
              node = resolved;
            }
            const articles = narrow(all, { ...filter, ...(node === undefined ? {} : { node }) }).map(summaryOf);
            return ok({ ...(node === undefined ? {} : { node }), articles });
          });
        }),
      },
    },
    {
      pattern: '/v1/knowledge/search',
      methods: {
        GET: route(async (request, _params, person) => {
          const url = new URL(request.url);
          const q = (url.searchParams.get('q') ?? '').trim();
          const filter = narrowFrom(url);
          const limitRaw = Number(url.searchParams.get('limit') ?? '10');
          if (filter === null || q.length > 300 || !Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 25) {
            return badRequest(['q is at most 300 characters; limit is 1 to 25.']);
          }
          if (q === '') return ok({ hits: [] });
          return ok({ hits: await inScope(person, (tx) => search(tx, q, filter, limitRaw)) });
        }),
      },
    },
    {
      pattern: '/v1/knowledge/articles/:slug',
      methods: {
        GET: route(async (_request, params, person) => {
          const view = await inScope(person, (tx) => readArticle(tx, readerOf(person), params.slug ?? '', linkHosts));
          return view === null ? notFound() : ok(view);
        }),
      },
    },
    {
      pattern: '/v1/knowledge/articles/:slug/sections/:anchor',
      methods: {
        GET: route(async (_request, params, person) => {
          const found = await inScope(person, (tx) => resolveSection(tx, params.slug ?? '', params.anchor ?? ''));
          return found === null ? notFound() : ok(found);
        }),
      },
    },
    {
      pattern: '/v1/knowledge/paths',
      methods: { GET: route(async (_request, _params, person) => ok({ paths: await inScope(person, (tx) => readingPaths(tx)) })) },
    },
    {
      pattern: '/v1/knowledge/paths/:id',
      methods: {
        GET: route(async (_request, params, person) => {
          const paths = await inScope(person, (tx) => readingPaths(tx));
          const path = paths.find((p) => p.id === params.id);
          return path === undefined ? notFound() : ok(path);
        }),
      },
    },
    {
      pattern: '/v1/knowledge/changes',
      methods: {
        GET: route(async (request, _params, person) => {
          const raw = new URL(request.url).searchParams.get('before');
          const before = raw === null || raw === '' ? null : new Date(raw);
          if (before !== null && Number.isNaN(before.getTime())) return badRequest(['before is an ISO date.']);
          return ok(await inScope(person, (tx) => changes(tx, before, 50)));
        }),
      },
    },
    {
      pattern: '/v1/knowledge/assets/:id',
      methods: {
        GET: route(async (_request, params, person) => {
          const id = params.id ?? '';
          if (!SLUG.test(id) || deps.objects === undefined) return notFound();
          const asset = await inScope(person, (tx) => readableAsset(tx, id));
          const bytes = asset === null ? null : await deps.objects.read(asset.objectKey);
          if (asset === null || bytes === null) return notFound();
          return new Response(new Uint8Array(bytes), {
            status: 200,
            headers: {
              'content-type': asset.mediaType,
              'cache-control': 'private, no-store',
              'x-content-type-options': 'nosniff',
              'content-security-policy': "default-src 'none'; sandbox",
            },
          });
        }),
      },
    },

    {
      pattern: '/v1/knowledge/articles/:slug/edit',
      methods: {
        PATCH: route(async (request, params, person) => {
          const input = EditBody.safeParse(await readJson(request, ARTICLE_BODY));
          if (!input.success) return badRequest(['Send the current revision, the article text, and the variant settings.']);
          return inScope(person, async (tx) => {
            const variant = await findReadable(tx, params.slug ?? '');
            if (variant === null) return notFound();
            if (person.knowledge === undefined || !edits(person.knowledge, variant, input.data.settings)) return forbidden();
            return published(await publishInTx(tx, {
              ...input.data, actor: person.principal, author: person.principal, articleId: variant.id,
              sources: await revisionSources(tx, variant.id, input.data.baseRevisionId), change: 'updated',
              writtenByAi: input.data.settings.authorship !== 'human', access: person.knowledge,
            }, now(), linkHosts));
          });
        }),
      },
    },
    {
      pattern: '/v1/knowledge/articles/:slug/rollback',
      methods: {
        POST: route(async (request, params, person) => {
          const input = RollbackBody.safeParse(await readJson(request, SMALL));
          if (!input.success) return badRequest(['Send the current revision and a reason for rolling back.']);
          return inScope(person, async (tx) => {
            const variant = await findReadable(tx, params.slug ?? '');
            if (variant === null) return notFound();
            if (person.knowledge === undefined || !edits(person.knowledge, variant)) return forbidden();
            return published(await rollbackInTx(tx, {
              ...input.data, actor: person.principal, articleId: variant.id, access: person.knowledge,
            }, now(), linkHosts));
          });
        }),
      },
    },
    // ---------------------------------------------------------------- a person's own state
    {
      pattern: '/v1/me/stars/:articleId',
      methods: {
        PUT: route(async (_request, params, person) =>
          answer(await inScope(person, (tx) => star(tx, readerOf(person), params.articleId ?? '', now())), () => noContent())),
        DELETE: route(async (_request, params, person) => {
          await inScope(person, (tx) => unstar(tx, readerOf(person), params.articleId ?? ''));
          return noContent();
        }),
      },
    },
    {
      pattern: '/v1/me/helpfulness/:articleId',
      methods: {
        PUT: route(async (request, params, person) => {
          const body = await readJson(request, SMALL);
          return answer(await inScope(person, (tx) => answerHelpfulness(tx, readerOf(person), params.articleId ?? '', body, now())), () => noContent());
        }),
      },
    },
    {
      pattern: '/v1/me/ticks/:articleId/:checklistId',
      methods: {
        PUT: route(async (request, params, person) => {
          const body = await readJson(request, SMALL);
          return answer(await inScope(person, (tx) => setTicks(tx, readerOf(person), params.articleId ?? '', params.checklistId ?? '', body, now())),
            (items) => ok({ items }));
        }),
      },
    },
    {
      pattern: '/v1/me/reading',
      methods: {
        POST: route(async (request, _params, person) => {
          const body = await readJson(request, SMALL);
          return answer(await inScope(person, (tx) => recordReading(tx, readerOf(person), body, now())), (value) => ok(value));
        }),
        DELETE: route(async (_request, _params, person) => {
          await inScope(person, (tx) => clearReading(tx, readerOf(person)));
          return noContent();
        }),
      },
    },
    {
      pattern: '/v1/me/knowledge',
      methods: { GET: route(async (_request, _params, person) => ok(await inScope(person, (tx) => myKnowledge(tx, readerOf(person))))) },
    },
    {
      pattern: '/v1/me/preferences',
      methods: {
        GET: route(async (_request, _params, person) => ok(await inScope(person, (tx) => preferences(tx, readerOf(person))))),
        PATCH: route(async (request, _params, person) => {
          const body = await readJson(request, SMALL);
          return answer(await inScope(person, (tx) => updatePreferences(tx, readerOf(person), body, now())), (value) => ok(value));
        }),
      },
    },

    // ---------------------------------------------------------------- writing, stamping, deciding
    {
      pattern: '/v1/knowledge/contributions',
      methods: {
        POST: route(async (request, _params, person) => {
          const body = await readJson(request, 64 * 1024);
          return answer(await inScope(person, (tx) => contribute(tx, readerOf(person), person.principal, body, now(), linkHosts)),
            (value) => jsonResponse(201, value));
        }),
      },
    },
    {
      pattern: '/v1/knowledge/articles/:id/endorse',
      methods: {
        POST: route(async (request, params, person) => {
          if (!can(person, 'endorse')) return forbidden();
          const body = await readJson(request, SMALL);
          return answer(await inScope(person, (tx) => endorse(tx, readerOf(person), params.id ?? '', body, now())), (value) => ok(value));
        }),
        DELETE: route(async (_request, params, person) =>
          answer(await inScope(person, (tx) => withdrawStamp(tx, readerOf(person), params.id ?? '', now())), () => noContent())),
      },
    },
    {
      pattern: '/v1/knowledge/escalations',
      methods: {
        GET: route(async (_request, _params, person) => {
          // For anyone who does not decide escalations, the address does not exist.
          if (!can(person, 'decide-escalation')) return notFound();
          return ok(await inScope(person, async (tx) => {
            const list = await escalations(tx, readerOf(person));
            // Names for the proposals' writers, only (never the asker of anything: escalations name none).
            return { escalations: list, people: await namesFor(tx, list.map((e) => e.proposal?.writtenBy)) };
          }));
        }),
      },
    },
    {
      pattern: '/v1/knowledge/escalations/:id/decide',
      methods: {
        POST: route(async (request, params, person) => {
          if (!can(person, 'decide-escalation')) return notFound();
          const body = await readJson(request, SMALL);
          return answer(await inScope(person, (tx) =>
            decideEscalation(tx, readerOf(person), person.principal, params.id ?? '', body, now(), linkHosts)), (value) => ok(value));
        }),
      },
    },
  ];
}
