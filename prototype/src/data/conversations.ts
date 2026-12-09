import { day } from './articles';
import type { Conversation, Personal } from './types';

// Synthetic history, so a personal sidebar and a personal library can be judged with something
// in them. All of it belongs to one sample person. Nobody else's account has any.

const at = (ago: number, time = '09:12:00') => `${day(ago)}T${time}.000Z`;

export const SEED_CONVERSATIONS: Conversation[] = [
  {
    id: 'c-form',
    owner: 'staff',
    startedAt: at(1, '14:02:00'),
    updatedAt: at(1, '14:04:00'),
    title: 'Sign-up form for volunteer orientation night',
    busy: false,
    messages: [
      { id: 'm-f1', from: 'you', text: 'I need a sign-up form for our volunteer orientation night.' },
      {
        id: 'm-f2',
        from: 'idk',
        text: "Got it. That's a **Form request**.\n\nTwo things I still need:\n\n1. Who fills it in: staff, volunteers, or the public?\n2. When does it have to be live?",
        steps: [
          { id: 's-f1', label: 'Checking this is something Tech handles', status: 'done' },
          { id: 's-f2', label: 'Reading the Form request template', status: 'done' },
          { id: 's-f3', label: 'Filling in what you told me', status: 'done' },
        ],
        card: true,
        suggestedReply: 'Volunteers, and it needs to be live by Friday, Dec 18.',
      },
    ],
    artifact: {
      draftId: 'draft-seed-form',
      revision: 1,
      state: 'needs_information',
      template: { id: 'form', label: 'Form request' },
      title: 'Sign-up form for volunteer orientation night',
      destination: { provider: 'basecamp', project: 'SYNTHETIC REQUEST PIPELINE', list: '[FOR TRIAGE]', verified: true },
      actingAs: { displayName: 'Sam Sample' },
      attachments: [],
      problem: null,
      receipt: null,
      fields: [
        {
          key: 'title',
          label: 'Request title',
          kind: 'text',
          value: 'Sign-up form for volunteer orientation night',
          required: true,
          editable: true,
          provenance: 'model-suggested',
        },
        {
          key: 'requester_team',
          label: 'Requester and team',
          kind: 'text',
          value: 'Sam Sample, Synthetic Volunteer Care Team',
          required: true,
          editable: true,
          provenance: 'derived-by-rule',
        },
        {
          key: 'purpose',
          label: 'What the form is for',
          kind: 'longtext',
          value: 'I need a sign-up form for our volunteer orientation night.',
          required: true,
          editable: true,
          provenance: 'requester-stated',
        },
        {
          key: 'audience',
          label: 'Who fills it in',
          kind: 'text',
          value: '',
          required: true,
          editable: true,
          provenance: null,
          hint: 'Staff, volunteers, or the public?',
        },
        {
          key: 'needed_by',
          label: 'Needed by',
          kind: 'text',
          value: '',
          required: true,
          editable: true,
          provenance: null,
          hint: 'The date it has to be live',
        },
        {
          key: 'qa',
          label: "Has your department head QA'd the content?",
          kind: 'choice',
          value: '',
          required: true,
          editable: true,
          provenance: null,
          hint: 'Only you can answer this one.',
          choices: ['Yes, they have', 'Not yet'],
          help: 'which-request-template',
        },
      ],
    },
  },
  {
    id: 'c-issue',
    owner: 'staff',
    startedAt: at(3, '10:30:00'),
    updatedAt: at(3, '10:41:00'),
    title: "Team schedule page shows last week's services",
    busy: false,
    messages: [
      {
        id: 'm-i1',
        from: 'you',
        text: "The team schedule page still shows last week's services for our volunteers. It should show this Sunday.",
        attachments: [
          { id: 'a-i1', name: 'schedule-page.png', size: 482_000, kind: 'image', type: 'image/png', status: 'ready', progress: 1 },
        ],
      },
      {
        id: 'm-i2',
        from: 'idk',
        text: "That sounds like something live that isn't working right, so I set this up as a **General issue request** and added **schedule-page.png** to it.\n\nYou gave me the rest in our last messages, so it is ready. Have a look, and submit it when it reads right.",
        steps: [
          { id: 's-i1', label: 'Checking this is something Tech handles', status: 'done' },
          { id: 's-i2', label: 'Reading the General issue request template', status: 'done' },
          { id: 's-i3', label: 'Checking the draft against the template', status: 'done' },
        ],
        card: true,
      },
    ],
    artifact: {
      draftId: 'draft-seed-issue',
      revision: 3,
      state: 'submitted',
      template: { id: 'general-issue', label: 'General issue request' },
      title: "Team schedule page shows last week's services",
      destination: { provider: 'basecamp', project: 'SYNTHETIC REQUEST PIPELINE', list: '[FOR TRIAGE]', verified: true },
      actingAs: { displayName: 'Sam Sample' },
      attachments: [{ id: 'a-i1', name: 'schedule-page.png', size: 482_000, kind: 'image' }],
      problem: null,
      receipt: { reference: 'SYNTHETIC-0041', filedAt: at(3, '10:41:00') },
      fields: [
        {
          key: 'title',
          label: 'Request title',
          kind: 'text',
          value: "Team schedule page shows last week's services",
          required: true,
          editable: true,
          provenance: 'model-suggested',
        },
        {
          key: 'requester_team',
          label: 'Requester and team',
          kind: 'text',
          value: 'Sam Sample, Synthetic Volunteer Care Team',
          required: true,
          editable: true,
          provenance: 'derived-by-rule',
        },
        {
          key: 'first_reported',
          label: 'First reported by, and when',
          kind: 'text',
          value: 'A team leader, Nov 29',
          required: true,
          editable: true,
          provenance: 'requester-stated',
        },
        {
          key: 'site_url',
          label: 'Site URL',
          kind: 'link',
          value: 'rock.example.test/team-schedule/42',
          required: true,
          editable: true,
          provenance: 'requester-stated',
        },
        {
          key: 'description',
          label: 'What happens, and what you expected',
          kind: 'longtext',
          value: "The team schedule page still shows last week's services for our volunteers. It should show this Sunday.",
          required: true,
          editable: true,
          provenance: 'requester-stated',
        },
        {
          key: 'severity',
          label: 'Severity',
          kind: 'choice',
          value: 'S2: a workaround is available',
          required: true,
          editable: true,
          provenance: 'model-suggested',
          choices: ['S1: weekly operations affected', 'S2: a workaround is available'],
        },
      ],
    },
  },
  {
    id: 'c-question',
    owner: 'staff',
    startedAt: at(8, '16:20:00'),
    updatedAt: at(8, '16:21:00'),
    title: 'What does Awaiting Reply mean?',
    busy: false,
    artifact: null,
    messages: [
      { id: 'm-q1', from: 'you', text: 'What does Awaiting Reply mean?' },
      {
        id: 'm-q2',
        from: 'idk',
        text: 'Awaiting Reply means Tech asked you for something and the next move is yours. The request waits until you answer in Basecamp.',
        steps: [
          { id: 's-q1', label: 'Looking through the articles you can read', status: 'done' },
          { id: 's-q2', label: 'Reading the article', status: 'done' },
        ],
        sources: ['awaiting-reply'],
      },
    ],
  },
];

export function emptyPersonal(): Personal {
  return {
    stars: [],
    bookmarks: [],
    reading: {},
    historyPaused: false,
    dismissed: [],
    signalsOff: [],
    suggestions: true,
    quickLinks: null,
  };
}

/** A lived-in corner for two sample people. Everyone else starts empty. */
export function seedPersonal(): Record<string, Personal> {
  return {
    staff: {
      ...emptyPersonal(),
      stars: ['which-request-template', 'awaiting-reply'],
      bookmarks: [
        { slug: 'basecamp-101', section: 'the kinds of request', at: day(3) },
        { slug: 'which-request-template', section: 'pick by what you need', at: day(5) },
        { slug: 'connect-basecamp', section: 'taking it back', at: day(8) },
      ],
      reading: {
        // Read at version 3. The article is at version 4 now, so it says "updated since you read it".
        'basecamp-101': { at: day(4), progress: 0.58, section: 'how a request moves', version: 3 },
        'which-request-template': { at: day(5), progress: 1, section: null, version: 2 },
        'awaiting-reply': { at: day(8), progress: 1, section: null, version: 1 },
        'connect-basecamp': { at: day(8), progress: 1, section: null, version: 1 },
      },
    },
    captain: {
      ...emptyPersonal(),
      stars: ['captains-start-here'],
      bookmarks: [{ slug: 'running-check-in', section: 'open the station', at: day(6) }],
      reading: {
        'running-check-in': { at: day(3), progress: 0.45, section: 'during the service', version: 1 },
        'captains-start-here': { at: day(6), progress: 1, section: null, version: 2 },
      },
    },
  };
}
