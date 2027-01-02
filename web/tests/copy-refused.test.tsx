// Copy reports the clipboard result and always sends the original synthetic block text.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArticleBody } from '../src/components/ArticleBody';
import { copyableBlocks, email, plain, shell } from './copyable-blocks.synthetic';
import { render } from './helpers';

function clipboard(writeText: (source: string) => Promise<void>) {
  const write = vi.fn(writeText);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } });
  return write;
}

afterEach(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }));

describe('copyable article blocks', () => {
  it('renders the template and plain text as literal text, and the shell snippet as code', async () => {
    const { el, unmount } = await render(<ArticleBody blocks={copyableBlocks} />);
    const panels = el.querySelectorAll('.ab-code');
    expect(panels[0]?.querySelector('.ab-code__text')?.textContent).toBe(email);
    expect(panels[1]?.querySelector('.ab-code__text')?.textContent).toBe(plain);
    expect(panels[2]?.querySelector('pre code')?.textContent).toBe(shell);
    expect(panels[2]?.querySelector('pre')?.tabIndex).toBe(0);
    expect(el.querySelectorAll('pre')).toHaveLength(1);
    expect(el.querySelector('script')).toBeNull();
    await unmount();
  });

  it('copies each literal source, including its indentation and newlines', async () => {
    const write = clipboard(() => Promise.resolve());
    const { el, unmount } = await render(<ArticleBody blocks={copyableBlocks} />);
    for (const button of el.querySelectorAll<HTMLButtonElement>('.ab-code button')) {
      await act(async () => button.click());
      expect(button.textContent).toContain('copied');
    }
    expect(write.mock.calls).toEqual([[email], [plain], [shell]]);
    await unmount();
  });

  it('keeps the copy action available and explains manual selection when the browser refuses', async () => {
    clipboard(() => Promise.reject(new Error('refused')));
    const { el, unmount } = await render(<ArticleBody blocks={copyableBlocks} />);
    const panel = el.querySelector('.ab-code')!;
    const button = panel.querySelector<HTMLButtonElement>('button')!;
    await act(async () => button.click());
    expect(panel.querySelector('[role="status"]')?.textContent).toContain('Couldn’t copy. Select the text');
    expect(button.textContent).toBe('copy');
    await unmount();
  });
});
