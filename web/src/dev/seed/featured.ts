// The representative articles: one of each kind, written to show what B3's publishing canvas can
// carry. SYNTHETIC. Nobody has checked any of this as real Favor knowledge, the campuses are
// placeholders, B3 did not really write it, and no person really stamped it.
//
// Every article here is made only of the typed blocks in types.ts. That is the point: a
// procedure, a tutorial, a troubleshooting guide, a policy, a reference and an onboarding path
// all come out of one closed vocabulary.
import { day } from './articles';
import type { Article, Revision, Source } from '../../data/types';

const rev = (version: number, ago: number, by: string, action: Revision['action'], note: string): Revision => ({
  version,
  at: day(ago),
  by,
  action,
  note,
});
const src = (title: string, kind: Source['kind'], ago = 1): Source => ({ title, kind, checked: day(ago) });

type Draft = Omit<Article, 'writtenBy' | 'publishedBy' | 'watch' | 'stamp' | 'check' | 'id' | 'aiAuthored'> & Partial<Article>;

const make = (a: Draft): Article => ({
  id: `art-${a.slug}`,
  aiAuthored: true,
  writtenBy: 'b3',
  publishedBy: 'b3',
  watch: null,
  stamp: null,
  check: { at: day(1), result: 'match' },
  ...a,
});

export const FEATURED: Article[] = [
  // ---------- A procedure ----------
  make({
    slug: 'weekend-email',
    title: 'sending a weekend email',
    summary: 'The agreed way to get an email out on a Saturday or Sunday, from asking to approving.',
    topic: 'email',
    kind: 'sop',
    visibility: 'staff',
    version: 4,
    updatedAt: day(2),
    stamp: { by: 'owner', at: day(9), version: 2 },
    related: ['email-cut-offs', 'email-merge-fields', 'which-request-template'],
    keywords: ['weekend', 'email', 'send', 'saturday', 'sunday', 'test send', 'approve', 'procedure'],
    answer:
      'Ask by Wednesday, 6PM for an email that goes out on a Saturday or Sunday. File an Email request, have your department head read the content, and approve the test send Tech sends you.',
    startsRequest: 'email',
    sources: [
      src('The Email request template', 'Basecamp'),
      src('The GUIDE list in Basecamp', 'Basecamp'),
      src('A walk-through with the request processor', 'A person', 9),
    ],
    history: [
      rev(1, 30, 'b3', 'published', 'Written from 3 sources and published.'),
      rev(2, 12, 'b3', 'updated', 'The Email request template gained a question about the test send. Added step 4.'),
      rev(2, 9, 'owner', 'stamped', 'Read against the Email request template.'),
      rev(3, 4, 'b3', 'updated', 'A source gave a new cut-off. Changed “Wednesday, 6PM” to “Thursday, 12PM”.'),
      rev(4, 2, 'b3', 'rolled-back', 'The new cut-off came from a draft, not the template. Put version 2’s cut-off back, and kept step 4.'),
      rev(4, 1, 'b3', 'checked', 'All 3 sources still match.'),
    ],
    blocks: [
      {
        t: 'answer',
        text: 'Ask by **Wednesday, 6PM** for an email that goes out on a Saturday or Sunday. File an Email request, have your department head read the content, and approve the test send Tech sends you.',
      },
      {
        t: 'facts',
        items: [
          { label: 'Ask by', value: 'Wednesday, 6PM' },
          { label: 'Who sends it', value: 'Tech' },
          { label: 'You approve', value: 'The test send' },
          { label: 'Your time', value: 'About 20 minutes' },
        ],
      },
      { t: 'h2', text: 'before you start' },
      {
        t: 'prereqs',
        items: [
          'The words of the email, or a clear note of what it should say.',
          'Who it is for. “Everyone” is almost never the answer.',
          'The date and time it should go out.',
          'A yes from your department head on the content.',
        ],
      },
      { t: 'h2', text: 'the procedure' },
      {
        t: 'steps',
        items: [
          {
            title: 'File an Email request',
            text: 'Ask idk for an email and it fills the template with you. Or use the **Email request** template in Basecamp yourself.[^1]',
          },
          {
            title: 'Say who it is for',
            text: 'Name the group the way Rock names it, like “volunteers who served this year”. Tech builds the list from that.',
            tip: 'Not sure the group exists in Rock? Say what the people have in common. Tech will find the right list.',
          },
          {
            title: 'Get the content read',
            text: 'Your department head reads the words before Tech builds anything. The template asks you to confirm this, and only you can answer it.',
          },
          {
            title: 'Approve the test send',
            text: 'Tech sends the finished email to you first. Read it on your phone, tap every link, and reply on the request.[^1]',
            figure: {
              asset: 'email-test-send',
              alt: 'A test email open on a phone. A banner at the top says it is a test, and the greeting uses the reader’s first name.',
              caption: 'A test send, as it lands in your inbox.',
              marks: [
                { x: 66.9, y: 12.5, text: 'The test banner. Real sends never carry it.' },
                { x: 35, y: 32.5, side: 'w', text: 'The greeting should show a first name, not a code.' },
                { x: 62.5, y: 77, text: 'Tap the button. It should open the right page.' },
              ],
            },
          },
          {
            title: 'Watch it go',
            text: 'Tech schedules the send and ticks the to-do when it is out. That tick is “done”.',
          },
        ],
      },
      {
        t: 'callout',
        tone: 'important',
        title: 'No reply, no send',
        text: 'Tech does not send on silence. If you have not approved the test by **Friday, 12PM**, the email waits for the next send window.',
      },
      { t: 'h2', text: 'lead times' },
      {
        t: 'timeline',
        items: [
          { when: 'Wednesday, 6PM', title: 'Cut-off', text: 'Your request is in, with the content read.' },
          { when: 'Thursday', title: 'Tech builds it', text: 'You may get a question. Answer it the same day.' },
          { when: 'Friday, 12PM', title: 'Approve the test', text: 'Your reply on the request is the approval.' },
          { when: 'Saturday or Sunday', title: 'It goes out', text: 'At the time you asked for.' },
        ],
      },
      { t: 'h2', text: 'check before you approve' },
      {
        t: 'checklist',
        id: 'weekend-email-approve',
        title: 'Read the test send for these',
        items: [
          'The greeting shows a real first name.',
          'Every date and time is right, in Favor’s style.',
          'Every link opens the page you meant.',
          'It reads well on a phone.',
          'It went to you only, and says it is a test.',
        ],
      },
      { t: 'h2', text: 'at your campus' },
      {
        t: 'campus',
        standard: 'Weekend emails are requested by Wednesday, 6PM and sent by Tech, for every campus.',
        campuses: [
          { name: 'Sample North', text: 'The campus pastor reads the content as well as the department head.' },
          { name: 'Sample Online', text: 'Sends go out at 7AM, so people overseas get them before the first stream.' },
        ],
      },
      { t: 'h2', text: 'if you missed the cut-off' },
      {
        t: 'p',
        text: 'File the request anyway, and say plainly that it is late and why. Tech will tell you whether this weekend is still possible.',
      },
      {
        t: 'callout',
        tone: 'warning',
        title: 'Do not send it yourself',
        text: 'A group email from your own inbox skips the unsubscribe list. People who asked not to hear from us would hear from us.',
      },
      { t: 'request', kind: 'email', text: 'Ready to ask? idk fills the Email request with you, and you confirm before anything is filed.' },
      { t: 'h2', text: 'questions people ask' },
      {
        t: 'faq',
        items: [
          {
            q: 'Can I change the words after the test send?',
            a: 'Yes. Reply on the request with the change. Tech sends a new test, and the clock for approving it starts again.',
          },
          {
            q: 'What if it has to go out on a weekday?',
            a: 'Weekday sends need two working days. See [when to ask for an email](/email-cut-offs).',
          },
          {
            q: 'Who can see my request?',
            a: 'Everyone on the request pipeline project in Basecamp. Do not put anything private in it.',
          },
        ],
      },
      {
        t: 'links',
        title: 'Related',
        items: [
          { label: 'Merge fields for emails', href: '/email-merge-fields', note: 'What Tech can fill in for each reader' },
          { label: 'Which template do I use', href: '/which-request-template' },
        ],
      },
    ],
  }),

  // ---------- A tutorial ----------
  make({
    slug: 'build-your-roster',
    title: 'build your team’s roster in Rock',
    summary: 'Add your people, give each one a role, and see who is serving this Sunday. About 15 minutes.',
    topic: 'serving teams',
    sub: 'captains',
    kind: 'tutorial',
    visibility: 'leaders',
    version: 2,
    updatedAt: day(6),
    related: ['captains-start-here', 'first-30-days-captain', 'running-check-in'],
    keywords: ['roster', 'team', 'add', 'volunteer', 'role', 'captain', 'schedule', 'tutorial'],
    answer:
      'Open your team in Rock, choose Add member, pick the person, and give them a serving role. The schedule page then shows them on the Sundays they accepted.',
    sources: [src('Teams and Schedule pages in Rock', 'Rock'), src('A walk-through with a check-in captain', 'A person', 6)],
    history: [
      rev(1, 20, 'b3', 'published', 'Written from 2 sources and published.'),
      rev(2, 6, 'b3', 'updated', 'Rock moved the Add member button. Redrew the first picture and changed step 2.'),
      rev(2, 1, 'b3', 'checked', 'Both sources still match.'),
    ],
    blocks: [
      {
        t: 'lead',
        text: 'A roster is the list of people on your team and what each one does. Build it once and Rock does the reminding for you.',
      },
      {
        t: 'facts',
        items: [
          { label: 'Takes', value: '15 minutes' },
          { label: 'You need', value: 'Captain access' },
          { label: 'You will have', value: 'A roster with roles' },
        ],
      },
      {
        t: 'prereqs',
        title: 'Have these ready',
        items: [
          'The names of the people on your team.',
          'What each person does: greeter, check-in, runner, and so on.',
          'Rock open on a laptop. This is fiddly on a phone.',
        ],
      },
      { t: 'h2', text: 'add your people' },
      {
        t: 'steps',
        items: [
          {
            title: 'Open your team',
            text: 'In Rock, go to **Teams** and choose your team. You only see teams you captain.',
          },
          {
            title: 'Choose Add member',
            text: 'It is above the list, on the right.',
            figure: {
              asset: 'rock-team-roster',
              alt: 'A team page in Rock. A list of four members with their roles, and an Add member button above the list on the right.',
              caption: 'Your team page. Yours will have your people in it.',
              marks: [
                { x: 73.75, y: 20, side: 'w', text: 'Add member.' },
                { x: 33.75, y: 39, text: 'Each row is one person.' },
                { x: 72.5, y: 54, text: 'Their serving role.' },
              ],
            },
          },
          {
            title: 'Find the person',
            text: 'Type their name. Pick the record with the right photo or email. If two look the same, pick neither and tell Tech.',
            tip: 'Cannot find them? They may not have a Rock record yet. Ask them to fill in a connect card first.',
          },
          {
            title: 'Give them a role',
            text: 'Choose the role they serve in most often. You can change it for a single Sunday later.',
          },
          {
            title: 'Repeat, then check the schedule',
            text: 'Open **Schedule**. Everyone you added shows as “not yet asked” until you send the first request to serve.',
            figure: {
              asset: 'rock-schedule',
              alt: 'A schedule grid in Rock. Rows are people, columns are Sundays, and each cell says accepted, declined, or not yet asked.',
              caption: 'The schedule page, four Sundays at a time.',
              marks: [
                { x: 26.9, y: 35.5, text: 'A person on your roster.' },
                { x: 40, y: 51.5, side: 'w', text: 'Their answer for that Sunday.' },
              ],
            },
          },
        ],
      },
      {
        t: 'callout',
        tone: 'tip',
        title: 'Start with this Sunday’s people',
        text: 'You do not need the whole team in at once. Add the people serving this week, and the rest as they come up.',
      },
      { t: 'h2', text: 'what right looks like' },
      {
        t: 'gallery',
        items: [
          {
            asset: 'rock-team-roster',
            alt: 'A team page with every member showing a role.',
            caption: 'Every row has a role.',
          },
          {
            asset: 'rock-schedule',
            alt: 'A schedule grid with most cells accepted.',
            caption: 'Sundays fill in as people answer.',
          },
          {
            asset: 'checkin-station',
            alt: 'A check-in station start screen listing the team on duty.',
            caption: 'On Sunday, the station knows who is on.',
          },
        ],
      },
      { t: 'h2', text: 'check your work' },
      {
        t: 'checklist',
        id: 'build-your-roster-done',
        items: [
          'Everyone serving this Sunday is on the roster.',
          'Nobody is on it twice.',
          'Every person has a role.',
          'The schedule page shows them.',
        ],
      },
      {
        t: 'links',
        title: 'Next',
        items: [
          { label: 'Your first 30 days as a captain', href: '/first-30-days-captain' },
          { label: 'Running check-in', href: '/running-check-in', note: 'For the Sunday itself' },
        ],
      },
    ],
  }),

  // ---------- A troubleshooting guide ----------
  make({
    slug: 'check-in-wont-start',
    title: 'check-in isn’t working',
    summary: 'Start from what you see on the station. Four problems cover almost every Sunday.',
    topic: 'serving teams',
    sub: 'check-in',
    kind: 'troubleshooting',
    visibility: 'leaders',
    version: 3,
    updatedAt: day(4),
    related: ['label-wont-print', 'running-check-in', 'check-in-standard'],
    keywords: ['check-in', 'checkin', 'station', 'frozen', 'not working', 'stuck', 'offline', 'kiosk', 'troubleshoot'],
    answer:
      'Start from what the station shows. A spinning screen is usually the network, “no schedule” means check-in has not been opened for this service, and a missing family is a search problem, not a station problem.',
    startsRequest: 'issue',
    sources: [
      src('Check-in station setup in Rock', 'Rock'),
      src('A walk-through with the check-in team', 'A person', 4),
      src('Past General issue requests about check-in', 'Basecamp', 4),
    ],
    history: [
      rev(1, 40, 'b3', 'published', 'Written from 2 sources and published.'),
      rev(2, 18, 'writer', 'corrected', 'The spare station is at the welcome desk, not the kids’ desk.'),
      rev(3, 4, 'b3', 'updated', 'Three requests in a month named the same network problem. Added it as the first thing to check.'),
      rev(3, 1, 'b3', 'checked', 'All 3 sources still match.'),
    ],
    blocks: [
      {
        t: 'answer',
        text: 'Start from what the station shows. Four problems cover almost every Sunday, and each has a fix you can do in under 2 minutes.',
      },
      {
        t: 'callout',
        tone: 'warning',
        title: 'Families first',
        text: 'If a station is down for more than 2 minutes, move the line to another station and fix it after. Nobody should wait on a screen.',
      },
      { t: 'h2', text: 'start from what you see' },
      {
        t: 'trouble',
        items: [
          {
            symptom: 'The screen spins and never loads',
            cause: 'The station has lost the network.',
            fix: [
              'Look at the network light on the wall point. It should be solid, not blinking.',
              'Unplug the network cable from the station, wait 10 seconds, and plug it back in.',
              'Still spinning? Move the line to the spare station.',
            ],
          },
          {
            symptom: 'It says “no schedule is active”',
            cause: 'Check-in has not been opened for this service.',
            fix: [
              'Ask your captain to open check-in for the service in Rock.',
              'Tap **Refresh** on the station.',
            ],
          },
          {
            symptom: 'A family is not found',
            cause: 'A search problem. The station is fine.',
            fix: [
              'Search by phone number instead of name.',
              'Try the other parent’s name.',
              'New family? Send them to the welcome desk for a first-time card.',
            ],
          },
          {
            symptom: 'It checks in, and no label comes out',
            cause: 'The printer, not check-in.',
            fix: ['Follow [when a label won’t print](/label-wont-print).'],
          },
        ],
      },
      {
        t: 'figure',
        asset: 'printer-back',
        alt: 'The back of a label printer. A power switch on the left, a reset button in the middle, and a network socket on the right.',
        caption: 'The back of the label printer.',
        marks: [
          { x: 26.25, y: 56.5, text: 'Power.' },
          { x: 53.1, y: 56.5, text: 'Reset. Hold for 3 seconds.' },
          { x: 83.1, y: 56.5, text: 'Network. The light should be solid.' },
        ],
      },
      { t: 'h2', text: 'which fix, when' },
      {
        t: 'compare',
        options: ['Refresh', 'Restart the station', 'Spare station'],
        rows: [
          { label: 'Takes', values: ['5 seconds', '2 minutes', '1 minute'] },
          { label: 'The line waits', values: ['No', 'Yes', 'No'] },
          { label: 'Use it when', values: ['The schedule just opened', 'The screen is frozen', 'Anything lasts over 2 minutes'] },
        ],
        pick: 2,
      },
      { t: 'h2', text: 'still stuck' },
      {
        t: 'p',
        text: 'Tell Tech after the service, not during it. A report with these three things gets fixed fastest:',
      },
      {
        t: 'ul',
        items: [
          'Which station, by the name on its label.',
          'What the screen said, word for word. A photo is best.',
          { text: 'What you already tried.', items: ['Refresh', 'Restart', 'The spare station'] },
        ],
      },
      { t: 'request', kind: 'issue', text: 'idk can turn this into a General issue request, with your photo attached.' },
      {
        t: 'faq',
        items: [
          {
            q: 'Can I restart Rock itself?',
            a: 'No, and you do not need to. Stations are separate from Rock. Restarting one never affects another.',
          },
          {
            q: 'A child was checked in twice. Is that a problem?',
            a: 'No. Rock keeps the first one. Tear up the second label.',
          },
        ],
      },
    ],
  }),

  // ---------- A policy ----------
  make({
    slug: 'using-ai-at-favor',
    title: 'using AI with Favor’s information',
    summary: 'What you may put into an AI tool, what you may not, and why.',
    topic: 'using AI',
    kind: 'policy',
    visibility: 'signed-in',
    version: 2,
    updatedAt: day(11),
    stamp: { by: 'owner', at: day(10), version: 2 },
    related: ['use-your-own-ai', 'your-privacy-in-idk', 'how-idk-works'],
    keywords: ['ai', 'policy', 'guidelines', 'chatgpt', 'claude', 'paste', 'personal information', 'allowed', 'rule'],
    answer:
      'You may use AI tools for your own drafts and for public information. Never paste personal information about people into a tool Favor has not approved. When you are not sure, ask Tech first.',
    sources: [src('Favor AI Guidelines', 'Guidelines', 10), src('Request vocabulary (CONTEXT.md)', 'Decision record', 10)],
    history: [
      rev(1, 45, 'b3', 'published', 'Written from the Favor AI Guidelines and published.'),
      rev(2, 11, 'b3', 'updated', 'The guidelines added a list of approved tools. Added the table.'),
      rev(2, 10, 'owner', 'stamped', 'Read against the Favor AI Guidelines.'),
      rev(2, 1, 'b3', 'checked', 'Both sources still match.'),
    ],
    blocks: [
      {
        t: 'answer',
        text: 'Use AI for your own drafts and for public information. **Never** paste personal information about people into a tool Favor has not approved. Not sure? Ask Tech first.',
      },
      {
        t: 'facts',
        items: [
          { label: 'Applies to', value: 'Staff and volunteers' },
          { label: 'Comes from', value: 'Favor AI Guidelines' },
          { label: 'Ask', value: 'Tech' },
        ],
      },
      { t: 'h2', text: 'the rule' },
      {
        t: 'p',
        text: 'What matters is the information, not the tool. The more a piece of information says about a real person, the fewer places it may go.[^1]',
      },
      {
        t: 'table',
        caption: 'What may go where',
        head: ['Information', 'An approved tool', 'Any other AI tool'],
        rows: [
          ['Public: service times, an event already announced', 'Yes', 'Yes'],
          ['Internal: a draft plan, a run sheet, a budget', 'Yes', 'No'],
          ['Personal: names with contact details, giving, care notes', 'Only where the tool is approved for it', 'Never'],
        ],
      },
      {
        t: 'callout',
        tone: 'important',
        title: 'A list of people is personal information',
        text: 'A spreadsheet of names and phone numbers is personal, even when every person on it serves with you.',
      },
      {
        t: 'quote',
        text: 'If you would not read it out in the foyer, do not paste it into a chat box.',
        source: 1,
      },
      { t: 'h2', text: 'words this policy uses' },
      {
        t: 'defs',
        items: [
          { term: 'Approved tool', text: 'A tool Tech has set up for Favor, under Favor’s own account. idk is one.' },
          { term: 'Personal information', text: 'Anything that says something about a person who can be identified.' },
          { term: 'Internal information', text: 'Anything Favor has not said in public.' },
        ],
      },
      { t: 'h2', text: 'questions people ask' },
      {
        t: 'faq',
        items: [
          {
            q: 'Can I use my own AI account to tidy up an email?',
            a: 'Yes, if the email holds no personal or internal information. See [use your own AI](/use-your-own-ai).',
          },
          {
            q: 'Is idk an approved tool?',
            a: 'Yes. It runs under Favor’s account, and it only ever reads what you are already allowed to read.',
          },
          {
            q: 'I already pasted something I should not have. What now?',
            a: 'Tell Tech today. Nobody is in trouble for saying so, and it is much easier to deal with early.',
          },
        ],
      },
      { t: 'h2', text: 'how this policy has changed' },
      {
        t: 'timeline',
        items: [
          { when: 'First published', title: 'The three kinds of information', text: 'Public, internal, and personal.' },
          { when: 'Latest change', title: 'Approved tools were named', text: 'The table above was added.' },
        ],
      },
      {
        t: 'links',
        items: [
          { label: 'Use your own AI', href: '/use-your-own-ai' },
          { label: 'What idk keeps about you', href: '/your-privacy-in-idk' },
        ],
      },
    ],
  }),

  // ---------- A reference ----------
  make({
    slug: 'email-merge-fields',
    title: 'merge fields for emails',
    summary: 'The fields Tech can fill in for each reader, how they are written, and what happens when one is empty.',
    topic: 'technical reference',
    kind: 'reference',
    visibility: 'staff',
    version: 3,
    updatedAt: day(8),
    related: ['weekend-email', 'email-cut-offs', 'favor-words'],
    keywords: ['merge', 'field', 'fields', 'lava', 'nickname', 'first name', 'personalise', 'personalize', 'code', 'reference'],
    answer:
      'A merge field is a slot Rock fills in for each reader, like their first name. Write it in your brief as plain words, such as “their first name”, and Tech turns it into the field.',
    sources: [src('Communication templates in Rock', 'Rock'), src('The Email request template', 'Basecamp')],
    history: [
      rev(1, 33, 'b3', 'published', 'Written from 2 sources and published.'),
      rev(2, 15, 'b3', 'updated', 'Rock renamed the campus field. Updated its row.'),
      rev(3, 8, 'writer', 'corrected', 'The fallback example was missing its quote marks.'),
      rev(3, 1, 'b3', 'checked', 'Both sources still match.'),
    ],
    blocks: [
      {
        t: 'lead',
        text: 'A merge field is a slot in an email that Rock fills in differently for each reader. You do not have to write them. This page is for when you want to know what is possible.',
      },
      {
        t: 'callout',
        tone: 'note',
        text: 'In your brief, plain words are enough: “their first name”, “their campus”. Tech turns those into fields.',
      },
      { t: 'h2', text: 'the fields' },
      {
        t: 'params',
        items: [
          { name: 'Person.NickName', type: 'text', required: true, text: 'The name they go by. Use this, not their legal first name.' },
          { name: 'Person.LastName', type: 'text', text: 'Their family name. Rarely needed in a greeting.' },
          { name: 'Person.PrimaryCampus.Name', type: 'text', text: 'The campus they attend. Empty for people with no campus set.' },
          { name: 'Group.Name', type: 'text', text: 'The team or group this email is about, when it is sent from a group.' },
          { name: 'Occurrence.Date', type: 'date', text: 'The Sunday they are scheduled for, in a serving reminder.' },
        ],
      },
      { t: 'h2', text: 'how a field is written' },
      { t: 'p', text: 'Fields sit in double curly brackets. A filter after a bar changes how the value is shown.' },
      {
        t: 'code',
        lang: 'lava',
        label: 'A greeting, with a fallback for an empty name',
        text: "Hey, {{ Person.NickName | Default:'friend' }}!",
      },
      { t: 'h3', text: 'a date in Favor’s style' },
      {
        t: 'code',
        lang: 'lava',
        label: 'Saturday, March 8',
        text: "{{ Occurrence.Date | Date:'dddd, MMMM d' }}",
      },
      { t: 'h4', text: 'when a field is empty' },
      {
        t: 'p',
        text: 'An empty field prints nothing, which can leave “Hey, !”. Every field in a greeting gets a `Default` filter.',
      },
      { t: 'h2', text: 'which emails can use which' },
      {
        t: 'table',
        caption: 'Fields by kind of email',
        head: ['Email', 'Name', 'Campus', 'Group', 'Date'],
        rows: [
          ['To a list of people', 'Yes', 'Yes', 'No', 'No'],
          ['From a team or group', 'Yes', 'Yes', 'Yes', 'No'],
          ['A serving reminder', 'Yes', 'Yes', 'Yes', 'Yes'],
        ],
      },
      { t: 'h2', text: 'words' },
      {
        t: 'defs',
        items: [
          { term: 'Merge field', text: 'A slot Rock fills in for each reader.' },
          { term: 'Filter', text: 'An instruction after a bar that changes how a value is shown.' },
          { term: 'Fallback', text: 'What prints when the field is empty.' },
        ],
      },
      {
        t: 'downloads',
        items: [{ asset: 'tpl-email-brief', name: 'Email brief', format: 'DOCX', size: 48_000, note: 'A one-page brief to fill in before you ask' }],
      },
      {
        t: 'links',
        title: 'Related',
        items: [
          { label: 'Sending a weekend email', href: '/weekend-email' },
          { label: 'Rock’s Lava documentation', href: 'https://community.rockrms.com/lava', note: 'Opens outside idk' },
        ],
      },
    ],
  }),

  // ---------- An onboarding path ----------
  make({
    slug: 'first-30-days-captain',
    title: 'your first 30 days as a captain',
    summary: 'A path through your first month, one week at a time. Tick things off as you go.',
    topic: 'serving teams',
    sub: 'captains',
    kind: 'onboarding',
    visibility: 'leaders',
    version: 1,
    updatedAt: day(16),
    related: ['captains-start-here', 'build-your-roster', 'check-in-wont-start'],
    keywords: ['captain', 'new captain', 'first month', '30 days', 'onboarding', 'start', 'welcome'],
    answer:
      'Week 1, meet your team and get into Rock. Week 2, build your roster. Week 3, run a Sunday with your coach beside you. Week 4, run one on your own.',
    sources: [src('Teams and Schedule pages in Rock', 'Rock'), src('A walk-through with two serving coaches', 'A person', 16)],
    history: [
      rev(1, 16, 'b3', 'published', 'Written from 2 sources and published.'),
      rev(1, 1, 'b3', 'checked', 'Both sources still match.'),
    ],
    blocks: [
      {
        t: 'lead',
        text: 'Welcome, captain. Nobody expects you to know it all on day one. This is the order we suggest, and your ticks are saved for you alone.',
      },
      {
        t: 'facts',
        items: [
          { label: 'For', value: 'New captains' },
          { label: 'Pace', value: 'About an hour a week' },
          { label: 'Ends with', value: 'A Sunday you run' },
        ],
      },
      { t: 'h2', text: 'the path' },
      {
        t: 'timeline',
        items: [
          { when: 'Week 1', title: 'Get in', text: 'Meet your coach, sign in to Rock, and find your team.' },
          { when: 'Week 2', title: 'Build your roster', text: 'Add your people and give each one a role.' },
          { when: 'Week 3', title: 'Run a Sunday, with help', text: 'Your coach stands beside you.' },
          { when: 'Week 4', title: 'Run a Sunday', text: 'Your coach is a message away.' },
        ],
      },
      { t: 'h2', text: 'week 1' },
      {
        t: 'checklist',
        id: 'captain-week-1',
        items: [
          'Meet your coach, in person or on a call.',
          'Sign in to Rock and open your team.',
          'Read [captains, start here](/captains-start-here).',
          'Say hello to your team in your group chat.',
        ],
      },
      { t: 'h2', text: 'week 2' },
      {
        t: 'checklist',
        id: 'captain-week-2',
        items: [
          'Follow [build your team’s roster in Rock](/build-your-roster).',
          'Send your first request to serve.',
          'Check who has answered by Thursday.',
        ],
      },
      { t: 'h2', text: 'weeks 3 and 4' },
      {
        t: 'checklist',
        id: 'captain-week-3',
        items: [
          'Arrive 45 minutes before the first service.',
          'Open check-in with your coach watching.',
          'Keep [check-in isn’t working](/check-in-wont-start) open on your phone.',
          'After the service, tell your coach one thing that went well and one that did not.',
        ],
      },
      {
        t: 'callout',
        tone: 'tip',
        title: 'You will get stuck, and that is fine',
        text: 'Ask idk first. If it does not know, it says so, and you can send the question on to B3 so the next captain finds an answer.',
      },
      { t: 'h2', text: 'at your campus' },
      {
        t: 'campus',
        standard: 'Every new captain has a coach for their first four Sundays.',
        campuses: [
          { name: 'Sample North', text: 'Coaches meet new captains at 7:30AM in the volunteer lounge.' },
          { name: 'Sample South', text: 'There are two services, so your first solo Sunday is the second service only.' },
          { name: 'Sample Online', text: 'Your “Sunday” is the stream. Your coach joins the host call with you.' },
        ],
      },
      {
        t: 'links',
        title: 'Keep going',
        items: [
          { label: 'The captain’s kit', href: '/knowledge/collections/captains-kit', note: 'Six reads, in order' },
          { label: 'Running check-in', href: '/running-check-in' },
        ],
      },
    ],
  }),

  // ---------- The component sheet ----------
  make({
    slug: 'article-components',
    title: 'what an article can be made of',
    summary: 'Every building block B3 can use in an article, shown once, with when to use it.',
    topic: 'about idk',
    sub: 'how-it-works',
    kind: 'reference',
    visibility: 'signed-in',
    version: 1,
    updatedAt: day(1),
    related: ['how-b3-keeps-knowledge', 'how-idk-works'],
    keywords: ['component', 'components', 'blocks', 'article', 'format', 'layout', 'design', 'what can an article'],
    answer:
      'An article is made of approved building blocks: headings, steps, checklists, tables, callouts, pictures with numbered marks, code, downloads, and more. B3 picks the ones the subject needs.',
    sources: [src('idk design system (DESIGN.md)', 'Decision record'), src('Article components specification', 'Decision record')],
    history: [rev(1, 1, 'b3', 'published', 'Written from 2 sources and published.')],
    blocks: [
      {
        t: 'lead',
        text: 'B3 writes every article from the same set of building blocks. This page shows each one once. It is also how the blocks are tested: if one looks wrong here, it is wrong everywhere.',
      },
      { t: 'h2', text: 'structure' },
      { t: 'h3', text: 'lead' },
      { t: 'p', text: 'The paragraph above is a lead: one opening paragraph, set larger. An article has one or none.' },
      { t: 'h3', text: 'headings' },
      { t: 'p', text: 'Three levels. A section heading opens a part of the article, and its link can be copied and shared. The two below it organize inside a section.' },
      { t: 'h4', text: 'this is the smallest heading' },
      { t: 'p', text: 'Paragraphs carry **bold**, `code`, [links to other articles](/how-idk-works), and numbered citations to the sources at the foot of the page.[^1]' },
      { t: 'h3', text: 'lists' },
      {
        t: 'ul',
        items: ['A plain list, for things in no order.', { text: 'A list item can hold one nested list.', items: ['Like this.', 'Two levels is the limit.'] }],
      },
      { t: 'ol', items: ['A numbered list, for things in order.', 'When each step needs its own explanation, use steps instead.'] },
      { t: 'h2', text: 'emphasis' },
      { t: 'h3', text: 'the short answer' },
      { t: 'answer', text: 'The answer, in two sentences, before anything else. It is the same answer idk gives in a conversation.' },
      { t: 'h3', text: 'callouts' },
      { t: 'callout', tone: 'note', text: 'A note. Something worth knowing that is not part of the main line.' },
      { t: 'callout', tone: 'tip', title: 'A tip', text: 'A faster or easier way. Safe to skip.' },
      { t: 'callout', tone: 'important', title: 'Important', text: 'Something a reader must not miss to get the job done.' },
      { t: 'callout', tone: 'warning', title: 'A warning', text: 'Something that can go wrong for a real person. Used rarely, so it is still noticed.' },
      { t: 'h3', text: 'a quote from a source' },
      { t: 'quote', text: 'The exact words of a source, when the exact words matter.', source: 1 },
      { t: 'h2', text: 'doing' },
      { t: 'h3', text: 'before you start' },
      { t: 'prereqs', items: ['What a reader needs in hand before step one.', 'Access, files, or a yes from someone.'] },
      { t: 'h3', text: 'steps' },
      {
        t: 'steps',
        items: [
          { title: 'A step has a title', text: 'And a sentence or two saying what to do.' },
          {
            title: 'A step can carry a picture',
            text: 'With numbered marks that match a list under it.',
            figure: {
              asset: 'idk-request',
              alt: 'A request in idk. A list of template fields with one still empty, and a submit button at the bottom.',
              caption: 'A picture inside a step.',
              marks: [
                { x: 56.25, y: 50.75, text: 'A field idk filled in.' },
                { x: 50, y: 89, side: 'w', text: 'The one orange button.' },
              ],
            },
            tip: 'A step can end with a tip of its own.',
          },
        ],
      },
      { t: 'h3', text: 'checklist' },
      { t: 'checklist', id: 'components-specimen', title: 'Tick these as you go', items: ['One thing to check off.', 'Then the next.'] },
      { t: 'h3', text: 'troubleshooting' },
      {
        t: 'trouble',
        items: [
          { symptom: 'What the reader sees', cause: 'What is usually behind it.', fix: ['The first thing to try.', 'The second thing to try.'] },
          { symptom: 'Another thing they might see', cause: 'A different cause.', fix: ['Its own fix.'] },
        ],
      },
      { t: 'h3', text: 'start a request' },
      { t: 'request', kind: 'issue', text: 'When reading is not enough, an article can hand over to a request. You still confirm before anything is filed.' },
      { t: 'h2', text: 'reference' },
      { t: 'h3', text: 'key facts' },
      { t: 'facts', items: [{ label: 'A label', value: 'Its value' }, { label: 'Up to', value: 'Four facts' }] },
      { t: 'h3', text: 'table' },
      { t: 'table', caption: 'A table has a caption', head: ['Thing', 'What it is'], rows: [['A row', 'With a row heading'], ['Another row', 'Scrolls sideways on a phone']] },
      { t: 'h3', text: 'comparison' },
      {
        t: 'compare',
        options: ['Option one', 'Option two'],
        rows: [
          { label: 'Takes', values: ['A minute', 'An hour'] },
          { label: 'Good for', values: ['Most days', 'Rare days'] },
        ],
        pick: 0,
      },
      { t: 'h3', text: 'definitions' },
      { t: 'defs', items: [{ term: 'A term', text: 'What it means, in one sentence.' }] },
      { t: 'h3', text: 'questions and answers' },
      { t: 'faq', items: [{ q: 'Does it open?', a: 'Yes, and it closes. The answer is in the page even when it is shut, so search finds it.' }] },
      { t: 'h3', text: 'timeline' },
      { t: 'timeline', items: [{ when: 'First', title: 'One moment', text: 'With a line about it.' }, { when: 'Then', title: 'The next' }] },
      { t: 'h3', text: 'campus guidance' },
      {
        t: 'campus',
        standard: 'The central standard always comes first.',
        campuses: [{ name: 'Sample North', text: 'What is different here.' }, { name: 'Sample South', text: 'What is different there.' }],
      },
      { t: 'h2', text: 'technical' },
      { t: 'h3', text: 'code' },
      { t: 'code', lang: 'text', label: 'Code is shown, never run', text: 'rock.example.test/page/123?PersonId={{ Person.Id }}' },
      { t: 'h3', text: 'fields' },
      { t: 'params', items: [{ name: 'Field.Name', type: 'text', required: true, text: 'What it holds, and when it is empty.' }] },
      { t: 'h2', text: 'pictures and files' },
      { t: 'h3', text: 'a picture with marks' },
      {
        t: 'figure',
        asset: 'basecamp-todo',
        alt: 'A to-do in Basecamp. A title, the person it is assigned to, and a comment thread under it.',
        caption: 'Every picture has a description for people who cannot see it.',
        marks: [
          { x: 71, y: 22, text: 'The to-do is the request.' },
          { x: 75, y: 78, text: 'Comments are where the back-and-forth happens.' },
        ],
      },
      { t: 'h3', text: 'gallery' },
      {
        t: 'gallery',
        items: [
          { asset: 'checkin-station', alt: 'A check-in station start screen.', caption: 'One.' },
          { asset: 'rock-schedule', alt: 'A schedule grid.', caption: 'Two.' },
          { asset: 'email-test-send', alt: 'A test email on a phone.', caption: 'Three.' },
        ],
      },
      { t: 'h3', text: 'downloads' },
      { t: 'downloads', items: [{ asset: 'tpl-run-sheet', name: 'Sunday run sheet', format: 'PDF', size: 120_000, note: 'A template you can print' }] },
      { t: 'h3', text: 'links' },
      { t: 'links', items: [{ label: 'How B3 keeps the knowledge base', href: '/how-b3-keeps-knowledge' }] },
    ],
  }),

  // ---------- How B3 works, said to readers ----------
  make({
    slug: 'how-b3-keeps-knowledge',
    title: 'how B3 keeps the knowledge base',
    summary: 'B3 writes, checks, publishes, and corrects articles on its own. Here is what that means for what you read.',
    topic: 'about idk',
    sub: 'how-it-works',
    kind: 'guide',
    visibility: 'signed-in',
    version: 2,
    updatedAt: day(5),
    related: ['how-idk-works', 'article-components', 'your-privacy-in-idk'],
    keywords: ['b3', 'bananabot', 'who writes', 'checked', 'stamp', 'publish', 'trust', 'verified', 'correct', 'wrong'],
    answer:
      'B3 writes articles from Favor’s own sources, checks them against those sources, and publishes them without waiting for a person. Every article shows who wrote it, when it was last checked, and whether a person has stamped it.',
    sources: [src('Founder decision on B3’s stewardship', 'Decision record', 5), src('idk design system (DESIGN.md)', 'Decision record', 5)],
    history: [
      rev(1, 25, 'b3', 'published', 'Written from 2 sources and published.'),
      rev(2, 5, 'b3', 'updated', 'The founder decided B3 publishes without routine approval. Rewrote “who decides”.'),
      rev(2, 1, 'b3', 'checked', 'Both sources still match.'),
    ],
    blocks: [
      {
        t: 'answer',
        text: 'B3 writes articles from Favor’s own sources, checks them against those sources, and publishes them without waiting for a person. Every article says who wrote it, when it was last checked, and whether a person has stamped it.',
      },
      { t: 'h2', text: 'what B3 does' },
      {
        t: 'timeline',
        items: [
          { when: 'Finds', title: 'A gap', text: 'A question nobody could answer, a source that changed, or a request that keeps coming back.' },
          { when: 'Reads', title: 'The sources', text: 'Only ones it has been given. It names every one at the foot of the article.' },
          { when: 'Writes', title: 'The article', text: 'From approved building blocks, never free-form code.' },
          { when: 'Checks', title: 'Every claim', text: 'Against the sources, before and after publishing.' },
          { when: 'Publishes', title: 'On its own', text: 'No queue, and no person has to approve it.' },
          { when: 'Keeps', title: 'It true', text: 'When a source changes, B3 updates the article, or rolls it back.' },
        ],
      },
      { t: 'h2', text: 'three things an article tells you' },
      {
        t: 'defs',
        items: [
          { term: 'Written', text: 'Who wrote this version: B3, or a person.' },
          { term: 'Checked', text: 'When B3 last compared it with its sources, and what it found. This is a machine’s check.' },
          { term: 'Stamped', text: 'Whether a person read this version and put their name on it. Optional, and never a condition of publishing.' },
        ],
      },
      {
        t: 'callout',
        tone: 'important',
        title: 'A check is not a stamp',
        text: 'Most articles are checked and not stamped. That is normal. The page never says a person reviewed something they did not.',
      },
      { t: 'h2', text: 'what B3 will not do' },
      {
        t: 'ul',
        items: [
          'Show you an article, or a fact from one, that you are not allowed to read.',
          'Write as a person, or file a request in your name.',
          'Read your conversations. It sees one only when you choose to send it.',
          'Hide a mistake. Corrections and roll-backs stay in the article’s history.',
        ],
      },
      { t: 'h2', text: 'when something is wrong' },
      {
        t: 'p',
        text: 'Use **something wrong?** at the foot of any article. B3 reads it, checks the sources, and fixes the article or says why it stands. Rarely, B3 meets something it should not settle alone, and asks the owner of that section.',
      },
      {
        t: 'faq',
        items: [
          {
            q: 'Who is responsible for what B3 publishes?',
            a: 'B3 keeps the knowledge base, under the authority Favor’s founder gave it. Its account is bananabot@favor.church, and everything it does is recorded under that name.',
          },
          {
            q: 'Can I write an article?',
            a: 'If Rock Security has made you a writer, yes. B3 checks what you send against its sources and publishes it under your name.',
          },
        ],
      },
    ],
  }),

  // ---------- What idk keeps ----------
  make({
    slug: 'your-privacy-in-idk',
    title: 'what idk keeps about you',
    summary: 'Your conversations, your reading history, and your files: how long each is kept, and how to delete it.',
    topic: 'about idk',
    sub: 'your-privacy',
    kind: 'policy',
    visibility: 'signed-in',
    version: 2,
    updatedAt: day(3),
    related: ['how-idk-works', 'using-ai-at-favor', 'how-b3-keeps-knowledge'],
    keywords: ['privacy', 'keep', 'kept', 'delete', 'history', 'retention', 'files', 'attachments', '30 days', 'how long', 'who can see'],
    answer:
      'Your conversations and your reading history are kept until you delete them. Files you attach are kept for 30 days, then deleted for good. Nobody else can open any of it.',
    sources: [src('Founder decision on retention', 'Decision record', 3), src('idk privacy design', 'Decision record', 3)],
    history: [
      rev(1, 20, 'b3', 'published', 'Written from 1 source and published.'),
      rev(2, 3, 'b3', 'updated', 'Retention was decided: conversations and reading history until deleted, files for 30 days.'),
      rev(2, 1, 'b3', 'checked', 'Both sources still match.'),
    ],
    blocks: [
      {
        t: 'answer',
        text: 'Your conversations and your reading history are kept until you delete them. Files you attach are kept for **30 days**, then deleted for good. Nobody else can open any of it.',
      },
      {
        t: 'table',
        caption: 'What is kept, and for how long',
        head: ['What', 'Kept', 'You can'],
        rows: [
          ['Your conversations', 'Until you delete them', 'Delete one, or all'],
          ['Your reading history', 'Until you clear it', 'Clear it, or switch it off'],
          ['Files you attach', '30 days', 'Remove one sooner'],
          ['Stars', 'Until you remove them', 'Remove any'],
          ['A request you filed', 'In Basecamp, not here', 'Manage it in Basecamp'],
        ],
      },
      { t: 'h2', text: 'when a file expires' },
      {
        t: 'p',
        text: 'After 30 days a file is really gone. The conversation stays, and it still shows the file’s name, so the conversation makes sense. idk does not keep a hidden copy and cannot bring the file back.',
      },
      {
        t: 'callout',
        tone: 'note',
        text: 'A file that went to Basecamp with a request is in Basecamp. Its expiry here changes nothing there.',
      },
      { t: 'h2', text: 'who can see what' },
      {
        t: 'ul',
        items: [
          'Only you can open your conversations, files, history, and stars.',
          'B3 sees a conversation only if you send it, and you see exactly what goes first.',
          'idk does not use what you do in Rock to suggest things, unless you switch that on.',
        ],
      },
      {
        t: 'links',
        items: [{ label: 'See and manage what idk knows about you', href: '/you' }],
      },
    ],
  }),

  // ---------- A glossary ----------
  make({
    slug: 'favor-words',
    title: 'Favor’s words',
    summary: 'What we mean by request, triage, captain, stamp, and the rest.',
    topic: 'glossary',
    kind: 'reference',
    visibility: 'signed-in',
    version: 3,
    updatedAt: day(7),
    related: ['basecamp-101', 'how-idk-works'],
    keywords: ['glossary', 'words', 'mean', 'meaning', 'definition', 'triage', 'captain', 'qa', 'term'],
    answer: 'A glossary of the words Favor uses for requests, serving teams, and idk itself.',
    sources: [src('Request vocabulary (CONTEXT.md)', 'Decision record'), src('The GUIDE list in Basecamp', 'Basecamp')],
    history: [
      rev(1, 28, 'b3', 'published', 'Written from 2 sources and published.'),
      rev(2, 14, 'b3', 'updated', 'Added “Awaiting Reply”.'),
      rev(3, 7, 'b3', 'updated', 'Added “stamp” and “checked”.'),
      rev(3, 1, 'b3', 'checked', 'Both sources still match.'),
    ],
    blocks: [
      { t: 'lead', text: 'Favor uses a few words in a particular way. Here is what each one means.' },
      { t: 'h2', text: 'requests' },
      {
        t: 'defs',
        items: [
          { term: 'Request', text: 'A piece of work you ask Tech for. It is a to-do in Basecamp. See [Basecamp 101](/basecamp-101).' },
          { term: 'Triage', text: 'Tech’s daily look at new requests, to decide who does what and when.' },
          { term: 'Awaiting Reply', text: 'Tech asked you something. The next move is yours.' },
          { term: 'QA', text: 'A quality check by the person responsible for the content, usually a department head.' },
        ],
      },
      { t: 'h2', text: 'serving' },
      {
        t: 'defs',
        items: [
          { term: 'Captain', text: 'The person who leads a serving team on a Sunday.' },
          { term: 'Roster', text: 'The list of people on a team, and what each one does.' },
          { term: 'Station', text: 'A check-in screen and its label printer.' },
        ],
      },
      { t: 'h2', text: 'idk' },
      {
        t: 'defs',
        items: [
          { term: 'B3', text: 'Bananabot, who writes and keeps the knowledge base.' },
          { term: 'Checked', text: 'B3 compared an article with its sources.' },
          { term: 'Stamp', text: 'A person read one version of an article and put their name on it.' },
        ],
      },
    ],
  }),
];
