// The whole synthetic knowledge base: the first eleven articles, the representative ones, and
// enough shorter ones that the tree can be browsed, filtered and searched like a real one.
// SYNTHETIC. The short articles are generated from one line each, and say so in their text.
import { CORE, day } from './articles';
import { FEATURED } from './featured';
import type { Article, ArticleKind, Block, Visibility } from '../../data/types';

const CORE_META: Record<string, { kind: ArticleKind; sub?: string }> = {
  'basecamp-101': { kind: 'guide', sub: 'filing' },
  'which-request-template': { kind: 'reference', sub: 'templates' },
  'awaiting-reply': { kind: 'guide', sub: 'after' },
  'email-cut-offs': { kind: 'reference', sub: 'filing' },
  'connect-basecamp': { kind: 'tutorial', sub: 'basecamp' },
  'use-your-own-ai': { kind: 'guide', sub: 'ai-tools' },
  'captains-start-here': { kind: 'onboarding', sub: 'captains' },
  'running-check-in': { kind: 'sop', sub: 'check-in' },
  'label-wont-print': { kind: 'troubleshooting', sub: 'check-in' },
  'first-week': { kind: 'onboarding', sub: 'first-days' },
  'how-idk-works': { kind: 'guide', sub: 'how-it-works' },
};

/** A short article's body, by kind, so each kind still reads as itself. */
function body(kind: ArticleKind, title: string, summary: string): Block[] {
  const sample: Block = {
    t: 'callout',
    tone: 'note',
    text: 'This is a short sample article. It shows where an article like this would sit, and its facts are made up.',
  };
  switch (kind) {
    case 'sop':
      return [
        { t: 'answer', text: summary },
        { t: 'h2', text: 'before you start' },
        { t: 'prereqs', items: ['The access this job needs.', 'Ten quiet minutes.'] },
        { t: 'h2', text: 'the procedure' },
        {
          t: 'steps',
          items: [
            { title: 'Open the right place', text: 'Where this job starts.' },
            { title: 'Do the one thing', text: 'The step that matters most.' },
            { title: 'Check it worked', text: 'What you should see when it has.' },
          ],
        },
        sample,
      ];
    case 'tutorial':
      return [
        { t: 'lead', text: summary },
        { t: 'facts', items: [{ label: 'Takes', value: '10 minutes' }, { label: 'You need', value: 'A laptop' }] },
        { t: 'h2', text: 'try it once' },
        { t: 'steps', items: [{ title: 'Start here', text: 'The first thing to open.' }, { title: 'Then this', text: 'The thing to do there.' }] },
        { t: 'h2', text: 'check your work' },
        { t: 'checklist', id: `stub-${title}`, items: ['It looks the way the picture says.', 'You could do it again without this page.'] },
        sample,
      ];
    case 'troubleshooting':
      return [
        { t: 'answer', text: summary },
        { t: 'h2', text: 'start from what you see' },
        {
          t: 'trouble',
          items: [
            { symptom: 'The first thing people see', cause: 'What is usually behind it.', fix: ['Try this first.', 'Then this.'] },
            { symptom: 'The second thing people see', cause: 'A different cause.', fix: ['Its own fix.'] },
          ],
        },
        { t: 'request', kind: 'issue', text: 'Still stuck? idk can turn this into a General issue request.' },
        sample,
      ];
    case 'policy':
      return [
        { t: 'answer', text: summary },
        { t: 'h2', text: 'the rule' },
        { t: 'p', text: 'The rule, in one plain sentence, with where it comes from.[^1]' },
        { t: 'h2', text: 'questions people ask' },
        { t: 'faq', items: [{ q: 'Does this apply to me?', a: 'It says who it applies to in its first line.' }] },
        sample,
      ];
    case 'reference':
      return [
        { t: 'lead', text: summary },
        { t: 'h2', text: 'look it up' },
        { t: 'table', head: ['Thing', 'What it means'], rows: [['The first', 'Its meaning'], ['The second', 'Its meaning'], ['The third', 'Its meaning']] },
        sample,
      ];
    case 'onboarding':
      return [
        { t: 'lead', text: summary },
        { t: 'h2', text: 'the path' },
        { t: 'timeline', items: [{ when: 'First', title: 'Get in' }, { when: 'Then', title: 'Try it' }, { when: 'Last', title: 'Do it alone' }] },
        sample,
      ];
    default:
      return [
        { t: 'answer', text: summary },
        { t: 'h2', text: 'how it works' },
        { t: 'p', text: 'A short explanation, in the order a reader would ask about it.' },
        { t: 'h2', text: 'what to do next' },
        { t: 'ul', items: ['The usual next step.', 'Where to go when it is not the usual case.'] },
        sample,
      ];
  }
}

type Line = [
  slug: string,
  title: string,
  summary: string,
  topic: string,
  sub: string | null,
  kind: ArticleKind,
  visibility: Visibility,
  /** Days since B3 last changed it. */
  ago: number,
  extra?: { campus?: string; note?: string; version?: number },
];

const LINES: Line[] = [
  ['where-things-live', 'where things live', 'Rock, Basecamp, Google Chat, and idk: which one is for what.', 'new here', 'getting-around', 'guide', 'signed-in', 9],
  ['who-to-ask', 'who to ask for what', 'Tech, Creatives, and your own team: who handles which kind of ask.', 'new here', 'getting-around', 'reference', 'staff', 22],
  ['good-request-title', 'writing a good request title', 'A title that says what and where, so triage takes seconds.', 'requests', 'filing', 'guide', 'staff', 13],
  ['request-status-words', 'what a request’s status means', 'For Triage, In Progress, Awaiting Reply, and Done, in plain words.', 'requests', 'after', 'reference', 'staff', 6],
  ['feature-or-issue', 'is it a feature or an issue', 'Broken is an issue. New or different is a feature. A few edge cases.', 'requests', 'templates', 'guide', 'staff', 17],
  ['dashboard-requests', 'asking for a dashboard', 'What to bring when you need numbers you can check yourself.', 'requests', 'templates', 'guide', 'staff', 26],
  ['basecamp-notifications', 'quiet Basecamp down', 'Set notifications so you only hear about your own requests.', 'tools and accounts', 'basecamp', 'tutorial', 'staff', 19],
  ['signing-in-to-rock', 'when you can’t sign in to Rock', 'The three reasons sign-in fails, and what fixes each.', 'tools and accounts', 'signing-in', 'troubleshooting', 'signed-in', 4, { note: 'The sign-in page changed its wording. Updated the second fix.', version: 3 }],
  ['ai-tools-we-use', 'the AI tools Favor has approved', 'Which tools are set up under Favor’s account, and what each is for.', 'using AI', null, 'reference', 'staff', 11],
  ['find-a-person', 'find a person in Rock', 'Search by name, phone, or email, and tell two similar records apart.', 'people and groups', 'people', 'tutorial', 'leaders', 14],
  ['duplicate-people', 'when a person is in Rock twice', 'How to spot a duplicate, and how to get it merged safely.', 'people and groups', 'people', 'troubleshooting', 'staff', 8],
  ['tidy-a-group', 'tidy a group at the end of a season', 'Close out members who left, so reminders stop going to them.', 'people and groups', 'groups', 'sop', 'leaders', 31],
  ['what-a-form-can-do', 'what a Rock form can do', 'Questions, conditions, payments, and confirmations: what to ask for.', 'forms and workflows', null, 'guide', 'staff', 12],
  ['after-a-form-is-submitted', 'what happens after someone submits a form', 'Where answers go, who is told, and how to see them.', 'forms and workflows', null, 'guide', 'staff', 24],
  ['read-attendance-numbers', 'reading attendance numbers', 'What the weekly numbers count, and what they do not.', 'reports', null, 'guide', 'staff', 15],
  ['swap-a-volunteer', 'swap a volunteer on the schedule', 'When someone cannot make it: replace them without losing the role.', 'serving teams', 'scheduling', 'sop', 'leaders', 3, { note: 'Rock added a Swap button. Rewrote the steps around it.', version: 2 }],
  ['schedule-reminders', 'how serving reminders work', 'When Rock reminds your team, and what they see.', 'serving teams', 'scheduling', 'guide', 'leaders', 20],
  ['sunday-run-sheet', 'the Sunday run sheet', 'One page that says who does what, and when, on a Sunday.', 'sundays', 'before', 'sop', 'leaders', 10],
  ['after-service-close', 'closing down after a service', 'Close check-in, charge the stations, and hand over to the next team.', 'sundays', 'after-service', 'sop', 'leaders', 27],
  ['email-brief', 'writing an email brief', 'What to hand Tech so the first test send is nearly right.', 'email', null, 'guide', 'staff', 18],
  ['test-sends', 'how a test send works', 'Who gets it, what to check, and how to approve it.', 'email', null, 'guide', 'staff', 5, { note: 'Approvals moved from chat to the request itself. Updated “how to approve”.', version: 2 }],
  ['when-to-text', 'when to send a text message', 'Texts are for today and tomorrow. Everything else is an email.', 'text messages', null, 'policy', 'staff', 29],
  ['ask-for-a-shortlink', 'ask for a short link', 'When a link will be printed or said out loud, get a favor.church one.', 'web and social', null, 'sop', 'staff', 21],
  ['page-change-requests', 'asking for a change to a web page', 'What to send so the change is made once, and right.', 'web and social', null, 'guide', 'staff', 34],
  ['check-in-standard', 'the check-in standard', 'How every Favor campus runs check-in, unless its own guide says otherwise.', 'central standards', null, 'sop', 'leaders', 7, { note: 'Stations now open 30 minutes before a service. Changed step 1.', version: 4 }],
  ['naming-groups-standard', 'naming groups in Rock', 'One pattern for group names, so search works for everyone.', 'central standards', null, 'policy', 'staff', 36],
  ['sample-north-check-in', 'check-in at Sample North', 'Two entrances, so two welcome desks. What that changes on a Sunday.', 'campus guides', null, 'guide', 'leaders', 7, { campus: 'Sample North' }],
  ['sample-south-two-services', 'two services at Sample South', 'How the hand-over between services works at Sample South.', 'campus guides', null, 'guide', 'leaders', 16, { campus: 'Sample South' }],
  ['sample-online-hosts', 'hosting the stream at Sample Online', 'What a chat host does before, during, and after the stream.', 'campus guides', null, 'sop', 'leaders', 23, { campus: 'Sample Online' }],
  ['who-sees-what-in-rock', 'who can see what in Rock', 'Why you see some people and not others, and who decides.', 'data and privacy', null, 'policy', 'staff', 25],
  ['sharing-lists', 'sharing a list of people', 'When you may export a list, where it may go, and when to delete it.', 'data and privacy', null, 'policy', 'staff', 38],
  ['rock-page-addresses', 'Rock page addresses', 'How a Rock address is built, and which parts are safe to share.', 'technical reference', null, 'reference', 'staff', 28],
];

const STUBS: Omit<Article, 'id' | 'aiAuthored'>[] = LINES.map(([slug, title, summary, topic, sub, kind, visibility, ago, extra]) => {
  const version = extra?.version ?? 1;
  const first = ago + 14 * version;
  return {
    slug,
    title,
    summary,
    topic,
    sub: sub ?? undefined,
    kind,
    campus: extra?.campus,
    visibility,
    blocks: body(kind, slug, summary),
    sources: [{ title: 'A synthetic source', kind: 'Decision record', checked: day(1) }],
    writtenBy: 'b3',
    version,
    publishedBy: 'b3',
    updatedAt: day(ago),
    check: { at: day(1), result: 'match' },
    stamp: null,
    watch: null,
    related: [],
    history: [
      { version: 1, at: day(first), by: 'b3', action: 'published', note: 'Written from 1 source and published.' },
      ...(version > 1
        ? [{ version, at: day(ago), by: 'b3', action: 'updated' as const, note: extra?.note ?? 'A source changed. Updated to match it.' }]
        : []),
      { version, at: day(1), by: 'b3', action: 'checked', note: 'The source still matches.' },
    ],
    keywords: title.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3),
    answer: summary,
  };
});

/** Every synthetic article, with the id and AI line the service gives each. */
export const ARTICLES: Article[] = [...CORE.map((a) => ({ ...a, ...CORE_META[a.slug]! })), ...FEATURED, ...STUBS].map((a) => ({
  ...a,
  id: `art-${a.slug}`,
  aiAuthored: a.writtenBy === 'b3' || a.publishedBy === 'b3',
}));
