// An article's blocks as a chat screen can show them, and as plain words for an assistant that shows
// no screens. It is given only what `readArticle` returned to this reader, and adds nothing to it.
import type { Block, Figure, Item } from '../../../contract/idk.js';
import { parseInline, plain, safeHref } from '../../../domain/idk/blocks.js';
import type { Block as Shown, Run } from './chat-app.js';

export interface LinkContext {
  readonly origin: string;
  readonly linkHosts: readonly string[];
}

const HEADING = { h2: 2, h3: 3, h4: 4 } as const;
const levelOf = (block: Block): number | null =>
  (block.t === 'h2' || block.t === 'h3' || block.t === 'h4' ? HEADING[block.t] : null);

/** The blocks from one heading to the next of its level or above, without the heading itself. */
export function sectionBlocks(blocks: readonly Block[], anchor: string): Block[] {
  const at = blocks.findIndex((b) => levelOf(b) !== null && 'id' in b && b.id === anchor);
  const heading = blocks[at];
  if (heading === undefined) return [];
  const level = levelOf(heading) ?? 2;
  const rest = blocks.slice(at + 1);
  const end = rest.findIndex((b) => (levelOf(b) ?? 9) <= level);
  return end === -1 ? rest : rest.slice(0, end);
}

/** What an article says before its first heading. */
export function openingBlocks(blocks: readonly Block[]): Block[] {
  const first = blocks.findIndex((b) => levelOf(b) !== null);
  return first === -1 ? [...blocks] : blocks.slice(0, first);
}

/** Every source number the blocks name, in order. */
export function citedSources(blocks: readonly Block[]): number[] {
  const cited = new Set<number>();
  for (const block of blocks) if (block.t === 'quote') cited.add(block.source);
  for (const [, n] of JSON.stringify(blocks).matchAll(/\[\^(\d{1,2})\]/g)) cited.add(Number(n));
  return [...cited].sort((a, b) => a - b);
}

function runs(text: string, links: LinkContext): Run[] {
  return parseInline(text).map((token): Run => {
    switch (token.k) {
      case 'bold': return { text: token.text, strong: true };
      case 'code': return { text: token.text, code: true };
      case 'cite': return { text: ` [${String(token.n)}]` };
      case 'link': {
        const to = safeHref(token.href, links.linkHosts);
        if (to === null) return { text: token.text };
        return { text: token.text, href: to.kind === 'internal' ? `${links.origin}${to.to}` : to.to };
      }
      case 'text': return { text: token.text };
    }
  });
}

export function shownBlocks(blocks: readonly Block[], links: LinkContext): Shown[] {
  const say = (text: string): Run[] => runs(text, links);
  const line = (...parts: Run[][]): Shown => ({ type: 'text', runs: parts.flat() });
  const strong = (text: string): Run => ({ text: plain(text), strong: true });
  const titled = (title: string | undefined): Shown[] => (title === undefined ? [] : [line([strong(title)])]);
  const items = (list: readonly Item[]): Run[][] =>
    list.flatMap((item) => (typeof item === 'string' ? [say(item)]
      : [say(item.text), ...item.items.map((inner) => [{ text: '– ' }, ...say(inner)])]));
  const picture = (figure: Figure): Shown[] => [
    line([{ text: `Picture: ${plain(figure.alt)}`, em: true }], figure.caption === undefined ? [] : [{ text: ' ' }, ...say(figure.caption)]),
    ...(figure.marks === undefined || figure.marks.length === 0 ? []
      : [{ type: 'list' as const, ordered: true, items: figure.marks.map((mark) => say(mark.text)) }]),
  ];

  return blocks.flatMap((b): Shown[] => {
    switch (b.t) {
      case 'h2': case 'h3': case 'h4': return [{ type: 'heading', text: plain(b.text) }];
      case 'lead': case 'p': case 'answer': case 'note': case 'request': return [line(say(b.text))];
      case 'callout': return [line(b.title === undefined ? [] : [strong(b.title), { text: ' ' }], say(b.text))];
      case 'quote': return [line([{ text: '“' }], say(b.text), [{ text: `” [${String(b.source)}]` }])];
      case 'ul': return [{ type: 'list', items: items(b.items) }];
      case 'ol': return [{ type: 'list', ordered: true, items: items(b.items) }];
      case 'prereqs': case 'checklist': return [...titled(b.title), { type: 'list', items: items(b.items) }];
      case 'steps': return [{
        type: 'list', ordered: true,
        items: b.items.map((step) => [
          strong(step.title),
          ...(step.text === undefined ? [] : [{ text: ' ' }, ...say(step.text)]),
          ...(step.tip === undefined ? [] : [{ text: ' Tip: ' }, ...say(step.tip)]),
          ...(step.figure === undefined ? [] : [{ text: ` Picture: ${plain(step.figure.alt)}`, em: true }]),
        ]),
      }];
      case 'trouble': return b.items.flatMap((x): Shown[] => [
        line([strong(x.symptom), { text: ' ' }], say(x.cause)), { type: 'list', ordered: true, items: x.fix.map(say) },
      ]);
      case 'facts': return [{ type: 'list', items: b.items.map((x) => [strong(x.label), { text: ': ' }, ...say(x.value)]) }];
      case 'table': return [...titled(b.caption), { type: 'table', head: b.head.map(plain), rows: b.rows.map((row) => row.map(plain)) }];
      case 'compare': return [...titled(b.caption), {
        type: 'table',
        head: ['', ...b.options.map((option, i) => (i === b.pick ? `${plain(option)} (recommended)` : plain(option)))],
        rows: b.rows.map((row) => [plain(row.label), ...row.values.map(plain)]),
      }];
      case 'defs': return b.items.map((x) => line([strong(x.term), { text: ': ' }], say(x.text)));
      case 'faq': return b.items.map((x) => line([strong(x.q), { text: ' ' }], say(x.a)));
      case 'timeline': return [{
        type: 'list',
        items: b.items.map((x) => [strong(x.when), { text: ` ${plain(x.title)}` }, ...(x.text === undefined ? [] : [{ text: '. ' }, ...say(x.text)])]),
      }];
      case 'campus': return [
        line(say(b.standard)),
        ...(b.campuses.length === 0 ? [] : [{ type: 'list' as const, items: b.campuses.map((x) => [strong(x.name), { text: ': ' }, ...say(x.text)]) }]),
      ];
      case 'code': return [...titled(b.label), { type: 'code', text: b.text }];
      case 'params': return [{
        type: 'list',
        items: b.items.map((x) => [{ text: x.name, code: true }, { text: ` ${x.type}${x.required === true ? ', required' : ''}: ` }, ...say(x.text)]),
      }];
      case 'figure': return picture(b);
      case 'gallery': return b.items.flatMap(picture);
      case 'links': return [...titled(b.title), {
        type: 'list',
        items: b.items.map((x) => [...say(`[${x.label}](${x.href})`), ...(x.note === undefined ? [] : [{ text: ` ${plain(x.note)}` }])]),
      }];
      case 'downloads': return [{
        type: 'list',
        items: b.items.map((x) => [{ text: `${x.name} (${x.format}, on the article’s page)` }, ...(x.note === undefined ? [] : [{ text: ` ${plain(x.note)}` }])]),
      }];
    }
  });
}

const words = (list: readonly Run[]): string =>
  list.map((run) => (run.href === undefined ? run.text : `${run.text} (${run.href})`)).join('');

/** The same blocks as plain words. */
export function shownText(blocks: readonly Shown[]): string {
  return blocks.map((b) => {
    switch (b.type) {
      case 'heading': return `## ${b.text}`;
      case 'text': return words(b.runs);
      case 'list': return b.items.map((item, i) => `${b.ordered === true ? `${String(i + 1)}.` : '-'} ${words(item)}`).join('\n');
      case 'table': return [b.head, ...b.rows].map((row) => row.join(' | ')).join('\n');
      case 'code': return b.text;
    }
  }).join('\n\n');
}
