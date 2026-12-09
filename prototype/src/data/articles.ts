import type { Article, Change, Flag, QuickLink } from './types';

// Synthetic sample articles, written for the design prototype on 2026-12-09.
// They borrow the vocabulary in CONTEXT.md so the design can be judged with
// realistic content, but nobody has reviewed them as real Favor knowledge.

export const TOPICS = ['requests', 'tools and accounts', 'serving teams', 'about idk'] as const;

export const QUICK_LINKS: QuickLink[] = [
  { label: 'Basecamp', href: 'https://launchpad.37signals.com', external: true, note: 'where requests live' },
  { label: 'Rock', href: 'https://rock.favor.church', external: true, note: 'people, teams, and forms' },
  { label: 'Favor AI Guidelines', href: 'https://ai-usage.favor.church', external: true, note: 'what AI is okay for' },
  { label: 'Which template do I use', href: '/which-request-template' },
  { label: 'Connect your Basecamp', href: '/connect-basecamp' },
];

const guide = (checked: string) => ({ title: 'The GUIDE list in Basecamp', kind: 'Basecamp' as const, checked });

export const ARTICLES: Article[] = [
  {
    slug: 'basecamp-101',
    title: 'Basecamp 101',
    summary: 'What a request is, where it lives, and how it gets from asked to done.',
    topic: 'requests',
    visibility: 'signed-in',
    draftedBy: 'b3',
    reviewedBy: 'reviewer',
    reviewedAt: '2026-12-03',
    updatedAt: '2026-12-07',
    related: ['which-request-template', 'awaiting-reply', 'how-idk-works'],
    keywords: ['basecamp', 'request', 'requests', 'pipeline', 'triage', 'done', 'to-do', 'sop'],
    answer:
      'A request is a to-do in the request pipeline in Basecamp. You file it with the right template, Tech triages it, and it is done when the to-do is ticked off, plus a QA stamp where QA applies.',
    quickLinks: [
      { label: 'Open Basecamp', href: 'https://launchpad.37signals.com', external: true },
      { label: 'Which template do I use', href: '/which-request-template' },
    ],
    sources: [
      guide('2026-12-03'),
      { title: 'Request vocabulary (CONTEXT.md)', kind: 'Decision record', checked: '2026-12-03' },
      { title: 'A walk-through with the request processor', kind: 'A person', checked: '2026-11-28' },
    ],
    history: [
      { at: '2026-11-26', by: 'b3', action: 'drafted', note: 'Drafted from 3 sources.' },
      { at: '2026-11-28', by: 'editor', action: 'corrected', note: 'Said plainly that a chat message is not a request.' },
      { at: '2026-11-28', by: 'reviewer', action: 'published', note: 'Checked against the GUIDE list.' },
      { at: '2026-12-07', by: 'b3', action: 'corrected', note: 'Added the dashboard and app request kinds.' },
      { at: '2026-12-07', by: 'reviewer', action: 'published', note: 'Checked the two new rows.' },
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
        text: 'Not every chat thread needs a request. If you are not sure, ask B3. It will tell you which template fits, or that you do not need one.',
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
    draftedBy: 'b3',
    reviewedBy: 'reviewer',
    reviewedAt: '2026-12-05',
    updatedAt: '2026-12-05',
    related: ['basecamp-101', 'email-cut-offs', 'awaiting-reply'],
    keywords: ['template', 'templates', 'form', 'email', 'feature', 'dashboard', 'app', 'which', 'request a'],
    answer:
      'Pick by what you need. Something broken is a General issue. Something new is a Feature. Forms, emails, dashboards, and apps each have their own template. Tell me what you need and I will pick it and fill it in with you.',
    startsRequest: true,
    quickLinks: [{ label: 'Open the GUIDE list', href: 'https://launchpad.37signals.com', external: true }],
    sources: [guide('2026-12-05'), { title: 'Template registry notes', kind: 'Decision record', checked: '2026-12-05' }],
    history: [
      { at: '2026-12-04', by: 'b3', action: 'drafted', note: 'Drafted from the six templates in the GUIDE list.' },
      { at: '2026-12-05', by: 'reviewer', action: 'published', note: 'Checked each row against its template.' },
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
        text: 'Tell B3 what you need in your own words. It picks the template, fills in what you told it, and asks only for what is missing. Nothing is filed until you confirm it.',
      },
      {
        t: 'note',
        text: 'B3 never answers the "has your department head QA\'d this?" question for you. Only you can say that.',
      },
    ],
  },
  {
    slug: 'awaiting-reply',
    title: 'what Awaiting Reply means',
    summary: 'Tech asked you something. The next move is yours.',
    topic: 'requests',
    visibility: 'staff',
    draftedBy: 'b3',
    reviewedBy: 'reviewer',
    reviewedAt: '2026-12-01',
    updatedAt: '2026-12-01',
    related: ['basecamp-101', 'which-request-template'],
    keywords: ['awaiting', 'reply', 'waiting', 'stuck', 'status', 'follow up'],
    answer:
      'Awaiting Reply means Tech asked you for something and the next move is yours. The request waits until you answer in Basecamp.',
    quickLinks: [{ label: 'Open Basecamp', href: 'https://launchpad.37signals.com', external: true }],
    sources: [
      { title: 'Founder follow-up, Dec 1', kind: 'Decision record', checked: '2026-12-01' },
      guide('2026-12-01'),
    ],
    history: [
      { at: '2026-12-01', by: 'b3', action: 'drafted', note: 'Drafted from the founder follow-up.' },
      { at: '2026-12-01', by: 'reviewer', action: 'published', note: 'Checked the wording with the request processor.' },
    ],
    blocks: [
      {
        t: 'p',
        text: 'When a request is missing something, Tech asks you for it in Basecamp. From that moment the request is **Awaiting Reply**, and it waits for you.',
      },
      { t: 'h2', text: 'whose move is it' },
      {
        t: 'p',
        text: 'Yours. You made the request, so you own the reply. Tech does not chase.',
      },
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
    draftedBy: 'b3',
    reviewedBy: 'editor',
    reviewedAt: '2026-11-18',
    updatedAt: '2026-11-18',
    related: ['which-request-template', 'basecamp-101'],
    keywords: ['email', 'cut-off', 'cutoff', 'deadline', 'weekend', 'lead time', 'send'],
    answer:
      'Ask early. For an email that goes out on a weekend, the request needs to be in by Thursday, 11:59PM. A reader has said this article may be out of date, and an editor is checking it.',
    startsRequest: true,
    quickLinks: [{ label: 'Which template do I use', href: '/which-request-template' }],
    sources: [guide('2026-11-18')],
    history: [
      { at: '2026-11-17', by: 'b3', action: 'drafted', note: 'Drafted from the email request template.' },
      { at: '2026-11-18', by: 'editor', action: 'published', note: 'Checked the cut-off against the template.' },
      { at: '2026-12-08', by: 'staff', action: 'flagged', note: 'The template in Basecamp changed last week.' },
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
    draftedBy: 'b3',
    reviewedBy: 'reviewer',
    reviewedAt: '2026-12-02',
    updatedAt: '2026-12-02',
    related: ['use-your-own-ai', 'basecamp-101'],
    keywords: ['connect', 'basecamp', 'account', 'login', 'permission', 'disconnect', 'grant'],
    answer:
      'idk files requests as you, so it needs your own Basecamp account connected. The connection is yours. It only files what you confirm, and you can disconnect it any time.',
    quickLinks: [],
    sources: [{ title: 'Identity and delegated authorization (ADR 0003)', kind: 'Decision record', checked: '2026-12-02' }],
    history: [
      { at: '2026-12-02', by: 'b3', action: 'drafted', note: 'Drafted from ADR 0003.' },
      { at: '2026-12-02', by: 'reviewer', action: 'published', note: 'Checked against the decision record.' },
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
          'Nothing else. It never edits lists, templates, or other people\'s requests.',
        ],
      },
      { t: 'h2', text: 'taking it back' },
      { t: 'p', text: 'Open your account menu and choose **Disconnect Basecamp**. You can still file requests in Basecamp by hand, like always.' },
    ],
  },
  {
    slug: 'use-your-own-ai',
    title: 'using your own AI',
    summary: 'Already use Claude or ChatGPT? You can file requests from there.',
    topic: 'tools and accounts',
    visibility: 'staff',
    draftedBy: 'b3',
    reviewedBy: 'reviewer',
    reviewedAt: '2026-12-02',
    updatedAt: '2026-12-02',
    related: ['connect-basecamp', 'how-idk-works'],
    keywords: ['own ai', 'claude', 'chatgpt', 'codex', 'agent', 'mcp', 'prompt'],
    answer:
      'If you already use Claude, ChatGPT, or another assistant, copy the setup prompt from the Ask page into it. It connects to Rock MCP as you and follows the same templates and checks.',
    quickLinks: [{ label: 'Favor AI Guidelines', href: 'https://ai-usage.favor.church', external: true }],
    sources: [{ title: 'The own-agent path (ADR 0014)', kind: 'Decision record', checked: '2026-12-02' }],
    history: [
      { at: '2026-12-02', by: 'b3', action: 'drafted', note: 'Drafted from ADR 0014.' },
      { at: '2026-12-02', by: 'reviewer', action: 'published', note: 'Checked against the decision record.' },
    ],
    blocks: [
      { t: 'p', text: 'You do not have to use this page to get help with a request. If you already have an AI assistant, it can do the same job.' },
      { t: 'h2', text: 'what you need' },
      {
        t: 'ol',
        items: [
          'Access to Rock MCP. If you cannot reach it, you are probably not set up for this yet.',
          'The Basecamp connector switched on in your AI app. Without it, nothing can be filed.',
          'The setup prompt, copied from the Ask page.',
        ],
      },
      { t: 'note', text: 'On this path, what you type goes to your own AI provider. Check the Favor AI Guidelines first.' },
    ],
  },
  {
    slug: 'captains-start-here',
    title: 'captains, start here',
    summary: 'Where your roster and schedule live in Rock.',
    topic: 'serving teams',
    visibility: 'leaders',
    draftedBy: 'b3',
    reviewedBy: 'editor',
    reviewedAt: '2026-11-30',
    updatedAt: '2026-11-30',
    related: ['how-idk-works'],
    keywords: ['captain', 'roster', 'schedule', 'team', 'volunteer', 'serving'],
    answer:
      'Your teams are on your My Account page in Rock. From there, Roster shows who is on the team and Schedule shows who is serving when.',
    quickLinks: [{ label: 'My Account in Rock', href: 'https://rock.favor.church/myaccount', external: true }],
    sources: [{ title: 'Teams and Schedule pages in Rock', kind: 'Rock', checked: '2026-11-30' }],
    history: [
      { at: '2026-11-29', by: 'b3', action: 'drafted', note: 'Drafted from the Teams and Schedule pages.' },
      { at: '2026-11-30', by: 'editor', action: 'published', note: 'Walked through both pages as a captain.' },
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
    slug: 'how-idk-works',
    title: 'how idk works',
    summary: 'Who B3 is, where answers come from, and what to do when one is wrong.',
    topic: 'about idk',
    visibility: 'signed-in',
    draftedBy: 'b3',
    reviewedBy: 'reviewer',
    reviewedAt: '2026-12-08',
    updatedAt: '2026-12-08',
    related: ['basecamp-101'],
    keywords: ['idk', 'b3', 'banana', 'bananabot', 'who', 'works', 'source', 'wrong', 'feedback'],
    answer:
      'I am B3, Favor\'s knowledge worker. I draft and update articles from sources, and a person reviews each one before you see it. If something looks wrong, tell us on the article and an editor will check.',
    quickLinks: [],
    sources: [{ title: 'idk design proposal', kind: 'Decision record', checked: '2026-12-08' }],
    history: [
      { at: '2026-12-08', by: 'b3', action: 'drafted', note: 'Drafted from the design proposal.' },
      { at: '2026-12-08', by: 'reviewer', action: 'published', note: 'Checked every claim about what B3 can do.' },
    ],
    blocks: [
      { t: 'p', text: 'idk is where you go when you do not know something about how Favor runs. Not knowing is the point. Nobody is keeping score.' },
      { t: 'h2', text: 'who B3 is' },
      {
        t: 'p',
        text: 'B3 is a small banana in mint pajamas, and Favor\'s knowledge worker. It drafts articles and keeps them fresh, under the account **bananabot@favor.church**. When you see the pajama stripe, B3 wrote or suggested that part.',
      },
      { t: 'h2', text: 'where answers come from' },
      {
        t: 'p',
        text: 'Every article lists its sources and the date a person last checked it. The ink seal means a person reviewed it. B3 can draft. Only a person can publish.',
      },
      { t: 'h2', text: 'when B3 does not know' },
      { t: 'p', text: 'It says so. Then it offers the next step: search, start a request, or tell the editors something is missing.' },
      { t: 'h2', text: 'when something is wrong' },
      { t: 'p', text: 'Use **needs updating** at the end of any article. An editor gets your note, and the article says it is being checked until it is fixed.' },
    ],
  },
];

export const SEED_FLAGS: Flag[] = [
  {
    id: 'flag-1',
    slug: 'email-cut-offs',
    by: 'staff',
    at: '2026-12-08',
    note: 'The email template in Basecamp changed last week. I think the cut-off moved.',
    status: 'open',
  },
];

export const SEED_CHANGES: Change[] = [
  {
    id: 'change-1',
    slug: 'qa-stamps',
    by: 'b3',
    at: '2026-12-09',
    note: 'New article, drafted from 2 sources. It needs a person to check the examples.',
    title: 'QA stamps, explained',
    summary: 'What a QA stamp is, who gives one, and when a request needs it.',
    topic: 'requests',
    visibility: 'staff',
    isNew: true,
    status: 'waiting',
    sources: [
      { title: 'Lifecycle projection and QA (ADR 0007)', kind: 'Decision record', checked: '2026-12-09' },
      guide('2026-12-09'),
    ],
    blocks: [
      {
        t: 'p',
        text: 'A QA stamp is recorded proof that the right person checked the work. It is separate from the to-do being ticked off.',
      },
      { t: 'h2', text: 'who gives one' },
      { t: 'p', text: 'Usually your department head, for content. Tech records that it happened.' },
      { t: 'h2', text: 'when you need one' },
      {
        t: 'ul',
        items: ['Emails that go to people outside your team.', 'Forms the public will fill in.'],
      },
    ],
  },
];
