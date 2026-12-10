import type { Person, QuickLink, Signal } from '../../data/types';

// Synthetic people. Every surname is "Sample" so nobody mistakes one for a real person at Favor.
export const B3: Person = {
  id: 'b3',
  name: 'B3',
  first: 'B3',
  role: 'Knowledge steward',
  tier: 'staff',
  idkRock: false,
  canWrite: true,
  owns: [],
  isBot: true,
  account: 'bananabot@favor.church',
};

export const VISITOR: Person = {
  id: 'visitor',
  name: 'Not signed in',
  first: '',
  role: 'Visitor',
  tier: 'anonymous',
  idkRock: false,
  canWrite: false,
  owns: [],
};

export const PEOPLE: Person[] = [
  VISITOR,
  {
    id: 'member',
    name: 'Mel Sample',
    first: 'Mel',
    role: 'Signed-in Rock user',
    tier: 'member',
    idkRock: false,
    canWrite: false,
    owns: [],
  },
  {
    id: 'captain',
    name: 'Kai Sample',
    first: 'Kai',
    role: 'Check-in team captain',
    tier: 'leader',
    idkRock: false,
    canWrite: false,
    owns: [],
  },
  {
    id: 'staff',
    name: 'Sam Sample',
    first: 'Sam',
    role: 'Staff, three weeks in',
    tier: 'staff',
    idkRock: true,
    canWrite: false,
    owns: [],
  },
  {
    id: 'writer',
    name: 'Wren Sample',
    first: 'Wren',
    role: 'Staff, writer',
    tier: 'staff',
    idkRock: true,
    canWrite: true,
    owns: [],
  },
  {
    id: 'owner',
    name: 'Ona Sample',
    first: 'Ona',
    role: 'Staff, owns the requests section',
    tier: 'staff',
    idkRock: true,
    canWrite: true,
    owns: ['requests', 'tools and accounts'],
  },
  B3,
];

export function person(id: string): Person {
  return PEOPLE.find((p) => p.id === id) ?? VISITOR;
}

/** Personas the prototype controls can switch between. B3 is not one of them. */
export const PERSONAS = PEOPLE.filter((p) => !p.isBot);

// SYNTHETIC SIGNALS. Nothing here was read from Rock, and no such signal is known to exist.
// They show the experience and the contract in docs/design/personalization.md. Each one is
// about the signed-in person only, and is phrased the way idk would say it back to them.
export const SIGNALS: Record<string, Signal[]> = {
  captain: [
    {
      id: 'role-captain',
      kind: 'role',
      label: 'You captain a check-in team',
      source: 'Your group roles in Rock',
      suggests: ['captains-start-here', 'running-check-in'],
    },
    {
      id: 'feature-checkin',
      kind: 'feature',
      label: 'You ran check-in on 4 of the last 5 Sundays',
      source: 'Your own check-in activity in Rock, last 30 days',
      suggests: ['label-wont-print', 'running-check-in'],
    },
  ],
  staff: [
    {
      id: 'tenure-new',
      kind: 'tenure',
      label: 'You joined staff three weeks ago',
      source: 'Your staff start date in Rock',
      suggests: ['first-week', 'which-request-template'],
    },
    {
      id: 'requests-email',
      kind: 'requests',
      label: 'You started two email requests this month',
      source: 'Your own requests in idk',
      suggests: ['email-cut-offs'],
    },
    {
      id: 'feature-checkin',
      kind: 'feature',
      label: 'You reprinted a check-in label three times last Sunday',
      source: 'Your own check-in activity in Rock, last 30 days',
      suggests: ['label-wont-print'],
    },
  ],
  writer: [
    {
      id: 'role-writer',
      kind: 'role',
      label: 'You write for the knowledge base',
      source: 'Your contribution permission in Rock Security',
      suggests: ['how-idk-works'],
    },
  ],
  owner: [
    {
      id: 'role-owner',
      kind: 'role',
      label: 'You own the requests section',
      source: 'Your section ownership in Rock Security',
      suggests: ['how-idk-works', 'email-cut-offs'],
    },
  ],
};

export const SIGNAL_KIND: Record<Signal['kind'], { name: string; about: string }> = {
  role: { name: 'My roles and teams', about: 'The groups you lead or serve in, and what you may do here.' },
  tenure: { name: 'How long I have been here', about: 'Your start date, to suggest onboarding guides.' },
  feature: { name: 'What I use in Rock', about: 'Which Rock features you use, and where you get stuck.' },
  requests: { name: 'My requests in idk', about: 'The kinds of request you start here.' },
};

export const QUICK_LINKS: QuickLink[] = [
  { id: 'basecamp', label: 'Basecamp', href: 'https://launchpad.37signals.com', external: true, note: 'where requests live' },
  { id: 'rock', label: 'Rock', href: 'https://rock.favor.church', external: true, note: 'people, teams, and forms' },
  { id: 'account', label: 'My Account in Rock', href: 'https://rock.favor.church/myaccount', external: true, note: 'your teams and schedule' },
  { id: 'ai', label: 'Favor AI Guidelines', href: 'https://ai-usage.favor.church', external: true, note: 'what AI is okay for' },
  { id: 'template', label: 'Which template do I use', href: '/which-request-template' },
  { id: 'connect', label: 'Connecting your Basecamp', href: '/connect-basecamp' },
  { id: 'captains', label: 'Captains, start here', href: '/captains-start-here' },
];

/** The quick links a person starts with. They can change the set. */
export function defaultQuickLinks(p: Person): string[] {
  if (p.idkRock) return ['basecamp', 'rock', 'template', 'ai'];
  if (p.tier === 'leader') return ['account', 'rock', 'captains'];
  return ['rock', 'ai'];
}
