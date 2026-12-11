// How the knowledge base is organized: categories, the sections inside them, and the subtopics
// inside a section. SYNTHETIC and PROPOSED. The real tree is B3's to grow, and the campus names
// here are placeholders, not Favor's campuses.
//
// Three levels, and no more: category > section > subtopic. An article sits in exactly one
// section, and may name one subtopic there. Sections are the unit of ownership: a section owner
// may stamp in it, and gets the rare decision B3 will not make alone.
import type { Article, ArticleKind } from '../../data/types';

export interface Sub {
  id: string;
  name: string;
}

export interface Section {
  /** The section's name. It is also its key: `Article.topic` holds exactly this. */
  name: string;
  slug: string;
  blurb: string;
  subs: Sub[];
}

export interface Category {
  id: string;
  name: string;
  blurb: string;
  sections: Section[];
}

const section = (name: string, blurb: string, subs: [string, string][] = []): Section => ({
  name,
  slug: name.replace(/[^a-z0-9]+/gi, '-').toLowerCase(),
  blurb,
  subs: subs.map(([id, n]) => ({ id, name: n })),
});

export const CATEGORIES: Category[] = [
  {
    id: 'start-here',
    name: 'start here',
    blurb: 'New to Favor’s tools, or new to idk.',
    sections: [
      section('new here', 'Your first days, and where things live.', [
        ['first-days', 'your first days'],
        ['getting-around', 'getting around'],
      ]),
      section('about idk', 'How idk works, what B3 does, and what is yours.', [
        ['how-it-works', 'how it works'],
        ['your-privacy', 'your privacy'],
      ]),
    ],
  },
  {
    id: 'work-with-tech',
    name: 'work with Tech',
    blurb: 'Requests, Basecamp, and the tools Tech looks after.',
    sections: [
      section('requests', 'What a request is, how to file one, and what happens next.', [
        ['filing', 'filing a request'],
        ['after', 'after you file'],
        ['templates', 'the templates'],
      ]),
      section('tools and accounts', 'Basecamp, AI tools, and signing in.', [
        ['basecamp', 'Basecamp'],
        ['ai-tools', 'AI tools'],
        ['signing-in', 'signing in'],
      ]),
    ],
  },
  {
    id: 'rock',
    name: 'Rock',
    blurb: 'People, groups, forms, and reports in Rock.',
    sections: [
      section('people and groups', 'Finding people, and keeping groups tidy.', [
        ['people', 'people'],
        ['groups', 'groups'],
      ]),
      section('forms and workflows', 'What a form can do, and what happens after someone submits one.'),
      section('reports', 'Numbers you can check yourself.'),
    ],
  },
  {
    id: 'teams-and-sundays',
    name: 'teams and Sundays',
    blurb: 'For captains and the teams who serve on a Sunday.',
    sections: [
      section('serving teams', 'Rosters, schedules, and check-in.', [
        ['captains', 'captains'],
        ['check-in', 'check-in'],
        ['scheduling', 'scheduling'],
      ]),
      section('sundays', 'Before, during, and after a service.', [
        ['before', 'before service'],
        ['during', 'during service'],
        ['after-service', 'after service'],
      ]),
    ],
  },
  {
    id: 'communications',
    name: 'communications',
    blurb: 'Emails, text messages, and the web.',
    sections: [
      section('email', 'Asking for an email, and what makes one go out on time.'),
      section('text messages', 'When a text is the right tool, and when it is not.'),
      section('web and social', 'Pages, links, and what goes where.'),
    ],
  },
  {
    id: 'campuses',
    name: 'campuses',
    blurb: 'Favor’s central standards, and what differs where you are.',
    sections: [
      section('central standards', 'The way Favor does it everywhere, unless a campus guide says otherwise.'),
      section('campus guides', 'What is different at one campus. Each guide says which standard it adjusts.'),
    ],
  },
  {
    id: 'policies',
    name: 'policies',
    blurb: 'The rules, said plainly, with where they come from.',
    sections: [
      section('data and privacy', 'What we keep about people, and who may see it.'),
      section('using AI', 'Favor’s AI guidelines, and what they mean day to day.'),
    ],
  },
  {
    id: 'reference',
    name: 'reference',
    blurb: 'Look-up material: words, fields, and codes.',
    sections: [
      section('glossary', 'What Favor’s words mean.'),
      section('technical reference', 'Fields, merge codes, and addresses, for people who build things.'),
    ],
  },
];

/** PLACEHOLDER campuses. Central is not a campus: it is the standard every campus starts from. */
export const CAMPUSES = ['Sample North', 'Sample South', 'Sample Online'] as const;

export const KIND: Record<ArticleKind, { name: string; plural: string; about: string }> = {
  guide: { name: 'Guide', plural: 'Guides', about: 'Explains how something works.' },
  sop: { name: 'Procedure', plural: 'Procedures', about: 'The agreed way to do a job, step by step.' },
  tutorial: { name: 'Tutorial', plural: 'Tutorials', about: 'Learn by doing it once, with pictures.' },
  troubleshooting: { name: 'Troubleshooting', plural: 'Troubleshooting', about: 'Something is wrong. Start from what you see.' },
  policy: { name: 'Policy', plural: 'Policies', about: 'A rule, and where it comes from.' },
  reference: { name: 'Reference', plural: 'Reference', about: 'Look-up material.' },
  onboarding: { name: 'Onboarding', plural: 'Onboarding', about: 'A path through your first weeks.' },
};

export const SECTIONS: Section[] = CATEGORIES.flatMap((c) => c.sections);
/** Section names, for the writer's "Section" field. */
export const SECTION_NAMES: string[] = SECTIONS.map((s) => s.name);

export const categoryOf = (topic: string): Category | undefined => CATEGORIES.find((c) => c.sections.some((s) => s.name === topic));
export const sectionOf = (topic: string): Section | undefined => SECTIONS.find((s) => s.name === topic);
export const category = (id: string): Category | undefined => CATEGORIES.find((c) => c.id === id);
export const sectionIn = (c: Category, slug: string): Section | undefined => c.sections.find((s) => s.slug === slug);
export const subName = (a: Pick<Article, 'topic' | 'sub'>): string | undefined =>
  sectionOf(a.topic)?.subs.find((s) => s.id === a.sub)?.name;

/** Where an article lives, as addresses. Used for breadcrumbs. */
export function placeOf(a: Pick<Article, 'topic' | 'sub'>): { label: string; to: string }[] {
  const c = categoryOf(a.topic);
  const s = sectionOf(a.topic);
  if (!c || !s) return [];
  const trail = [{ label: c.name, to: `/knowledge/explore/${c.id}` }];
  // A category with one section of the same name is one place, not two.
  if (s.name !== c.name) trail.push({ label: s.name, to: `/knowledge/explore/${c.id}/${s.slug}` });
  return trail;
}

/**
 * A collection: a short, ordered path through articles from anywhere in the tree. B3 keeps them.
 * A reader only ever sees the articles in it that they may open.
 */
export interface Collection {
  id: string;
  name: string;
  blurb: string;
  /** Read in this order. */
  slugs: string[];
}

export const COLLECTIONS: Collection[] = [
  {
    id: 'first-week',
    name: 'your first week',
    blurb: 'Five short reads, in order, for anyone new.',
    slugs: ['first-week', 'how-idk-works', 'basecamp-101', 'favor-words', 'using-ai-at-favor'],
  },
  {
    id: 'before-you-file',
    name: 'before you file a request',
    blurb: 'What Tech needs from you, so nobody has to chase you later.',
    slugs: ['basecamp-101', 'which-request-template', 'email-cut-offs', 'weekend-email', 'awaiting-reply'],
  },
  {
    id: 'captains-kit',
    name: 'the captain’s kit',
    blurb: 'Everything a new captain needs before their first Sunday.',
    slugs: ['captains-start-here', 'build-your-roster', 'running-check-in', 'check-in-wont-start', 'label-wont-print', 'sunday-run-sheet'],
  },
  {
    id: 'built-by-b3',
    name: 'how this knowledge base is made',
    blurb: 'Who writes it, how it is checked, and what an article can be made of.',
    slugs: ['how-idk-works', 'how-b3-keeps-knowledge', 'article-components', 'your-privacy-in-idk'],
  },
];
