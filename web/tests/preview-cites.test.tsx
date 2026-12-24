// A preview of a proposed article (the decide page) shows no source list, so its citation numbers
// and quote credits must not be links to a #source-N that is not on the page.
import { describe, expect, it } from 'vitest';
import { ArticleBody } from '../src/components/ArticleBody';
import type { Block, Source } from '../src/data/types';
import { render } from './helpers';

const sources = [{ title: 'A synthetic source', kind: 'Decision record', checked: '2026-12-01T00:00:00Z' }] as unknown as Source[];
const blocks = [
  { t: 'p', text: 'The rule, in one plain sentence.[^1]' },
  { t: 'quote', text: 'Quoted words.', source: 1 },
] as unknown as Block[];

describe('citations', () => {
  it('link to the source list on an article page', async () => {
    const { el, unmount } = await render(<ArticleBody blocks={blocks} sources={sources} />);
    expect(el.querySelectorAll('a[href="#source-1"]')).toHaveLength(2);
    await unmount();
  });

  it('are plain words in a preview, which has no source list', async () => {
    const { el, unmount } = await render(<ArticleBody blocks={blocks} sources={sources} inert />);
    expect(el.querySelectorAll('a[href^="#source-"]')).toHaveLength(0);
    expect(el.querySelector('.cite')?.textContent).toBe('1');
    expect(el.querySelector('figcaption')?.textContent).toBe('From A synthetic source');
    await unmount();
  });
});
