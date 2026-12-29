import { describe, expect, it } from 'vitest';
import {
  anchorsOf, BLOCK_TYPES, blockProblem, movedAnchors, plainText, safeHref, validateBlocks, withHeadingIds, type ValidationContext,
} from '../src/domain/idk/blocks.js';

const ctx: ValidationContext = {
  images: new Set(['synthetic-shot']),
  files: new Set(['synthetic-template']),
  linkHosts: ['example.test'],
  sourceCount: 2,
};
const figure = { asset: 'synthetic-shot', alt: 'A synthetic picture.' };

/** One valid specimen of every component, as the article-components page has. */
const SPECIMEN: Record<string, unknown> = {
  h2: { t: 'h2', text: 'A section' },
  h3: { t: 'h3', text: 'A heading' },
  h4: { t: 'h4', text: 'A small heading', id: 'small-one' },
  lead: { t: 'lead', text: 'An opening.' },
  p: { t: 'p', text: 'Text with **bold**, `code`, [a link](/somewhere) and a source.[^1]' },
  ul: { t: 'ul', items: ['One', { text: 'Two', items: ['Two a'] }] },
  ol: { t: 'ol', items: ['First', 'Second'] },
  answer: { t: 'answer', text: 'The short answer.' },
  note: { t: 'note', text: 'An older note.' },
  callout: { t: 'callout', tone: 'warning', title: 'Careful', text: 'Mind this.' },
  quote: { t: 'quote', text: 'Exact words.', source: 2 },
  prereqs: { t: 'prereqs', items: ['A login'] },
  steps: { t: 'steps', items: [{ title: 'Open it', text: 'Then look.', figure, tip: 'Go slowly.' }] },
  checklist: { t: 'checklist', id: 'synthetic-list', items: ['Tick me'] },
  trouble: { t: 'trouble', items: [{ symptom: 'It stops', cause: 'A cable', fix: ['Plug it in'] }] },
  request: { t: 'request', kind: 'issue', text: 'Report it.' },
  facts: { t: 'facts', items: [{ label: 'Due', value: 'Tuesday' }] },
  table: { t: 'table', caption: 'Times', head: ['When', 'What'], rows: [['9', 'Doors']] },
  compare: { t: 'compare', options: ['A', 'B'], rows: [{ label: 'Speed', values: ['Fast', 'Slow'] }], pick: 0 },
  defs: { t: 'defs', items: [{ term: 'Brief', text: 'What you send.' }] },
  faq: { t: 'faq', items: [{ q: 'Why?', a: 'Because.' }] },
  timeline: { t: 'timeline', items: [{ when: 'Day 1', title: 'Start' }] },
  campus: { t: 'campus', standard: 'Everywhere.', campuses: [{ name: 'Synthetic North', text: 'Here too.' }] },
  code: { t: 'code', lang: 'html', text: '<p>shown, never run</p>' },
  params: { t: 'params', items: [{ name: 'first', type: 'text', required: true, text: 'A first name.' }] },
  figure: { t: 'figure', ...figure, marks: [{ x: 10, y: 20, side: 'e', text: 'Here' }] },
  gallery: { t: 'gallery', items: [figure] },
  links: { t: 'links', items: [{ label: 'Outside', href: 'https://docs.example.test/page' }, { label: 'Inside', href: '/weekend-email' }] },
  downloads: { t: 'downloads', items: [{ asset: 'synthetic-template', name: 'Template', format: 'TXT', size: 10 }] },
};

describe('the closed block registry', () => {
  it('has exactly the 29 components of the contract, and a valid specimen of each passes', () => {
    expect(BLOCK_TYPES).toHaveLength(29);
    expect(new Set(BLOCK_TYPES)).toEqual(new Set(Object.keys(SPECIMEN)));
    for (const [t, block] of Object.entries(SPECIMEN)) expect(blockProblem(block, ctx), t).toBeNull();
    expect(validateBlocks(Object.values(SPECIMEN), ctx)).toEqual([]);
  });

  it('refuses inherited names such as "constructor" and "__proto__", and any type it does not have', () => {
    for (const t of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', 'html', 'script', 'embed']) {
      expect(blockProblem({ t, text: 'x' }, ctx)).toMatch(/does not have/);
    }
    expect(blockProblem(JSON.parse('{"t":"p","text":"x","__proto__":{"t":"p"}}'), ctx)).toMatch(/field idk does not know/);
  });

  it('refuses a block that nests deeper than any block can, instead of running out of stack', () => {
    let items: unknown = 'x';
    for (let i = 0; i < 5000; i += 1) items = [items];
    expect(blockProblem({ t: 'ul', items }, ctx)).toMatch(/nests deeper/);
  });

  it('refuses a field the component does not have, instead of ignoring it', () => {
    expect(blockProblem({ t: 'p', text: 'x', onclick: 'go()' }, ctx)).toMatch(/field idk does not know/);
    expect(blockProblem({ t: 'figure', ...figure, src: 'https://example.test/a.png' }, ctx)).toMatch(/field idk does not know/);
  });

  it('refuses markup anywhere in a block, and allows it only as the text of code', () => {
    expect(blockProblem({ t: 'p', text: 'Hi <script>alert(1)</script>' }, ctx)).toMatch(/markup/);
    expect(blockProblem({ t: 'faq', items: [{ q: 'Q', a: '<img src=x onerror=y>' }] }, ctx)).toMatch(/markup/);
    expect(blockProblem({ t: 'table', head: ['<b>H</b>'], rows: [['x']] }, ctx)).toMatch(/markup/);
    expect(blockProblem({ t: 'code', lang: 'html', label: '<b>no</b>', text: '<b>yes</b>' }, ctx)).toMatch(/markup/);
    expect(blockProblem({ t: 'code', lang: 'html', text: '<b>yes</b>' }, ctx)).toBeNull();
  });

  it('names pictures and files by approved id only, never by address, and needs a description', () => {
    expect(blockProblem({ t: 'figure', asset: 'https://example.test/a.png', alt: 'A' }, ctx)).toMatch(/by address/);
    expect(blockProblem({ t: 'figure', asset: '/objects/a.png', alt: 'A' }, ctx)).toMatch(/by address/);
    expect(blockProblem({ t: 'figure', asset: 'data:image/png;base64,AAAA', alt: 'A' }, ctx)).toMatch(/by address/);
    expect(blockProblem({ t: 'figure', asset: 'not-approved', alt: 'A' }, ctx)).toMatch(/not approved/);
    expect(blockProblem({ t: 'figure', asset: 'synthetic-shot', alt: '' }, ctx)).toMatch(/no description/);
    expect(blockProblem({ t: 'steps', items: [{ title: 'S', figure: { asset: 'nope', alt: 'A' } }] }, ctx)).toMatch(/not approved/);
    expect(blockProblem({ t: 'downloads', items: [{ asset: 'https://example.test/f.txt', name: 'F', format: 'TXT', size: 1 }] }, ctx)).toMatch(/by address/);
    expect(blockProblem({ t: 'downloads', items: [{ asset: 'synthetic-shot', name: 'F', format: 'TXT', size: 1 }] }, ctx)).toMatch(/not approved/);
  });

  it('judges every address in one place: a path on idk, or https on the approved list', () => {
    const hosts = ['example.test'];
    expect(safeHref('/weekend-email#when', hosts)).toEqual({ kind: 'internal', to: '/weekend-email#when' });
    expect(safeHref('https://docs.example.test/x', hosts)?.kind).toBe('external');
    for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,x', 'http://example.test/', '//example.test/',
      'https://user:pw@example.test/', 'https://example.test:8443/', 'https://example.test.evil.test/', 'https://notexample.test/',
      '/../etc', '/\\evil', 'mailto:someone@example.test', '']) {
      expect(safeHref(bad, hosts), bad).toBeNull();
    }
    expect(blockProblem({ t: 'p', text: 'See [this](javascript:alert(1))' }, ctx)).toMatch(/not approved/);
    expect(blockProblem({ t: 'links', items: [{ label: 'X', href: 'http://example.test/' }] }, ctx)).toMatch(/not approved/);
  });

  it('allows two levels of list and no more', () => {
    expect(blockProblem({ t: 'ul', items: [{ text: 'A', items: [{ text: 'B', items: ['C'] }] }] }, ctx)).toMatch(/nested too deep/);
  });

  it('keeps a table the same shape on every row', () => {
    expect(blockProblem({ t: 'table', head: ['A', 'B'], rows: [['1']] }, ctx)).toMatch(/does not match/);
    expect(blockProblem({ t: 'table', head: Array.from({ length: 9 }, (_, i) => `C${i}`), rows: [Array(9).fill('x')] }, ctx)).toMatch(/too many columns/);
    expect(blockProblem({ t: 'compare', options: ['A', 'B'], rows: [{ label: 'L', values: ['1'] }] }, ctx)).toMatch(/does not match/);
  });

  it('keeps limits, citations and structure', () => {
    expect(blockProblem({ t: 'p', text: 'x'.repeat(4001) }, ctx)).toMatch(/too long/);
    expect(validateBlocks(Array.from({ length: 201 }, () => ({ t: 'p', text: 'x' })), ctx)[0]?.problem).toMatch(/too long/);
    expect(blockProblem({ t: 'p', text: 'Says so.[^3]' }, ctx)).toMatch(/cites source 3/);
    expect(blockProblem({ t: 'quote', text: 'Q', source: 3 }, ctx)).toMatch(/source this article does not have/);
    expect(blockProblem({ t: 'facts', items: Array(5).fill({ label: 'L', value: 'V' }) }, ctx)).toMatch(/more than four/);
    const issues = validateBlocks([{ t: 'lead', text: 'a' }, { t: 'lead', text: 'b' }, { t: 'h3', text: 'Skipped' }], ctx);
    expect(issues.map((i) => i.problem)).toEqual(expect.arrayContaining(['appears more than once', 'skips a heading level']));
  });

  it('needs stable, unique checklist and section ids', () => {
    expect(blockProblem({ t: 'checklist', id: 'Not Valid', items: ['x'] }, ctx)).toMatch(/well-formed id/);
    const twice = validateBlocks([{ t: 'checklist', id: 'one', items: ['a'] }, { t: 'checklist', id: 'one', items: ['b'] }], ctx);
    expect(twice.map((i) => i.problem)).toContain('shares an id with another checklist');
    const headings = validateBlocks([{ t: 'h2', text: 'A', id: 'same' }, { t: 'h2', text: 'B', id: 'same' }], ctx);
    expect(headings.map((i) => i.problem)).toContain('shares a section id with another heading');
    expect(blockProblem({ t: 'h2', text: 'A', id: 'Has Spaces' }, ctx)).toMatch(/not well formed/);
  });

  it('gives every heading a stable id, keeps the ones it has, and tracks a reworded heading', () => {
    const v1 = withHeadingIds([{ t: 'h2', text: 'When it is due' }, { t: 'h2', text: 'When it is due' }, { t: 'h2', text: 'Kept', id: 'kept' }]);
    expect(anchorsOf(v1).map((a) => a.id)).toEqual(['when-it-is-due', 'when-it-is-due-2', 'kept']);
    const v2 = withHeadingIds([{ t: 'h2', text: 'When it goes out' }, { t: 'h2', text: 'Also due', id: 'when-it-is-due-2' },
      { t: 'h2', text: 'Kept, reworded', id: 'kept' }]);
    // The first heading was reworded without an id, so it gets a new one and its old one is aliased.
    // The others kept their ids, so their links never moved.
    expect(Object.fromEntries(movedAnchors(anchorsOf(v1), anchorsOf(v2)))).toEqual({ 'when-it-is-due': 'when-it-goes-out' });
    expect(movedAnchors([{ id: 'old', level: 2, text: 'Old' }], [{ id: 'new', level: 2, text: 'New' }]).get('old')).toBe('new');
    expect(movedAnchors([{ id: 'gone', level: 2, text: 'Gone' }], []).size).toBe(0);
  });

  it('never gives a new heading an id the article page uses for its own parts', () => {
    const ids = anchorsOf(withHeadingIds([{ t: 'h2', text: 'Changes' }, { t: 'h2', text: 'Useful' }])).map((a) => a.id);
    expect(ids).toEqual(['changes-2', 'useful-2']);
  });

  it('indexes words, never markup or addresses', () => {
    const text = plainText([{ t: 'p', text: 'Go to [the form](/form) **now**.[^1]' }, { t: 'figure', asset: 'synthetic-shot', alt: 'The form' }]);
    expect(text).toBe('Go to the form now.\nThe form');
  });
});
