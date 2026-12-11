// Who is who, as far as this page knows. In the prototype this was a list of synthetic people. Here
// it is a directory the service fills: the signed-in person from /v1/me, and the names that come
// with an article, a history line or a stamp. Nobody is looked up who was not named to this viewer.
import type { Person, QuickLink, Signal } from './types';
import type { PersonRef } from '../api/types';

/** B3 is a fixed participant: the steward, under its own account. Its id is the contract's "b3". */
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

const directory = new Map<string, Person>([[B3.id, B3]]);
let viewer: Person = VISITOR;

/** The service named these people to this viewer. */
export function remember(refs: PersonRef[] | undefined) {
  for (const r of refs ?? []) {
    if (r.id === B3.id) continue;
    directory.set(r.id, {
      id: r.id,
      name: r.name,
      first: r.name.split(' ')[0] ?? r.name,
      role: r.role ?? '',
      tier: 'member',
      idkRock: false,
      canWrite: false,
      owns: [],
      ...(r.isBot ? { isBot: true } : {}),
      ...(r.account ? { account: r.account } : {}),
    });
  }
}

export function setViewer(p: Person) {
  viewer = p;
  if (p.id !== VISITOR.id) directory.set(p.id, p);
}

/** Forgets everyone but B3. On sign-out. */
export function forgetPeople() {
  directory.clear();
  directory.set(B3.id, B3);
  viewer = VISITOR;
}

const SOMEONE: Person = { ...VISITOR, id: 'someone', name: 'Someone', first: 'Someone', role: '' };

/** A person by id. Someone the service did not name to this viewer is "Someone", never a guess. */
export function person(id: string): Person {
  if (id === viewer.id) return viewer;
  return directory.get(id) ?? (id === VISITOR.id ? VISITOR : SOMEONE);
}

/** True for B3, whose work carries the AI line. */
export const isB3 = (id: string) => person(id).isBot === true || id === B3.id;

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
