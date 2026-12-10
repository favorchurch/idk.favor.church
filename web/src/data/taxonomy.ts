// How the knowledge base is organized: categories, the sections inside them, and the subtopics
// inside a section. In the prototype this was a fixed, synthetic tree. Here the tree, the campuses
// and the reading paths come from the service (/v1/knowledge/tree and /paths), already filtered to
// what this viewer may read: an empty node is absent. The exports keep the prototype's names, and
// are live bindings, so every page reads them exactly as it did.
//
// Three levels, and no more: category > section > subtopic. Sections are the unit of ownership.
import type { Article, ArticleKind } from './types';
import type { PathsResponse, TreeResponse } from '../api/types';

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
  /** Who may stamp here, as named by the service. */
  owners?: { id: string; name: string }[];
}

export interface Category {
  id: string;
  name: string;
  blurb: string;
  sections: Section[];
}

export interface Collection {
  id: string;
  name: string;
  blurb: string;
  /** Read in this order. Only articles this viewer may read. */
  slugs: string[];
}

export let CATEGORIES: Category[] = [];
export let SECTIONS: Section[] = [];
/** Section names, for the writer's "Section" field. */
export let SECTION_NAMES: string[] = [];
/** Campuses, as the service names them. Central is not a campus: it is the standard every campus starts from. */
export let CAMPUSES: readonly string[] = [];
export let COLLECTIONS: Collection[] = [];

/** Section node id to its name. Articles name their section by id on the wire; pages show the name. */
let SECTION_BY_ID = new Map<string, string>();

/** The section's name for a node id, or the id itself when this viewer's tree does not have it. */
export const topicName = (id: string): string => SECTION_BY_ID.get(id) ?? id;

export function setTree(tree: TreeResponse) {
  CATEGORIES = tree.categories.map((c) => ({
    id: c.id,
    name: c.name,
    blurb: c.blurb,
    sections: c.sections.map((s) => ({
      name: s.name,
      slug: s.slug,
      blurb: s.blurb,
      subs: s.subs.map(({ id, name }) => ({ id, name })),
      owners: s.owners?.map(({ id, name }) => ({ id, name })),
    })),
  }));
  SECTIONS = CATEGORIES.flatMap((c) => c.sections);
  SECTION_BY_ID = new Map(SECTIONS.map((s) => [s.slug, s.name]));
  SECTION_NAMES = SECTIONS.map((s) => s.name);
  CAMPUSES = [...tree.campuses];
}

export function setPaths(paths: PathsResponse) {
  COLLECTIONS = paths.paths.map((p) => ({ ...p, slugs: [...p.slugs] }));
}

export function forgetTree() {
  SECTION_BY_ID = new Map();
  CATEGORIES = [];
  SECTIONS = [];
  SECTION_NAMES = [];
  CAMPUSES = [];
  COLLECTIONS = [];
}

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

export const KIND: Record<ArticleKind, { name: string; plural: string; about: string }> = {
  guide: { name: 'Guide', plural: 'Guides', about: 'Explains how something works.' },
  sop: { name: 'Procedure', plural: 'Procedures', about: 'The agreed way to do a job, step by step.' },
  tutorial: { name: 'Tutorial', plural: 'Tutorials', about: 'Learn by doing it once, with pictures.' },
  troubleshooting: { name: 'Troubleshooting', plural: 'Troubleshooting', about: 'Something is wrong. Start from what you see.' },
  policy: { name: 'Policy', plural: 'Policies', about: 'A rule, and where it comes from.' },
  reference: { name: 'Reference', plural: 'Reference', about: 'Look-up material.' },
  onboarding: { name: 'Onboarding', plural: 'Onboarding', about: 'A path through your first weeks.' },
};

export function kindDetails(kind: ArticleKind) {
  return Object.hasOwn(KIND, kind) ? KIND[kind]! : { name: kind, plural: kind, about: '' };
}
