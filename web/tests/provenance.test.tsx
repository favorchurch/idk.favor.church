import { describe, expect, it } from 'vitest';
import { act } from 'react';
import { Provenance } from '../src/components/Provenance';
import { ARTICLES } from '../src/dev/seed/catalog';
import { render } from './helpers';

describe('provenance fold', () => {
  it('folds on a tap even while a newer version holds it open', async () => {
    const article = ARTICLES[0]!;
    const { el, unmount } = await render(<Provenance article={article} newer={{ version: article.version + 1, show: () => {} }} />);
    const fold = el.querySelector<HTMLButtonElement>('.prov__fold')!;
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    await act(async () => { fold.click(); });
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    await act(async () => { fold.click(); });
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    await unmount();
  });
});
