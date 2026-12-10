// LOCAL DEVELOPMENT ONLY. Synthetic people, sections and articles for the dev server and the
// end-to-end journeys. Every name, id, campus, source and sentence here is made up. Nothing here is
// read from Rock, Basecamp or any real system, and none of it is real Favor guidance.
import { createHash } from 'node:crypto';
import type { DevDatabase } from './database.js';
import type { MemoryObjectStore } from '../../src/adapters/storage/memory-object-store.js';
import type { Worker } from '../../src/ports/idk/access.js';
import type { PostgresKnowledgePublisher } from '../../src/service/idk/knowledge/publisher.js';

/** Synthetic Rock people. `groups` are synthetic Rock Security group ids; `internal` is Ask Rock's rule. */
export const PEOPLE = {
  sam: { rockId: '1001', name: 'Sam Sample', active: true, internal: true, groups: [501, 503, 504] },
  rae: { rockId: '1002', name: 'Rae Reader', active: true, internal: false, groups: [] },
  oli: { rockId: '1003', name: 'Oli Operator', active: true, internal: true, groups: [501, 505] },
  ina: { rockId: '1004', name: 'Ina Inactive', active: false, internal: false, groups: [] },
} as const;
export type Who = keyof typeof PEOPLE;
export const personId = (who: Who) => `person:preview:${PEOPLE[who].rockId}`;

const GRANTS: [capability: string, group: number][] = [
  ['read-staff', 501], ['read-leaders', 502], ['contribute', 503], ['endorse', 504], ['decide-escalation', 504], ['operate', 505],
];

export const ARTICLE = {
  template: '00000000-0000-4000-8000-0000000d0001',
  broken: '00000000-0000-4000-8000-0000000d0002',
  basecamp: '00000000-0000-4000-8000-0000000d0003',
  labels: '00000000-0000-4000-8000-0000000d0004',
  standard: '00000000-0000-4000-8000-0000000d0005',
  north: '00000000-0000-4000-8000-0000000d0006',
  payroll: '00000000-0000-4000-8000-0000000d0007',
  email: '00000000-0000-4000-8000-0000000d0008',
} as const;

/** A 1x1 transparent PNG: a real image the scanner and the browser both accept. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

const p = (text: string) => ({ t: 'p', text });

export async function seed(db: DevDatabase, publisher: PostgresKnowledgePublisher, objects: MemoryObjectStore, steward: Worker, now: number) {
  const at = new Date(now).toISOString();
  for (const [capability, group] of GRANTS) {
    await db.admin(`INSERT INTO idk.capability_grants (capability, rock_group_id, environment, note, added_by, added_at)
      VALUES ($1, $2, 'preview', 'Synthetic development grant.', 'dev-seed', $3)`, [capability, group, at]);
  }

  await db.admin(`INSERT INTO idk.taxonomy_nodes (id, kind, parent_id, name, summary, position, owner_person_id) VALUES
    ('work-with-tech', 'category', NULL, 'work with Tech', 'Asking Tech for things, and what happens next.', 1, NULL),
    ('requests', 'section', 'work-with-tech', 'requests', 'Which template, what Tech needs, and when.', 1, $1),
    ('basecamp', 'section', 'work-with-tech', 'basecamp', 'Where requests live once they are filed.', 2, NULL),
    ('sundays', 'category', NULL, 'sundays', 'What happens on a Sunday, and who does it.', 2, NULL),
    ('check-in', 'section', 'sundays', 'check-in', 'Stations, labels and the welcome desk.', 1, NULL),
    ('labels', 'subtopic', 'check-in', 'labels', '', 1, NULL),
    ('people-matters', 'category', NULL, 'people matters', 'For staff.', 3, NULL),
    ('payroll', 'section', 'people-matters', 'payroll', 'Dates and rules for staff.', 1, NULL)`, [personId('sam')]);

  await db.admin(`INSERT INTO idk.source_registry (id, version, enabled, audience_keys, campus_keys, connector_key, title, kind) VALUES
    ('synthetic-request-sop', '1', true, '{}', '{}', 'synthetic', 'The synthetic request SOP', 'Decision record'),
    ('synthetic-basecamp-guide', '1', true, '{}', '{}', 'synthetic', 'A synthetic Basecamp guide', 'Basecamp'),
    ('synthetic-staff-handbook', '1', true, '{staff}', '{}', 'synthetic', 'A synthetic staff handbook', 'Guidelines')`);

  const sha = createHash('sha256').update(PNG).digest('hex');
  await db.admin(`INSERT INTO idk.assets (id, kind, media_type, size_bytes, sha256, object_key, audience, created_by_kind, created_by_id, created_at, state)
    VALUES ('synthetic-check-in-screen', 'image', 'image/png', $1, $2, 'assets/synthetic-check-in-screen', 'signed-in', 'worker', $3, $4, 'approved')`,
  [PNG.length, sha, steward.id, at]);
  await objects.put('assets/synthetic-check-in-screen', PNG, 'image/png');

  await db.admin(`INSERT INTO idk.articles (id, slug, audience, campus, category, section, node_id, kind) VALUES
    ($1, 'which-request-template', 'signed-in', NULL, 'work-with-tech', 'requests', 'requests', 'sop'),
    ($2, 'report-a-broken-page', 'signed-in', NULL, 'work-with-tech', 'requests', 'requests', 'troubleshooting'),
    ($3, 'basecamp-101', 'signed-in', NULL, 'work-with-tech', 'basecamp', 'basecamp', 'guide'),
    ($4, 'check-in-labels', 'leaders', NULL, 'sundays', 'check-in', 'labels', 'troubleshooting'),
    ($5, 'check-in-standard', 'leaders', NULL, 'sundays', 'check-in', 'check-in', 'sop'),
    ($6, 'sample-north-check-in', 'leaders', 'Sample North', 'sundays', 'check-in', 'check-in', 'guide'),
    ($7, 'staff-payroll-dates', 'staff', NULL, 'people-matters', 'payroll', 'payroll', 'policy'),
    ($8, 'email-request-lead-times', 'signed-in', NULL, 'work-with-tech', 'requests', 'requests', 'policy')`,
  [ARTICLE.template, ARTICLE.broken, ARTICLE.basecamp, ARTICLE.labels, ARTICLE.standard, ARTICLE.north, ARTICLE.payroll, ARTICLE.email]);

  const sop = [{ sourceId: 'synthetic-request-sop', sourceVersion: '1', evidenceId: 'e1' }];
  const guide = [{ sourceId: 'synthetic-basecamp-guide', sourceVersion: '1', evidenceId: 'e1' }];
  const publish = async (articleId: string, title: string, summary: string, blocks: unknown[], sources = sop) => {
    const outcome = await publisher.publish({
      actor: steward, articleId, baseRevisionId: null, title, summary, blocks, change: 'published', note: 'Written from its source and published.', sources,
    });
    if (!outcome.ok) throw new Error(`Seed publish of "${title}" failed: ${outcome.reason} ${outcome.detail.join(' ')}`);
    return outcome.revisionId;
  };

  const templateRevision = await publish(ARTICLE.template, 'Which request template do I use', 'Pick the Basecamp template that fits what you need from Tech.', [
    { t: 'answer', text: 'Use **General issue** when something is broken, and the email, form or app template when you need one made.[^1]' },
    { t: 'h2', text: 'Pick the template' },
    { t: 'ul', items: ['Something is broken: General issue.', 'A new email: Email request.', 'A sign-up form: Form request.', 'A new app: App deployment.'] },
    { t: 'h2', text: 'When it is due' },
    p('Most requests need two working days. Emails for a weekend send are due by Thursday night.'),
    { t: 'checklist', id: 'before-you-file', title: 'Before you file', items: ['Say what you need in one line.', 'Add the page address, if there is one.', 'Say when you need it.'] },
    { t: 'request', kind: 'issue', text: 'Something broken? Start an issue request and idk drafts it with you.' },
  ]);
  await publish(ARTICLE.broken, 'Report a broken page', 'What to send Tech when a page in Rock shows the wrong thing.', [
    { t: 'lead', text: 'Tech fixes a broken page fastest when it can see what you saw.' },
    { t: 'h2', text: 'What to send' },
    { t: 'steps', items: [{ title: 'Copy the page address.' }, { title: 'Say what you expected, and what happened.' }, { title: 'Add a screenshot.', figure: { asset: 'synthetic-check-in-screen', alt: 'A synthetic screenshot of a check-in page.' } }] },
    { t: 'request', kind: 'issue', text: 'Ready? Start an issue request.' },
  ]);
  await publish(ARTICLE.basecamp, 'Basecamp 101', 'Where requests live once they are filed, and what their states mean.', [
    { t: 'answer', text: 'A request lives in Basecamp as a to-do in the pipeline. **Awaiting Reply** means Tech is waiting on you.' },
    { t: 'h2', text: 'Where your request goes' },
    p('Every request is a to-do in the request pipeline. Tech moves it along as they work.'),
    { t: 'h2', text: 'Awaiting Reply' },
    p('Awaiting Reply means Tech asked you something. Answer in the to-do. See also [when a request is due](/which-request-template#when-it-is-due).'),
    { t: 'defs', items: [{ term: 'For triage', text: 'New, and not yet looked at.' }, { term: 'Awaiting Reply', text: 'Waiting on the person who asked.' }] },
  ], guide);
  await publish(ARTICLE.labels, 'A check-in label will not print', 'What to try when the label printer stops.', [
    { t: 'trouble', items: [{ symptom: 'Nothing prints', cause: 'The printer is asleep.', fix: ['Press the feed button once.', 'Print a test label.'] }] },
  ]);
  await publish(ARTICLE.standard, 'The check-in standard', 'How every synthetic campus runs check-in, unless its own guide says otherwise.', [
    { t: 'h2', text: 'Stations' }, p('Stations open thirty minutes before a service.'),
  ]);
  await publish(ARTICLE.north, 'Check-in at Sample North', 'Two entrances, so two welcome desks.', [
    { t: 'campus', standard: 'Stations open thirty minutes before a service.', campuses: [{ name: 'Sample North', text: 'Both desks open forty minutes before.' }] },
  ]);
  await publish(ARTICLE.payroll, 'Staff payroll dates', 'When synthetic payroll closes each month.', [p('Payroll closes on the twentieth.')],
    [{ sourceId: 'synthetic-staff-handbook', sourceVersion: '1', evidenceId: 'e1' }]);
  await publish(ARTICLE.email, 'Email request lead times', 'How early to ask for an email.', [
    { t: 'answer', text: 'Ask two working days ahead. A weekend send is due by Thursday night.' },
    { t: 'h2', text: 'Weekend sends' }, p('A Saturday or Sunday email must be requested by Thursday night.'),
    { t: 'request', kind: 'email', text: 'Need an email sent? Start an email request.' },
  ]);

  // One automatic check on record, so both "checked" and "not checked yet" can be seen.
  await db.admin(`INSERT INTO idk.article_checks (article_id, revision_id, checked_at, result) VALUES ($1, $2, $3, 'match')`,
    [ARTICLE.template, templateRevision, at]);

  await db.admin(`INSERT INTO idk.reading_paths (id, title, summary, position) VALUES
    ('new-to-requests', 'New to requests', 'Three short reads before your first request to Tech.', 1)`);
  await db.admin(`INSERT INTO idk.reading_path_items (path_id, ordinal, article_id) VALUES
    ('new-to-requests', 1, $1), ('new-to-requests', 2, $2), ('new-to-requests', 3, $3)`, [ARTICLE.template, ARTICLE.basecamp, ARTICLE.broken]);
}

/** Who is who to the fake Rock readers. */
export function rockPerson(rockId: string) {
  return Object.values(PEOPLE).find((person) => person.rockId === rockId) ?? null;
}
