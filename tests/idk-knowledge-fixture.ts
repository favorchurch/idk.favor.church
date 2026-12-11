import { syntheticView } from '../src/testing/idk-view.js';
// A synthetic knowledge base on in-process Postgres with the real migrations, roles and policies.
// Every person, campus, source, asset and article here is made up.
import { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import type { Worker } from '../src/ports/idk/access.js';
import type { Audience, Capability, PersonContext, RequestAuthenticator } from '../src/ports/idk/request-context.js';
import { PostgresKnowledgePublisher } from '../src/service/idk/knowledge/publisher.js';
import { createKnowledgeRoutes } from '../src/service/idk/knowledge/routes.js';
import { createService, type ServiceHandler } from '../src/service/router.js';

export const HOST = 'https://idk.example.test';
export const LINK_HOSTS = ['example.test'];
export const T0 = Date.parse('2026-12-01T09:00:00Z');

export const A = {
  email: '00000000-0000-4000-8000-00000000a001',
  guide: '00000000-0000-4000-8000-00000000a002',
  staff: '00000000-0000-4000-8000-00000000a003',
  leaders: '00000000-0000-4000-8000-00000000a004',
  spare: '00000000-0000-4000-8000-00000000a005',
} as const;

export const steward: Worker = { kind: 'worker', id: 'worker:synthetic-steward' };

function person(id: string, first: string, audiences: Audience[], capabilities: Capability[]): PersonContext {
  return {
    kind: 'person', principal: { kind: 'person', id }, displayName: `${first} Synthetic`, firstName: first,
    capabilities: new Set(capabilities), audiences, knowledge: syntheticView(audiences, capabilities.includes('contribute')),
  };
}

export const people = {
  ana: person('person:synthetic-ana', 'Ana', ['signed-in'], ['read-signed-in', 'contribute']),
  ben: person('person:synthetic-ben', 'Ben', ['signed-in', 'leaders', 'staff'], ['read-signed-in', 'read-leaders', 'read-staff', 'contribute']),
  olu: person('person:synthetic-olu', 'Olu', ['signed-in', 'leaders'], ['read-signed-in', 'read-leaders', 'endorse', 'decide-escalation', 'contribute']),
  nobody: person('person:synthetic-nobody', 'Nia', [], []),
};
export type Who = keyof typeof people;

/** Tests swap a person's context to model a grant being revoked. */
export class FakeAuth implements RequestAuthenticator {
  readonly overrides = new Map<string, PersonContext>();
  async person(request: Request): Promise<PersonContext | null> {
    const who = request.headers.get('x-test-person') as Who | null;
    if (who === null || !(who in people)) return null;
    return this.overrides.get(who) ?? people[who];
  }
  async worker(): Promise<null> {
    return null;
  }
}

export const paragraph = (text: string) => ({ t: 'p', text });

export interface Harness {
  db: PgliteDatabase;
  auth: FakeAuth;
  publisher: PostgresKnowledgePublisher;
  service: ServiceHandler;
  clock: { now: number };
  call(who: Who | null, path: string, init?: { method?: string; body?: unknown; origin?: string | null }): Promise<Response>;
  json<T = Record<string, unknown>>(who: Who | null, path: string, init?: { method?: string; body?: unknown }): Promise<{ status: number; body: T }>;
  current(articleId: string): Promise<string>;
  publish(articleId: string, blocks: unknown[], extra?: { title?: string; summary?: string; sources?: { sourceId: string; sourceVersion: string; evidenceId: string }[] }): Promise<string>;
}

export async function knowledgeHarness(): Promise<Harness> {
  const db = await PgliteDatabase.create();
  const clock = { now: T0 };
  const now = () => (clock.now += 1000);
  await db.admin(`INSERT INTO idk.taxonomy_nodes (id, kind, parent_id, name, position, owner_person_id) VALUES
    ('work-with-tech', 'category', NULL, 'work with Tech', 1, NULL),
    ('requests', 'section', 'work-with-tech', 'requests', 1, 'person:synthetic-olu'),
    ('email-requests', 'subtopic', 'requests', 'email requests', 1, NULL),
    ('empty-section', 'section', 'work-with-tech', 'nothing here yet', 2, NULL),
    ('people-matters', 'category', NULL, 'people matters', 2, NULL),
    ('payroll', 'section', 'people-matters', 'payroll', 1, NULL)`);
  await db.admin(`INSERT INTO idk.taxonomy_aliases (alias, node_id) VALUES ('tech', 'work-with-tech')`);
  await db.admin(`INSERT INTO idk.source_registry (id, version, enabled, audience_keys, campus_keys, connector_key, title, kind) VALUES
    ('synthetic-sop', '1', true, '{}', '{}', 'synthetic', 'The synthetic request SOP', 'Decision record'),
    ('synthetic-staff-source', '1', true, '{staff}', '{}', 'synthetic', 'A staff-only synthetic source', 'A person')`);
  await db.admin(`INSERT INTO idk.assets (id, kind, media_type, size_bytes, sha256, object_key, created_by_kind,
      created_by_id, created_at, state, audiences) VALUES
    ('synthetic-screenshot', 'image', 'image/png', 10, repeat('a', 64), 'objects/synthetic-screenshot', 'worker', 'worker:synthetic-steward', now(), 'approved', idk.expand_audience('signed-in')),
    ('synthetic-staff-picture', 'image', 'image/png', 10, repeat('b', 64), 'objects/synthetic-staff-picture', 'worker', 'worker:synthetic-steward', now(), 'approved', idk.expand_audience('staff')),
    ('synthetic-template', 'file', 'text/plain', 10, repeat('c', 64), 'objects/synthetic-template', 'worker', 'worker:synthetic-steward', now(), 'approved', idk.expand_audience('signed-in'))`);
  await db.admin(`INSERT INTO idk.articles (id, slug, category, section, node_id, kind, audiences, campuses) VALUES
    ($1, 'weekend-email', 'work-with-tech', 'requests', 'email-requests', 'sop', idk.expand_audience('signed-in'), ARRAY['MNL','BNE','SEL']),
    ($2, 'how-requests-work', 'work-with-tech', 'requests', 'requests', 'guide', idk.expand_audience('signed-in'), ARRAY['MNL']),
    ($3, 'payroll-dates', 'people-matters', 'payroll', 'payroll', 'policy', idk.expand_audience('staff'), ARRAY['MNL','BNE','SEL']),
    ($4, 'leader-notes', 'work-with-tech', 'requests', 'requests', 'reference', idk.expand_audience('leaders'), ARRAY['MNL','BNE','SEL']),
    ($5, 'spare-article', 'work-with-tech', 'requests', 'requests', 'tutorial', idk.expand_audience('signed-in'), ARRAY['MNL','BNE','SEL'])`,
  [A.email, A.guide, A.staff, A.leaders, A.spare]);
  await db.admin(`INSERT INTO idk.article_slug_aliases (slug, article_id) VALUES ('sunday-email', $1)`, [A.email]);

  const publisher = new PostgresKnowledgePublisher({ db, now, linkHosts: LINK_HOSTS });
  const auth = new FakeAuth();
  const service = createService({ environment: 'test', modelMode: 'mock', routes: createKnowledgeRoutes({ db, auth, now, linkHosts: LINK_HOSTS }) });
  const current = async (articleId: string) =>
    (await db.admin<{ id: string }>('SELECT published_revision_id AS id FROM idk.articles WHERE id = $1', [articleId]))[0]?.id ?? '';

  const harness: Harness = {
    db, auth, publisher, service, clock, current,
    call(who, path, init = {}) {
      const method = init.method ?? 'GET';
      const headers: Record<string, string> = {};
      if (who !== null) headers['x-test-person'] = who;
      const origin = init.origin === undefined ? (method === 'GET' ? null : HOST) : init.origin;
      if (origin !== null) headers.origin = origin;
      if (init.body !== undefined) headers['content-type'] = 'application/json';
      return service(new Request(`${HOST}${path}`, {
        method, headers, ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      }));
    },
    async json(who, path, init) {
      const response = await harness.call(who, path, init);
      const text = await response.text();
      return { status: response.status, body: (text === '' ? {} : JSON.parse(text)) as never };
    },
    async publish(articleId, blocks, extra = {}) {
      const base = await current(articleId);
      const outcome = await publisher.publish({
        actor: steward, articleId, baseRevisionId: base === '' ? null : base,
        title: extra.title ?? 'A synthetic article', summary: extra.summary ?? 'A synthetic summary.',
        blocks, change: base === '' ? 'published' : 'updated', note: 'Synthetic change.',
        sources: extra.sources ?? [{ sourceId: 'synthetic-sop', sourceVersion: '1', evidenceId: 'evidence-1' }],
      });
      if (!outcome.ok) throw new Error(`Fixture publish failed: ${outcome.reason} ${outcome.detail.join(' ')}`);
      return outcome.revisionId;
    },
  };

  await harness.publish(A.email, [
    { t: 'answer', text: 'Send the brief by **Tuesday noon**.[^1]' },
    { t: 'h2', text: 'When it is due' },
    paragraph('The weekend email goes out on Thursday. Bring the copy early.'),
    { t: 'checklist', id: 'email-brief', items: ['Write the copy.', 'Pick a picture.', 'Ask for a test send.'] },
    { t: 'figure', asset: 'synthetic-screenshot', alt: 'A synthetic screenshot of the brief form.' },
    { t: 'h2', text: 'Who to ask' },
    paragraph('Ask the communications team.'),
  ], { title: 'The weekend email', summary: 'How the weekend email request works.' });
  await harness.publish(A.guide, [paragraph('Requests start in a conversation. Mention marmalade once.')],
    { title: 'How requests work', summary: 'From a conversation to a request.' });
  await harness.publish(A.staff, [paragraph('Payroll closes on the twentieth. Zanzibar is the code word.')],
    { title: 'Payroll dates', summary: 'When payroll closes.' });
  await harness.publish(A.leaders, [paragraph('Notes for leaders about zanzibar planning.')],
    { title: 'Leader notes', summary: 'For leaders.' });
  return harness;
}
