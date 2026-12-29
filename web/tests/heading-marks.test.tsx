// Marks the validator allows in a heading or a step title are drawn as marks, not shown as symbols.
import { describe, expect, it } from 'vitest';
import { ArticleBody, outline } from '../src/components/ArticleBody';
import type { Block } from '../src/data/types';
import { render } from './helpers';

const blocks = [
  { t: 'h2', text: 'Open **Settings**' },
  { t: 'h3', text: 'The `lpstat` check' },
  { t: 'steps', items: [{ title: 'Press **Save**' }] },
] as unknown as Block[];

describe('marks in headings and step titles', () => {
  it('draws them as marks, with plain words in the outline', async () => {
    const { el, unmount } = await render(<ArticleBody blocks={blocks} />);
    expect(el.textContent).not.toContain('**');
    expect(el.textContent).not.toContain('`');
    expect(el.querySelector('h2 strong')?.textContent).toBe('Settings');
    expect(el.querySelector('h2')?.getAttribute('data-section')).toBe('Open Settings');
    expect(el.querySelector('.ab-steps__title strong')?.textContent).toBe('Save');
    expect(outline(blocks).map((s) => s.text)).toEqual(['Open Settings']);
    await unmount();
  });
});
