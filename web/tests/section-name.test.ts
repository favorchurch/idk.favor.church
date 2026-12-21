// "You stopped at …" names the section in words, never by its anchor.
import { describe, expect, it } from 'vitest';
import { sectionName } from '../src/components/ArticleBody';
import type { Block } from '../src/data/types';

describe('the section a reader stopped at', () => {
  it('is the heading’s words when the article is held', () => {
    const blocks = [{ t: 'p', text: 'Intro.' }, { t: 'h2', text: 'Before you start?', id: 'sec-7' }] as unknown as Block[];
    expect(sectionName(blocks, 'sec-7')).toBe('Before you start');
  });

  it('is read from the anchor when the article’s text is not held', () => {
    expect(sectionName([], 'first-steps')).toBe('First steps');
  });
});

describe('ids for symptoms and terms on one page', () => {
  it('gives a non-Latin or repeated symptom its own working id', async () => {
    const { outline } = await import('../src/components/ArticleBody');
    const [section] = outline([
      { t: 'h2', text: 'When it goes wrong', id: 'when-it-goes-wrong' },
      { t: 'trouble', items: [
        { symptom: '로그인', cause: 'a', fix: 'b' },
        { symptom: '로그인', cause: 'a', fix: 'b' },
        { symptom: 'Café closed', cause: 'a', fix: 'b' },
      ] },
    ] as never);
    const ids = section?.subs.map((s) => s.id) ?? [];
    expect(ids).toEqual(['issue', 'issue-2', 'cafe-closed']);
  });
});
