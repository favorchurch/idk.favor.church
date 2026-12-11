import type { Article, Block, Contribution, Escalation, Flag, Revision, Source } from '../../data/types';

// Synthetic sample articles, written for the design prototype. They borrow the vocabulary in
// CONTEXT.md so the design can be judged with realistic content. Nobody has checked them as real
// Favor knowledge, B3 did not really write them, and no person really stamped them.

/** A date some days before today, so "2 days ago" stays true whenever the prototype is opened. */
export function day(ago: number): string {
  const ms = Date.now() - ago * 86400000;
  // The person's own calendar day, not UTC's.
  return new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}


const guide = (checked: string): Source => ({ title: 'The GUIDE list in Basecamp', kind: 'Basecamp', checked });

const rev = (version: number, ago: number, by: string, action: Revision['action'], note: string): Revision => ({
  version,
  at: day(ago),
  by,
  action,
  note,
});

/** The first eleven articles. data/catalog.ts gives each its kind and subtopic, and adds the rest. */
export const CORE: Omit<Article, 'kind' | 'id' | 'aiAuthored'>[] = [
  {
    slug: 'basecamp-101',
    title: 'Basecamp 101',
    summary: 'What a request is, where it lives, and how it gets from asked to done.',
    topic: 'requests',
    visibility: 'signed-in',
    writtenBy: 'b3',
    version: 4,
    publishedBy: 'b3',
    updatedAt: day(3),
    check: { at: day(1), result: 'match' },
    stamp: { by: 'owner', at: day(2), version: 4 },
    watch: null,
    related: ['which-request-template', 'awaiting-reply', 'how-idk-works'],
    keywords: ['basecamp', 'request', 'requests', 'pipeline', 'triage', 'done', 'to-do', 'sop'],
    answer:
      'A request is a to-do in the request pipeline in Basecamp. You file it with the right template, Tech triages it, and it is done when the to-do is ticked off, plus a QA stamp where QA applies.',
    sources: [
      guide(day(1)),
      { title: 'Request vocabulary (CONTEXT.md)', kind: 'Decision record', checked: day(1) },
      { title: 'A walk-through with the request processor', kind: 'A person', checked: day(12) },
    ],
    history: [
      rev(1, 14, 'b3', 'published', 'Written from 3 sources and published.'),
      rev(2, 12, 'writer', 'corrected', 'Said plainly that a chat message is not a request.'),
      rev(3, 7, 'b3', 'updated', 'The GUIDE list gained two request kinds. Added dashboard and app.'),
      rev(4, 3, 'b3', 'updated', 'The triage list was renamed in Basecamp. Updated the name.'),
      rev(4, 2, 'owner', 'stamped', 'Read against the GUIDE list.'),
      rev(4, 1, 'b3', 'checked', 'All 3 sources still match.'),
    ],
    blocks: [
      {
        t: 'p',
        text: 'A request is a piece of work you ask Tech for. It lives in Basecamp as a to-do, and that to-do **is** the request. A chat message is not one. Neither is something you mentioned in a meeting.',
      },
      { t: 'h2', text: 'where requests live' },
      {
        t: 'p',
        text: 'Requests go in the request pipeline project in Basecamp. New ones land in the **For Triage** list, where Tech picks them up every day.',
      },
      { t: 'h2', text: 'the kinds of request' },
      {
        t: 'table',
        head: ['Kind', 'Use it when'],
        rows: [
          ['General issue', 'Something live is not working'],
          ['Feature or enhancement', 'You want something new, or something changed'],
          ['Form', 'You need a form built in Rock'],
          ['Email', 'You need an email sent'],
          ['Dashboard', 'You need numbers you can check yourself'],
          ['App', 'You need a new app set up'],
        ],
      },
      { t: 'h2', text: 'how a request moves' },
      {
        t: 'ol',
        items: [
          'You file it with the right template.',
          'Tech triages it, and may ask you for something.',
          'If Tech asks, the request is **Awaiting Reply** and the next move is yours.',
          'Tech does the work, or routes it to who can.',
          'The to-do gets ticked off. Where QA applies, a QA stamp is recorded too.',
        ],
      },
      {
        t: 'note',
        text: 'Not every chat thread needs a request. If you are not sure, ask idk. It will tell you which template fits, or that you do not need one.',
      },
      { t: 'h2', text: 'when it is done' },
      {
        t: 'p',
        text: 'Done means the to-do is ticked in Basecamp. Where a quality check applies, like a department head signing off on content, done also needs that QA stamp.',
      },
    ],
  },
  {
    slug: 'which-request-template',
    title: 'which template do I use',
    summary: 'Six templates, one question each. Find yours in under a minute.',
    topic: 'requests',
    visibility: 'staff',
    writtenBy: 'b3',
    version: 2,
    publishedBy: 'b3',
    updatedAt: day(5),
    check: { at: day(1), result: 'match' },
    stamp: null,
    watch: null,
    related: ['basecamp-101', 'email-cut-offs', 'awaiting-reply'],
    keywords: ['template', 'templates', 'form', 'email', 'feature', 'dashboard', 'app', 'which', 'request a'],
    answer:
      'Pick by what you need. Something broken is a General issue. Something new is a Feature. Forms, emails, dashboards, and apps each have their own template. Tell me what you need and I will pick it and fill it in with you.',
    sources: [guide(day(1)), { title: 'Template registry notes', kind: 'Decision record', checked: day(1) }],
    history: [
      rev(1, 9, 'b3', 'published', 'Written from the six templates in the GUIDE list and published.'),
      rev(2, 5, 'b3', 'updated', 'The dashboard template changed its first question. Updated that row.'),
      rev(2, 1, 'b3', 'checked', 'Both sources still match.'),
    ],
    blocks: [
      {
        t: 'p',
        text: 'The templates are long on purpose. They ask everything up front so nobody has to chase you later. You only need to pick the right one.',
      },
      { t: 'h2', text: 'pick by what you need' },
      {
        t: 'table',
        head: ['If you would say', 'Use'],
        rows: [
          ['"This page is broken"', 'General issue request'],
          ['"Can it also do this?"', 'Feature or enhancement request'],
          ['"I need people to sign up"', 'Form request'],
          ['"I need to tell people something"', 'Email request'],
          ['"I need to see the numbers"', 'Dashboard request'],
          ['"I need a whole new tool"', 'App request'],
        ],
      },
      { t: 'h2', text: 'or skip the picking' },
      {
        t: 'p',
        text: 'Tell idk what you need in your own words. It picks the template, fills in what you told it, and asks only for what is missing. Nothing is filed until you confirm it.',
      },
      {
        t: 'note',
        text: 'idk never answers the "has your department head QA\'d this?" question for you. Only you can say that.',
      },
    ],
  },
  {
    slug: 'awaiting-reply',
    title: 'what Awaiting Reply means',
    summary: 'Tech asked you something. The next move is yours.',
    topic: 'requests',
    visibility: 'staff',
    writtenBy: 'b3',
    version: 1,
    publishedBy: 'b3',
    updatedAt: day(9),
    check: { at: day(2), result: 'match' },
    stamp: { by: 'owner', at: day(8), version: 1 },
    watch: null,
    related: ['basecamp-101', 'which-request-template'],
    keywords: ['awaiting', 'reply', 'waiting', 'stuck', 'status', 'follow up'],
    answer:
      'Awaiting Reply means Tech asked you for something and the next move is yours. The request waits until you answer in Basecamp.',
    sources: [{ title: 'Founder follow-up, Dec 1', kind: 'Decision record', checked: day(2) }, guide(day(2))],
    history: [
      rev(1, 9, 'b3', 'published', 'Written from the founder follow-up and published.'),
      rev(1, 8, 'owner', 'stamped', 'Checked the wording with the request processor.'),
      rev(1, 2, 'b3', 'checked', 'Both sources still match.'),
    ],
    blocks: [
      {
        t: 'p',
        text: 'When a request is missing something, Tech asks you for it in Basecamp. From that moment the request is **Awaiting Reply**, and it waits for you.',
      },
      { t: 'h2', text: 'whose move is it' },
      { t: 'p', text: 'Yours. You made the request, so you own the reply. Tech does not chase.' },
      { t: 'h2', text: 'what to do' },
      {
        t: 'ul',
        items: [
          'Open the request in Basecamp and read what Tech asked.',
          'Answer in the same to-do, so the whole story stays in one place.',
          'If you no longer need it, say so. That is a fine answer.',
        ],
      },
    ],
  },
  {
    slug: 'email-cut-offs',
    title: 'when to ask for an email',
    summary: 'Lead times for email requests, and the weekend cut-off.',
    topic: 'requests',
    visibility: 'staff',
    writtenBy: 'b3',
    version: 1,
    publishedBy: 'b3',
    updatedAt: day(22),
    check: { at: day(1), result: 'changed' },
    stamp: { by: 'owner', at: day(21), version: 1 },
    watch: {
      state: 'escalated',
      reason: 'Two sources disagree about the weekend cut-off, so B3 did not pick one. A person is deciding.',
    },
    related: ['which-request-template', 'basecamp-101'],
    keywords: ['email', 'cut-off', 'cutoff', 'deadline', 'weekend', 'lead time', 'send'],
    answer:
      'Ask early. This article says a weekend email needs its request in by Thursday, 11:59PM. Two sources now disagree about that time, and a person is deciding which is right, so check with Tech if you are close to it.',
    startsRequest: 'email',
    sources: [guide(day(1)), { title: 'The Email request template', kind: 'Basecamp', checked: day(1) }],
    history: [
      rev(1, 22, 'b3', 'published', 'Written from the email request template and published.'),
      rev(1, 21, 'owner', 'stamped', 'Checked the cut-off against the template.'),
      rev(1, 2, 'staff', 'flagged', 'The email template in Basecamp changed last week. I think the cut-off moved.'),
      rev(1, 1, 'b3', 'checked', 'The template and the GUIDE list now give different cut-offs.'),
      rev(1, 1, 'b3', 'escalated', 'Two authoritative sources disagree. Sent to the owner of the requests section.'),
    ],
    blocks: [
      {
        t: 'p',
        text: 'Emails need time for writing, a look from your department head, and a test send. The earlier you ask, the calmer it goes.',
      },
      { t: 'h2', text: 'the weekend cut-off' },
      {
        t: 'p',
        text: 'For an email that goes out on a Saturday or Sunday, your request needs to be in by **Thursday, 11:59PM**.',
      },
      { t: 'h2', text: 'what to have ready' },
      {
        t: 'ul',
        items: [
          'Who it is for.',
          'What you want them to do after reading.',
          'The date and time it should go out.',
          'Whether your department head has seen the content.',
        ],
      },
    ],
  },
  {
    slug: 'connect-basecamp',
    title: 'connecting your Basecamp',
    summary: 'Why idk asks for your own Basecamp account, and how to take it back.',
    topic: 'tools and accounts',
    visibility: 'staff',
    writtenBy: 'owner',
    version: 1,
    publishedBy: 'owner',
    updatedAt: day(8),
    check: { at: day(2), result: 'match' },
    stamp: { by: 'owner', at: day(8), version: 1 },
    watch: null,
    related: ['use-your-own-ai', 'basecamp-101'],
    keywords: ['connect', 'basecamp', 'account', 'login', 'permission', 'disconnect', 'grant'],
    answer:
      'idk files requests as you, so it needs your own Basecamp account connected. The connection is yours. It only files what you confirm, and you can disconnect it any time.',
    sources: [{ title: 'Identity and delegated authorization (ADR 0003)', kind: 'Decision record', checked: day(2) }],
    history: [
      rev(1, 8, 'owner', 'published', 'Written by a person and published.'),
      rev(1, 8, 'owner', 'stamped', 'Checked against the decision record.'),
      rev(1, 2, 'b3', 'checked', 'The source still matches.'),
    ],
    blocks: [
      {
        t: 'p',
        text: 'When a request is filed from idk, it shows up in Basecamp under your name, exactly as if you had typed it there. For that to work, idk needs your own Basecamp account connected.',
      },
      { t: 'h2', text: 'what the connection can do' },
      {
        t: 'ul',
        items: [
          'File a request you have read and confirmed.',
          "Nothing else. It never edits lists, templates, or other people's requests.",
        ],
      },
      { t: 'h2', text: 'taking it back' },
      {
        t: 'p',
        text: 'Open your account menu, choose **what idk knows about you**, and disconnect Basecamp. You can still file requests in Basecamp by hand, like always.',
      },
    ],
  },
  {
    slug: 'use-your-own-ai',
    title: 'using your own AI',
    summary: 'Already use Claude or ChatGPT? You can file requests from there.',
    topic: 'tools and accounts',
    visibility: 'staff',
    writtenBy: 'b3',
    version: 1,
    publishedBy: 'b3',
    updatedAt: day(8),
    check: { at: day(2), result: 'match' },
    stamp: null,
    watch: null,
    related: ['connect-basecamp', 'how-idk-works'],
    keywords: ['own ai', 'claude', 'chatgpt', 'codex', 'agent', 'mcp', 'prompt'],
    answer:
      'If you already use Claude, ChatGPT, or another assistant, it can do the same job. It connects to Rock MCP as you and follows the same templates and checks.',
    sources: [{ title: 'The own-agent path (ADR 0014)', kind: 'Decision record', checked: day(2) }],
    history: [
      rev(1, 8, 'b3', 'published', 'Written from ADR 0014 and published.'),
      rev(1, 2, 'b3', 'checked', 'The source still matches.'),
    ],
    blocks: [
      {
        t: 'p',
        text: 'You do not have to use idk to get help with a request. If you already have an AI assistant, it can do the same job.',
      },
      { t: 'h2', text: 'what you need' },
      {
        t: 'ol',
        items: [
          'Access to Rock MCP. If you cannot reach it, you are probably not set up for this yet.',
          'The Basecamp connector switched on in your AI app. Without it, nothing can be filed.',
          'The setup prompt, which Tech shares with you.',
        ],
      },
      {
        t: 'note',
        text: 'On this path, what you type goes to your own AI provider. Check the Favor AI Guidelines first.',
      },
    ],
  },
  {
    slug: 'captains-start-here',
    title: 'captains, start here',
    summary: 'Where your roster and schedule live in Rock.',
    topic: 'serving teams',
    visibility: 'leaders',
    writtenBy: 'writer',
    version: 2,
    publishedBy: 'b3',
    updatedAt: day(6),
    check: { at: day(2), result: 'match' },
    stamp: null,
    watch: null,
    related: ['running-check-in', 'how-idk-works'],
    keywords: ['captain', 'roster', 'schedule', 'team', 'volunteer', 'serving'],
    answer:
      'Your teams are on your My Account page in Rock. From there, Roster shows who is on the team and Schedule shows who is serving when.',
    sources: [{ title: 'Teams and Schedule pages in Rock', kind: 'Rock', checked: day(2) }],
    history: [
      rev(1, 11, 'b3', 'published', 'Written from the Teams and Schedule pages and published.'),
      rev(2, 6, 'writer', 'corrected', 'Rewrote the roster steps after walking through them as a captain.'),
      rev(2, 6, 'b3', 'checked', 'Checked the correction against the source and published it.'),
      rev(2, 2, 'b3', 'checked', 'The source still matches.'),
    ],
    blocks: [
      { t: 'p', text: 'Welcome to the team. Two pages in Rock cover most of what a captain needs each week.' },
      { t: 'h2', text: 'your roster' },
      { t: 'p', text: 'Open **My Account** in Rock and find your team. **Roster** lists everyone on it.' },
      { t: 'h2', text: 'your schedule' },
      { t: 'p', text: '**Schedule** shows who is serving at each service, and who has said yes.' },
    ],
  },
  {
    slug: 'running-check-in',
    title: 'running check-in',
    summary: 'Opening a check-in station, start to first label.',
    topic: 'serving teams',
    visibility: 'leaders',
    writtenBy: 'b3',
    version: 1,
    publishedBy: 'b3',
    updatedAt: day(10),
    check: { at: day(2), result: 'match' },
    stamp: null,
    watch: null,
    related: ['label-wont-print', 'captains-start-here'],
    keywords: ['check-in', 'checkin', 'station', 'kiosk', 'label', 'sunday', 'kids'],
    answer:
      'Sign in to the station with your team login, pick your area, and print a test label before the doors open. If the label does not print, there is a short guide for that.',
    sources: [{ title: 'Check-in station setup in Rock', kind: 'Rock', checked: day(2) }],
    history: [
      rev(1, 10, 'b3', 'published', 'Written from the check-in station setup page and published.'),
      rev(1, 2, 'b3', 'checked', 'The source still matches.'),
    ],
    blocks: [
      { t: 'p', text: 'Three steps get a check-in station ready. Give yourself 15 minutes before the doors open.' },
      { t: 'h2', text: 'open the station' },
      {
        t: 'ol',
        items: [
          'Sign in with your team login.',
          'Pick the area you are serving in.',
          'Print a **test label** before the first family arrives.',
        ],
      },
      { t: 'h2', text: 'during the service' },
      { t: 'p', text: 'Search by name or phone number. If a family is new, send them to the welcome desk first.' },
      { t: 'h2', text: 'closing' },
      { t: 'p', text: 'Sign out of the station. The roster for the next service loads by itself.' },
    ],
  },
  {
    slug: 'label-wont-print',
    title: "when a label won't print",
    summary: 'The four things to try at a check-in station, in order.',
    topic: 'serving teams',
    visibility: 'leaders',
    writtenBy: 'b3',
    version: 1,
    publishedBy: 'b3',
    updatedAt: day(4),
    check: { at: day(1), result: 'match' },
    stamp: null,
    watch: null,
    related: ['running-check-in'],
    keywords: ['label', 'print', 'printer', 'check-in', 'checkin', 'stuck', 'reprint', 'troubleshoot'],
    answer:
      'Try these in order: check the printer has labels, reprint from the station, restart the printer, then switch to the spare station. If it still fails, tell your captain.',
    sources: [
      { title: 'Check-in station setup in Rock', kind: 'Rock', checked: day(1) },
      { title: 'A walk-through with the check-in team', kind: 'A person', checked: day(4) },
    ],
    history: [
      rev(1, 4, 'b3', 'published', 'Written from 2 sources and published.'),
      rev(1, 1, 'b3', 'checked', 'Both sources still match.'),
    ],
    blocks: [
      { t: 'p', text: 'A label that will not print is almost always one of four things. Try them in this order.' },
      { t: 'h2', text: 'the four things' },
      {
        t: 'ol',
        items: [
          'Check the printer has labels, and the lid is shut.',
          'Tap **Reprint** on the station.',
          'Turn the printer off, wait 10 seconds, and turn it on.',
          'Move the family to the spare station.',
        ],
      },
      { t: 'h2', text: 'if none of that works' },
      { t: 'p', text: 'Tell your captain. They can write the label by hand and report the printer to Tech.' },
    ],
  },
  {
    slug: 'first-week',
    title: 'your first week on staff',
    summary: 'The five things to set up, and who to ask for each.',
    topic: 'new here',
    visibility: 'staff',
    writtenBy: 'b3',
    version: 2,
    publishedBy: 'b3',
    updatedAt: day(6),
    check: { at: day(2), result: 'match' },
    stamp: { by: 'owner', at: day(13), version: 1 },
    watch: null,
    related: ['basecamp-101', 'connect-basecamp', 'which-request-template'],
    keywords: ['new', 'first week', 'onboarding', 'start', 'set up', 'accounts'],
    answer:
      'Five things: your Rock account, your Basecamp invite, Google Chat, your team, and how to ask Tech for something. The article walks through each one.',
    sources: [
      { title: 'New staff checklist', kind: 'Guidelines', checked: day(2) },
      guide(day(2)),
    ],
    history: [
      rev(1, 14, 'b3', 'published', 'Written from the new staff checklist and published.'),
      rev(1, 13, 'owner', 'stamped', 'Read against the checklist.'),
      rev(2, 6, 'b3', 'updated', 'The checklist added Google Chat spaces. Added that step.'),
      rev(2, 2, 'b3', 'checked', 'Both sources still match.'),
    ],
    blocks: [
      { t: 'p', text: 'Welcome. Nobody expects you to know how everything works yet. These five things cover the first week.' },
      { t: 'h2', text: 'your accounts' },
      {
        t: 'ul',
        items: [
          '**Rock**: sign in once so your profile exists.',
          '**Basecamp**: accept the invite in your email.',
          '**Google Chat**: join the spaces your team lead adds you to.',
        ],
      },
      { t: 'h2', text: 'your team' },
      { t: 'p', text: 'Your team lead shows you where your team keeps its plans. Ask them which Basecamp projects matter to you.' },
      { t: 'h2', text: 'asking Tech for something' },
      {
        t: 'p',
        text: 'Tech takes requests in Basecamp, and each kind has a template. You do not need to learn them. Tell idk what you need and it gets the request ready with you.',
      },
    ],
  },
  {
    slug: 'how-idk-works',
    title: 'how idk works',
    summary: 'Who B3 is, where answers come from, and what to do when one is wrong.',
    topic: 'about idk',
    visibility: 'signed-in',
    writtenBy: 'b3',
    version: 2,
    publishedBy: 'b3',
    updatedAt: day(2),
    check: { at: day(1), result: 'match' },
    stamp: null,
    watch: null,
    related: ['basecamp-101'],
    keywords: ['idk', 'b3', 'banana', 'bananabot', 'who', 'works', 'source', 'wrong', 'stamp', 'checked'],
    answer:
      "idk is your assistant. It answers from Favor's knowledge base, which B3 keeps. B3 writes articles from sources and checks them on its own. A stamp means a person also read that version.",
    sources: [{ title: 'idk design proposal', kind: 'Decision record', checked: day(1) }],
    history: [
      rev(1, 9, 'b3', 'published', 'Written from the design proposal and published.'),
      rev(2, 2, 'b3', 'updated', 'The proposal changed how articles are checked. Rewrote two sections.'),
      rev(2, 1, 'b3', 'checked', 'The source still matches.'),
    ],
    blocks: [
      {
        t: 'p',
        text: 'idk is where you go when you do not know something about how Favor runs. Not knowing is the point. Nobody is keeping score.',
      },
      { t: 'h2', text: 'yours, and everyone’s' },
      {
        t: 'p',
        text: 'Your conversations, your stars, and your reading history are **yours**. Nobody else can see them. The articles are shared: everyone who may read one sees the same text.',
      },
      { t: 'h2', text: 'who B3 is' },
      {
        t: 'p',
        text: 'B3 is a small banana in mint pajamas, and the steward of the knowledge base. It writes articles from sources and keeps them fresh, under the account **bananabot@favor.church**. The pajama stripe marks its work.',
      },
      { t: 'h2', text: 'written, checked, stamped' },
      {
        t: 'ul',
        items: [
          '**Written** says who wrote this version: B3 or a person.',
          '**Checked** says when B3 last compared it with its sources. That check is automatic.',
          '**Stamped** says a person read this version and put their name on it. Most articles do not have one, and that is fine.',
        ],
      },
      { t: 'h2', text: 'when idk does not know' },
      { t: 'p', text: 'It says so. Then it offers the next step: search, or start a request.' },
      { t: 'h2', text: 'when something is wrong' },
      {
        t: 'p',
        text: 'Use **needs updating** at the end of any article. B3 checks it against the sources. If the sources settle it, B3 fixes it. If they do not, a person decides.',
      },
    ],
  },
];

export const SEED_FLAGS: Flag[] = [
  {
    id: 'flag-1',
    slug: 'email-cut-offs',
    by: 'staff',
    at: day(2),
    note: 'The email template in Basecamp changed last week. I think the cut-off moved.',
    status: 'open',
  },
];

const cutOffProposal: Block[] = [
  {
    t: 'p',
    text: 'Emails need time for writing, a look from your department head, and a test send. The earlier you ask, the calmer it goes.',
  },
  { t: 'h2', text: 'the weekend cut-off' },
  {
    t: 'p',
    text: 'For an email that goes out on a Saturday or Sunday, your request needs to be in by **Wednesday, 6PM**.',
  },
  { t: 'h2', text: 'what to have ready' },
  {
    t: 'ul',
    items: [
      'Who it is for.',
      'What you want them to do after reading.',
      'The date and time it should go out.',
      'Whether your department head has seen the content.',
    ],
  },
];

export const SEED_ESCALATIONS: Escalation[] = [
  {
    id: 'esc-1',
    slug: 'email-cut-offs',
    topic: 'requests',
    visibility: 'staff',
    raisedAt: day(1),
    reason: 'conflict',
    summary: 'Change the weekend cut-off from Thursday, 11:59PM to Wednesday, 6PM.',
    why: 'Two sources B3 treats as authoritative give different cut-offs. B3 does not choose between them.',
    evidence: [
      { source: 'The Email request template', kind: 'Basecamp', says: 'Weekend sends: request in by Wednesday, 6PM.' },
      { source: 'The GUIDE list in Basecamp', kind: 'Basecamp', says: 'Weekend sends: request in by Thursday, 11:59PM.' },
    ],
    proposal: {
      title: 'when to ask for an email',
      summary: 'Lead times for email requests, and the weekend cut-off.',
      blocks: cutOffProposal,
      sources: [guide(day(1)), { title: 'The Email request template', kind: 'Basecamp', checked: day(1) }],
      writtenBy: 'b3',
    },
    status: 'open',
  },
  {
    id: 'esc-2',
    slug: 'who-sees-request-notes',
    topic: 'requests',
    visibility: 'leaders',
    raisedAt: day(3),
    reason: 'restricted-source',
    summary: 'Publish a new article for leaders, “who can see a request’s notes”.',
    why: 'Its only source is staff-only. B3 can read that source, and that does not make it B3’s to share with leaders.',
    evidence: [
      {
        source: 'Request pipeline access notes',
        kind: 'Decision record',
        says: 'Staff only. Lists who can open triage notes on a request.',
      },
    ],
    proposal: {
      title: 'who can see a request’s notes',
      summary: 'Which notes on a request your team can read, and which stay with Tech.',
      blocks: [
        { t: 'p', text: 'Everyone on a request can read its comments. Triage notes are different: they stay with Tech.' },
        { t: 'h2', text: 'what your team sees' },
        { t: 'p', text: 'The request, its comments, and its status. Nothing from triage.' },
      ],
      sources: [{ title: 'Request pipeline access notes', kind: 'Decision record', checked: day(3) }],
      writtenBy: 'b3',
    },
    isNew: true,
    status: 'open',
  },
];

export const SEED_CONTRIBUTIONS: Contribution[] = [
  {
    id: 'contrib-1',
    slug: 'label-wont-print',
    by: 'writer',
    at: day(1),
    note: 'Adding the reset button step the check-in team showed me.',
    title: "when a label won't print",
    summary: 'The five things to try at a check-in station, in order.',
    topic: 'serving teams',
    visibility: 'leaders',
    status: 'draft',
    sources: [
      { title: 'Check-in station setup in Rock', kind: 'Rock', checked: day(1) },
      { title: 'A walk-through with the check-in team', kind: 'A person', checked: day(4) },
    ],
    blocks: [
      { t: 'p', text: 'A label that will not print is almost always one of five things. Try them in this order.' },
      { t: 'h2', text: 'the five things' },
      {
        t: 'ol',
        items: [
          'Check the printer has labels, and the lid is shut.',
          'Tap **Reprint** on the station.',
          'Hold the reset button on the back for 3 seconds.',
          'Turn the printer off, wait 10 seconds, and turn it on.',
          'Move the family to the spare station.',
        ],
      },
      { t: 'h2', text: 'if none of that works' },
      { t: 'p', text: 'Tell your captain. They can write the label by hand and report the printer to Tech.' },
    ],
  },
  {
    id: 'contrib-2',
    slug: 'captains-start-here',
    by: 'writer',
    at: day(6),
    note: 'Rewrote the roster steps after walking through them as a captain.',
    title: 'captains, start here',
    summary: 'Where your roster and schedule live in Rock.',
    topic: 'serving teams',
    visibility: 'leaders',
    status: 'published',
    outcome: 'B3 checked it against 1 source and published it. No person has stamped it.',
    sources: [{ title: 'Teams and Schedule pages in Rock', kind: 'Rock', checked: day(6) }],
    blocks: [],
  },
  {
    id: 'contrib-3',
    slug: 'running-check-in',
    by: 'writer',
    at: day(8),
    note: 'Stations should be opened 30 minutes early, not 15.',
    title: 'running check-in',
    summary: 'Opening a check-in station, start to first label.',
    topic: 'serving teams',
    visibility: 'leaders',
    status: 'returned',
    outcome: 'B3 could not find “30 minutes” in a source. Say where it is written, and send it again.',
    sources: [{ title: 'Check-in station setup in Rock', kind: 'Rock', checked: day(8) }],
    blocks: [],
  },
];
