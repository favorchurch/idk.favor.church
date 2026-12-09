import type { Person } from './types';

// Synthetic people. No name here belongs to anyone at Favor.
export const B3: Person = {
  id: 'b3',
  name: 'B3',
  role: 'Knowledge worker',
  tier: 'staff',
  idkRock: false,
  canEdit: true,
  canPublish: false,
  isBot: true,
  account: 'bananabot@favor.church',
};

export const VISITOR: Person = {
  id: 'visitor',
  name: 'Not signed in',
  role: 'Visitor',
  tier: 'anonymous',
  idkRock: false,
  canEdit: false,
  canPublish: false,
};

export const PEOPLE: Person[] = [
  VISITOR,
  {
    id: 'member',
    name: 'Sample Member',
    role: 'Signed-in Rock user',
    tier: 'member',
    idkRock: false,
    canEdit: false,
    canPublish: false,
  },
  {
    id: 'captain',
    name: 'Sample Captain',
    role: 'Team captain',
    tier: 'leader',
    idkRock: false,
    canEdit: false,
    canPublish: false,
  },
  {
    id: 'staff',
    name: 'Sample Staff',
    role: 'Staff',
    tier: 'staff',
    idkRock: true,
    canEdit: false,
    canPublish: false,
  },
  {
    id: 'editor',
    name: 'Sample Editor',
    role: 'Staff, editor',
    tier: 'staff',
    idkRock: true,
    canEdit: true,
    canPublish: false,
  },
  {
    id: 'reviewer',
    name: 'Sample Reviewer',
    role: 'Staff, reviewer',
    tier: 'staff',
    idkRock: true,
    canEdit: true,
    canPublish: true,
  },
  B3,
];

export function person(id: string): Person {
  return PEOPLE.find((p) => p.id === id) ?? VISITOR;
}

/** Personas the prototype controls can switch between. B3 is not one of them. */
export const PERSONAS = PEOPLE.filter((p) => !p.isBot);
