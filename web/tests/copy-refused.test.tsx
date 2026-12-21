// Copy says "copied" only once the browser has taken the text, and says so plainly when it refuses.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArticleBody } from '../src/components/ArticleBody';
import type { Block } from '../src/data/types';
import { render } from './helpers';

function clipboard(writeText: () => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(writeText) } });
}

afterEach(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }));

const blocks = [{ t: 'code', lang: 'sh', label: 'Check the printer', text: 'lpstat -p' }] as unknown as Block[];

describe('copying a command from an article', () => {
  it('says copied when the browser takes it', async () => {
    clipboard(() => Promise.resolve());
    const { el, unmount } = await render(<ArticleBody blocks={blocks} />);
    const button = el.querySelector<HTMLButtonElement>('.ab-code button')!;
    await act(async () => button.click());
    expect(button.textContent).toContain('copied');
    await unmount();
  });

  it('says it could not copy when the browser refuses', async () => {
    clipboard(() => Promise.reject(new Error('refused')));
    const { el, unmount } = await render(<ArticleBody blocks={blocks} />);
    const button = el.querySelector<HTMLButtonElement>('.ab-code button')!;
    await act(async () => button.click());
    expect(button.textContent).toContain('couldn’t copy');
    expect(button.textContent).not.toContain('copied');
    await unmount();
  });
});
