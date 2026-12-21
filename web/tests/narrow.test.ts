// The campus filter on Explore, the index and section pages, counted as the service counts it.
import { describe, expect, it } from 'vitest';
import type { Article } from '../src/data/types';
import { narrow } from '../src/store/access';

const article = (slug: string, campuses?: string[], campus?: string) =>
  ({ slug, kind: 'guide', ...(campuses ? { campuses } : {}), ...(campus ? { campus } : {}) }) as unknown as Article;

const all = [
  article('synthetic-everywhere', ['MNL', 'BNE', 'SEL']),
  article('synthetic-two', ['MNL', 'BNE']),
  article('synthetic-seoul', ['SEL'], 'Seoul'),
];
const slugs = (list: Article[]) => list.map((a) => a.slug);

describe('the campus filter', () => {
  it('counts only an article for every campus as central', () => {
    expect(slugs(narrow(all, { campus: 'central' }))).toEqual(['synthetic-everywhere']);
  });
  it('keeps a campus’s own articles and the central ones, not another campus’s', () => {
    expect(slugs(narrow(all, { campus: 'Seoul' }))).toEqual(['synthetic-everywhere', 'synthetic-seoul']);
    expect(slugs(narrow(all, { campus: 'Manila' }))).toEqual(['synthetic-everywhere', 'synthetic-two']);
  });
  it('goes by the one campus named when an article does not say its campuses', () => {
    const old = [article('synthetic-plain'), article('synthetic-brisbane', undefined, 'Brisbane')];
    expect(slugs(narrow(old, { campus: 'central' }))).toEqual(['synthetic-plain']);
    expect(slugs(narrow(old, { campus: 'Seoul' }))).toEqual(['synthetic-plain']);
  });
});
