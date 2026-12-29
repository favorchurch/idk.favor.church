// Where a link lands, and B3's size: ported unchanged from prototype/tests/knowledge.test.ts,
// plus the cold-open landing that waits for fonts and pictures.
import { describe, expect, it } from 'vitest';
import { compactWidth } from '../src/app/b3size';
import { coldLanding, fragmentOf, land, lander, sectionLink, type Surface } from '../src/app/fragment';

describe('where a link lands', () => {
  const surface = (appearsAfter: number | null) => {
    let frames = 0;
    const calls: string[] = [];
    const queue: (() => void)[] = [];
    const s: Surface = {
      find: (id) =>
        appearsAfter !== null && frames >= appearsAfter
          ? { scrollIntoView: () => calls.push(`scroll:${id}`), focus: () => calls.push(`focus:${id}`) }
          : null,
      toTop: () => calls.push('top'),
      nextFrame: (fn) => {
        frames += 1;
        queue.push(fn);
      },
    };
    const run = () => {
      while (queue.length) queue.shift()!();
    };
    return { s, calls, run };
  };

  it('drops a landing still looking for its section when the reader goes back', () => {
    const { s: surf, calls, run } = surface(null);
    const l = lander(surf);
    l.go('/knowledge#renamed-section', false);
    l.stay();
    run();
    expect(calls).toEqual([]);
  });

  it('starts a page without a fragment at the top', () => {
    const { s, calls } = surface(0);
    land('/knowledge', s);
    expect(calls).toEqual(['top']);
  });

  it('goes to a section that is already on the page (a direct landing)', () => {
    const { s, calls } = surface(0);
    land('/basecamp-101#when-it-is-done', s);
    expect(calls).toEqual(['scroll:when-it-is-done', 'focus:when-it-is-done']);
  });

  it('waits for a section on a page that has not rendered yet, then goes to it', () => {
    const { s, calls, run } = surface(3);
    land('/basecamp-101#when-it-is-done', s);
    expect(calls).toEqual([]);
    run();
    expect(calls).toEqual(['scroll:when-it-is-done', 'focus:when-it-is-done']);
  });

  it('falls back to the top when the section never appears, instead of staying where it was', () => {
    const { s, calls, run } = surface(null);
    land('/basecamp-101#renamed-since', s, 5);
    run();
    expect(calls).toEqual(['top']);
  });

  it('gives up when another navigation starts first', () => {
    const { s, calls, run } = surface(2);
    const cancel = land('/basecamp-101#when-it-is-done', s);
    cancel();
    run();
    expect(calls).toEqual([]);
  });

  it('lands across articles on the page it is going to, not a same-named section on the page it is leaving', () => {
    let page = 'leaving';
    const calls: string[] = [];
    const queue: (() => void)[] = [];
    const landing = lander({
      find: (id) => ({ scrollIntoView: () => calls.push(`scroll:${page}:${id}`) }),
      toTop: () => calls.push('top'),
      nextFrame: (fn) => queue.push(fn),
    });
    landing.go('/arriving#before-you-start', true);
    while (queue.length) queue.shift()!();
    expect(calls).toEqual([]);
    page = 'arriving';
    landing.committed();
    expect(calls).toEqual(['scroll:arriving:before-you-start']);
    landing.committed();
    expect(calls).toHaveLength(1);
  });

  it('lands at once when the address did not change, and not at all for a filter that only rewrites it', () => {
    const { s, calls } = surface(0);
    const landing = lander(s);
    landing.go('/basecamp-101#when-it-is-done', false);
    expect(calls).toEqual(['scroll:when-it-is-done', 'focus:when-it-is-done']);
    landing.go('/knowledge/explore?kind=guide', true);
    landing.stay();
    landing.committed();
    expect(calls).toHaveLength(2);
  });

  it('reads a fragment the way the address bar wrote it', () => {
    expect(fragmentOf('/a#what%20next')).toBe('what next');
    expect(fragmentOf('/a')).toBeNull();
    expect(fragmentOf('/a#')).toBeNull();
  });

  it('makes a section link anyone can open, with nothing of the copier in it', () => {
    const link = sectionLink('https://idk.example.test/', 'basecamp-101', 'when-it-is-done');
    expect(link).toBe('https://idk.example.test/basecamp-101#when-it-is-done');
    expect(link).not.toMatch(/[?&]/);
    expect(fragmentOf(link)).toBe('when-it-is-done');
  });
});

describe('a section link opened cold', () => {
  function harness(opened = '/basecamp-101#when-it-is-done') {
    const settled: string[] = [];
    const frames: (() => void)[] = [];
    let input = () => {};
    let load = () => {};
    let fonts!: () => void;
    let late = () => {};
    let href = opened;
    coldLanding(opened, {
      settle: (t) => settled.push(t),
      current: () => href,
      frame: (fn) => frames.push(fn),
      fontsReady: new Promise<void>((r) => (fonts = r)),
      onLoad: (fn) => (load = fn),
      onInput: (fn) => (input = fn),
      onFonts: (fn) => (late = fn),
    });
    const flush = () => {
      while (frames.length) frames.shift()!();
    };
    return { settled, flush, fonts: () => fonts(), load: () => load(), late: () => late(), move: () => input(), go: (to: string) => (href = to) };
  }

  it('lands after the first paint, and again when late fonts and pictures move the heading', async () => {
    const h = harness();
    h.flush();
    expect(h.settled).toHaveLength(1);
    h.fonts();
    await Promise.resolve();
    await Promise.resolve();
    h.flush();
    expect(h.settled).toHaveLength(2);
    h.load();
    h.flush();
    expect(h.settled).toHaveLength(3);
  });

  it('lands again when a font arrives after the article does, as it does with a real service', () => {
    const h = harness();
    h.flush();
    h.late();
    h.flush();
    expect(h.settled).toHaveLength(2);
    h.move();
    h.late();
    h.flush();
    expect(h.settled).toHaveLength(2);
  });

  it('stops landing once the reader moves, so their own scrolling wins', async () => {
    const h = harness();
    h.flush();
    h.move();
    h.fonts();
    await Promise.resolve();
    await Promise.resolve();
    h.load();
    h.flush();
    expect(h.settled).toHaveLength(1);
  });

  it('does not land on an address the reader has already left', () => {
    const h = harness();
    h.flush();
    h.go('/knowledge');
    h.load();
    h.flush();
    expect(h.settled).toHaveLength(1);
  });
});

describe('B3 in the corner', () => {
  it('is only ever drawn at a whole number of device pixels per sprite pixel: 48 at 2x, 64 at 3x, 96 at 1x', () => {
    for (const dpr of [1, 1.25, 1.5, 2, 2.625, 3, 3.5, 4]) {
      const width = compactWidth(dpr);
      const perPixel = (width * dpr) / 96;
      expect(Math.abs(perPixel - Math.round(perPixel))).toBeLessThan(1e-9);
      expect(width).toBeGreaterThanOrEqual(44);
      expect(width).toBeLessThanOrEqual(96);
    }
    expect(compactWidth(2)).toBe(48);
    expect(compactWidth(3)).toBe(64);
    expect(compactWidth(1)).toBe(96);
    expect(compactWidth(Number.NaN)).toBe(96);
  });
});
