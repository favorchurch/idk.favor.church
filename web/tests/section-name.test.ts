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
