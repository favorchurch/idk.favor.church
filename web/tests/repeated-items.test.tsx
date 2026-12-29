// The checks allow a block to repeat an item (two columns both called "Notes", the same question
// twice). Each is drawn as its own item, with no clash between them.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArticleBody } from '../src/components/ArticleBody';
import type { Block } from '../src/data/types';
import { render } from './helpers';

afterEach(() => vi.restoreAllMocks());

const blocks = [
  { t: 'table', head: ['Step', 'Notes', 'Notes'], rows: [['One', 'a', 'b']] },
  { t: 'faq', items: [{ q: 'Who signs?', a: 'The lead.' }, { q: 'Who signs?', a: 'Or the pastor.' }] },
  { t: 'facts', items: [{ label: 'Cost', value: 'Free' }, { label: 'Cost', value: 'Still free' }] },
] as unknown as Block[];

describe('a block that repeats an item', () => {
  it('draws every item, with no duplicate-key warning', async () => {
    const warned = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { el, unmount } = await render(<ArticleBody blocks={blocks} />);
    expect(el.querySelectorAll('thead th')).toHaveLength(3);
    expect(el.querySelectorAll('.ab-faq details')).toHaveLength(2);
    expect(el.querySelectorAll('.ab-facts > div')).toHaveLength(2);
    expect(warned.mock.calls.some((c) => /same key/i.test(String(c[0])))).toBe(false);
    await unmount();
  });
});
