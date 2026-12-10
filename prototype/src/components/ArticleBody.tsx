import type { Block } from '../data/types';
import { Icon, Inline } from './ui';

export const anchor = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

interface Props {
  blocks: Block[];
  /** The reader's own bookmarks in this article, by section. */
  marked?: string[];
  /** When given, each section heading carries a bookmark toggle. */
  onMark?: (section: string) => void;
}

export function ArticleBody({ blocks, marked = [], onMark }: Props) {
  return (
    <>
      {blocks.map((b, i) => {
        switch (b.t) {
          case 'h2':
            return (
              <h2 key={i} id={anchor(b.text)} data-section={b.text}>
                <span>{b.text}.</span>
                {onMark && (
                  <button
                    className="mark"
                    aria-pressed={marked.includes(b.text)}
                    onClick={() => onMark(b.text)}
                    aria-label={marked.includes(b.text) ? `Remove your bookmark on “${b.text}”` : `Bookmark “${b.text}”`}
                  >
                    <Icon name="bookmark" size={18} fill={marked.includes(b.text)} />
                  </button>
                )}
              </h2>
            );
          case 'p':
            return (
              <p key={i}>
                <Inline text={b.text} />
              </p>
            );
          case 'ul':
          case 'ol': {
            const List = b.t;
            return (
              <List key={i}>
                {b.items.map((item, j) => (
                  <li key={j}>
                    <Inline text={item} />
                  </li>
                ))}
              </List>
            );
          }
          case 'note':
            return (
              <p key={i} className="note">
                <Inline text={b.text} />
              </p>
            );
          case 'table':
            return (
              <div key={i} className="tablewrap">
                <table>
                  <thead>
                    <tr>
                      {b.head.map((h) => (
                        <th key={h} scope="col">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((row, r) => (
                      <tr key={r}>
                        {row.map((cell, c) =>
                          c === 0 ? (
                            <th key={c} scope="row">
                              {cell}
                            </th>
                          ) : (
                            <td key={c}>{cell}</td>
                          ),
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
        }
      })}
    </>
  );
}

/** Blocks to the plain text an editor types, and back. Deliberately small. */
export function toText(blocks: Block[]): string {
  return blocks
    .map((b) => {
      switch (b.t) {
        case 'h2':
          return `## ${b.text}`;
        case 'p':
          return b.text;
        case 'ul':
          return b.items.map((i) => `- ${i}`).join('\n');
        case 'ol':
          return b.items.map((i, n) => `${n + 1}. ${i}`).join('\n');
        case 'note':
          return `> ${b.text}`;
        case 'table':
          return [b.head, ...b.rows].map((r) => `| ${r.join(' | ')} |`).join('\n');
      }
    })
    .join('\n\n');
}

export function fromText(text: string): Block[] {
  return text
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk): Block => {
      const lines = chunk.split('\n').map((l) => l.trim());
      if (chunk.startsWith('## ')) return { t: 'h2', text: chunk.slice(3).replace(/\.$/, '') };
      if (chunk.startsWith('> ')) return { t: 'note', text: chunk.slice(2) };
      if (lines.every((l) => l.startsWith('- '))) return { t: 'ul', items: lines.map((l) => l.slice(2)) };
      if (lines.every((l) => /^\d+\.\s/.test(l))) return { t: 'ol', items: lines.map((l) => l.replace(/^\d+\.\s/, '')) };
      if (lines.every((l) => l.startsWith('|'))) {
        const rows = lines.map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
        return { t: 'table', head: rows[0] ?? [], rows: rows.slice(1) };
      }
      return { t: 'p', text: lines.join(' ') };
    });
}

/** An article as plain labelled lines, for showing a person what would change without any markup. */
export function plainLines(title: string, summary: string, blocks: Block[]): string {
  const clean = (t: string) => t.replace(/\*\*/g, '');
  return [
    `Title: ${title}`,
    `Summary: ${summary}`,
    ...blocks.flatMap((b) => {
      switch (b.t) {
        case 'h2':
          return [`Section: ${b.text}`];
        case 'p':
          return [clean(b.text)];
        case 'ul':
          return b.items.map((i) => `• ${clean(i)}`);
        case 'ol':
          return b.items.map((i, n) => `${n + 1}. ${clean(i)}`);
        case 'note':
          return [`Note: ${clean(b.text)}`];
        case 'table':
          return [b.head, ...b.rows].map((r) => r.join(' | '));
      }
    }),
  ].join('\n');
}

/** A line diff, longest common subsequence. Enough to show a person what would change. */
export function diffLines(before: string, after: string): { kind: 'same' | 'add' | 'cut'; text: string }[] {
  const a = before.split('\n').filter((l) => l.trim());
  const b = after.split('\n').filter((l) => l.trim());
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const out: { kind: 'same' | 'add' | 'cut'; text: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i]! });
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) {
      out.push({ kind: 'cut', text: a[i++]! });
    } else {
      out.push({ kind: 'add', text: b[j++]! });
    }
  }
  while (i < a.length) out.push({ kind: 'cut', text: a[i++]! });
  while (j < b.length) out.push({ kind: 'add', text: b[j++]! });
  return out;
}
