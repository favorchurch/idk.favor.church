// Every in-page anchor of an article is one place: a troubleshooting entry never shares its id with
// another entry, a heading, or the article page's own parts.
import { describe, expect, it } from 'vitest';
import { ArticleBody, outline, troubleAnchors } from '../src/components/ArticleBody';
import type { Block } from '../src/data/types';
import { render } from './helpers';

const blocks = [
  { t: 'h2', id: 'printing', text: 'Printing' },
  { t: 'trouble', items: [{ symptom: 'Nothing happens', cause: 'No power.', fix: ['Check the cable.'] }, { symptom: 'Changes', cause: 'Old page.', fix: ['Reload.'] }] },
  { t: 'h2', id: 'nothing-happens', text: 'Nothing happens' },
  { t: 'trouble', items: [{ symptom: 'Nothing happens', cause: 'Stuck.', fix: ['Restart it.'] }] },
] as unknown as Block[];

describe('in-page anchors', () => {
  it('are unique across the article and the page', async () => {
    expect(troubleAnchors(blocks)).toEqual([undefined, ['nothing-happens-2', 'changes-2'], undefined, ['nothing-happens-3']]);
    expect(outline(blocks).flatMap((s) => [s.id, ...s.subs.map((x) => x.id)]))
      .toEqual(['printing', 'nothing-happens-2', 'changes-2', 'nothing-happens', 'nothing-happens-3']);
    const { el, unmount } = await render(<ArticleBody blocks={blocks} />);
    const ids = [...el.querySelectorAll('[id]')].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    await unmount();
  });
});
