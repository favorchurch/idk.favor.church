// The campus filter on Explore, the index and section pages, counted as the service counts it.
import { describe, expect, it } from 'vitest';
import type { Article } from '../src/data/types';
import { narrow, search } from '../src/store/access';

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

describe('the finder’s words', () => {
  const state = (title: string) => ({
    articles: { x: { slug: 'x', title, summary: '', keywords: [], topic: '', updatedAt: '2026-12-01' } }, missing: {},
  }) as unknown as Parameters<typeof search>[0];
  const viewer = {} as Parameters<typeof search>[1];

  it('finds Korean and accented words, not only English ones', () => {
    expect(slugs(search(state('예배 안내'), viewer, '예배'))).toEqual(['x']);
    expect(slugs(search(state('Café de Pâques'), viewer, 'pâques'))).toEqual(['x']);
  });
  it('keeps a one-character word of a script where that is a whole word, and drops a lone Latin letter', () => {
    expect(slugs(search(state('예 안내'), viewer, '예'))).toEqual(['x']);
    expect(search(state('A synthetic guide'), viewer, 'a')).toEqual([]);
  });
});
