// The safe content-rendering contract, as working code. docs/design/content-rendering.md is the
// specification for Opus; this file is the prototype of it, and tests/content.test.ts holds it.
//
// The idea in one paragraph: an article is DATA, never markup. It is a list of typed blocks from
// a closed registry. Text inside a block is plain text with four inline marks. Nothing B3 writes
// is ever handed to the browser as HTML, a script, a style, or an address the renderer has not
// vetted. A block the renderer does not know is not guessed at: it is replaced by a plain notice,
// and reported. B3 gets the whole canvas, and no way to run anything on it.
import type { Block, BlockType, Item, Source } from '../data/types';

// ---------- The registry: every component B3 may use ----------

export type Group = 'Structure' | 'Emphasis' | 'Doing' | 'Reference' | 'Technical' | 'Pictures and files';

export const REGISTRY: Record<BlockType, { name: string; group: Group; use: string }> = {
  h2: { name: 'Section heading', group: 'Structure', use: 'Opens a section. Readers can copy a link to it, and it is listed under “On this page”.' },
  h3: { name: 'Heading', group: 'Structure', use: 'Organizes inside a section.' },
  h4: { name: 'Small heading', group: 'Structure', use: 'One more level, for reference pages.' },
  lead: { name: 'Lead', group: 'Structure', use: 'One opening paragraph, set larger. At most one.' },
  p: { name: 'Paragraph', group: 'Structure', use: 'Running text.' },
  ul: { name: 'List', group: 'Structure', use: 'Things in no order. One nested level.' },
  ol: { name: 'Numbered list', group: 'Structure', use: 'Things in order, when each needs only a line.' },
  answer: { name: 'Short answer', group: 'Emphasis', use: 'The answer in two sentences, first. idk gives the same one in conversation.' },
  note: { name: 'Note', group: 'Emphasis', use: 'The older form of a note callout. Still shown.' },
  callout: { name: 'Callout', group: 'Emphasis', use: 'A note, a tip, something important, or a warning. Told apart by its word and icon.' },
  quote: { name: 'Source quote', group: 'Emphasis', use: 'The exact words of a source, when the exact words matter.' },
  prereqs: { name: 'Before you start', group: 'Doing', use: 'What a reader needs before step one.' },
  steps: { name: 'Steps', group: 'Doing', use: 'A procedure. Each step has a title and may carry a picture or a tip.' },
  checklist: { name: 'Checklist', group: 'Doing', use: 'Things to tick off. Ticks belong to the reader.' },
  trouble: { name: 'Troubleshooting', group: 'Doing', use: 'What you see, what is usually behind it, and what to try.' },
  request: { name: 'Start a request', group: 'Doing', use: 'Hands over from reading to a request. The reader still confirms.' },
  facts: { name: 'Key facts', group: 'Reference', use: 'Up to four facts a reader scans for.' },
  table: { name: 'Table', group: 'Reference', use: 'Look-up data, with a caption.' },
  compare: { name: 'Comparison', group: 'Reference', use: 'Options side by side, with the usual choice marked.' },
  defs: { name: 'Definitions', group: 'Reference', use: 'Terms and what they mean. A glossary is a page of these.' },
  faq: { name: 'Questions and answers', group: 'Reference', use: 'Questions people really ask. Each opens.' },
  timeline: { name: 'Timeline', group: 'Reference', use: 'Moments in order: lead times, a path, how a policy changed.' },
  campus: { name: 'Campus guidance', group: 'Reference', use: 'The central standard first, then what differs at each campus.' },
  code: { name: 'Code', group: 'Technical', use: 'Shown and copyable. Never run.' },
  params: { name: 'Fields', group: 'Technical', use: 'A field or parameter: its name, type, and what it holds.' },
  figure: { name: 'Picture', group: 'Pictures and files', use: 'An approved picture, with a description and optional numbered marks.' },
  gallery: { name: 'Gallery', group: 'Pictures and files', use: 'Several pictures in a row.' },
  links: { name: 'Links', group: 'Pictures and files', use: 'Related articles and approved outside pages.' },
  downloads: { name: 'Downloads', group: 'Pictures and files', use: 'Approved templates and files.' },
};

export const BLOCK_TYPES = Object.keys(REGISTRY) as BlockType[];

// ---------- Approved pictures and files ----------

/**
 * Pictures and files are named by an approved asset id. In the web client the approval itself is
 * the service's (publish boundary, and /v1/knowledge/assets answers only approved, readable
 * assets); this second line refuses anything that is not shaped like an opaque id, so an address,
 * a path or markup can never reach an <img> or a download link.
 */
export const ASSET_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const isAssetId = (v: unknown): v is string => typeof v === 'string' && ASSET_ID.test(v);

// ---------- Addresses ----------

/**
 * Outside hosts an article may link to. PROPOSED: the real list is an engineering and founder
 * decision. `example.test` is reserved for examples and is here for the synthetic content.
 */
export const ALLOWED_HOSTS = [
  'favor.church',
  'rock.favor.church',
  'ai-usage.favor.church',
  'launchpad.37signals.com',
  '3.basecamp.com',
  'community.rockrms.com',
  'example.test',
];

export type Href = { kind: 'internal'; to: string } | { kind: 'external'; to: string; host: string } | null;

/**
 * The one place an address from an article is judged. An internal address is a path on idk. An
 * outside address must be https and on the list. Everything else, including `javascript:`,
 * `data:`, protocol-relative and credentialed addresses, is refused, and the words stay as text.
 */
export function safeHref(raw: string): Href {
  const href = raw.trim();
  if (/^\/(?!\/)[a-z0-9\-._~/#?=&%]*$/i.test(href) && !href.includes('..')) return { kind: 'internal', to: href };
  if (!/^https:\/\//i.test(href)) return null;
  try {
    const url = new URL(href);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const host = url.hostname.toLowerCase();
    const ok = ALLOWED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
    return ok ? { kind: 'external', to: url.toString(), host } : null;
  } catch {
    return null;
  }
}

// ---------- Inline text ----------

export type Token =
  | { k: 'text'; text: string }
  | { k: 'bold'; text: string }
  | { k: 'code'; text: string }
  | { k: 'link'; text: string; href: string }
  | { k: 'cite'; n: number };

const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[\^\d{1,2}\]|\[[^\]\n]+\]\([^)\s]+\))/g;

/**
 * The whole inline grammar: **bold**, `code`, [words](address), and [^1] for a source. There is
 * nothing else. Angle brackets are characters like any other, and are shown as typed.
 */
export function parseInline(text: string): Token[] {
  return text
    .split(INLINE)
    .filter((part) => part !== '')
    .map((part): Token => {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return { k: 'bold', text: part.slice(2, -2) };
      if (part.startsWith('`') && part.endsWith('`') && part.length > 2) return { k: 'code', text: part.slice(1, -1) };
      const cite = /^\[\^(\d{1,2})\]$/.exec(part);
      if (cite) return { k: 'cite', n: Number(cite[1]) };
      const link = /^\[([^\]\n]+)\]\(([^)\s]+)\)$/.exec(part);
      if (link) return { k: 'link', text: link[1]!, href: link[2]! };
      return { k: 'text', text: part };
    });
}

/** Text with its marks taken off, for search, summaries and plain-text views. */
export const plain = (text: string): string =>
  parseInline(text)
    .map((t) => (t.k === 'cite' ? '' : t.text))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();

// ---------- Validation ----------

export interface Issue {
  /** Which block, by position. */
  index: number;
  type: string;
  problem: string;
}

/** Limits that keep one article from being a wall, or a way to hang a browser. PROPOSED numbers. */
export const LIMITS = { blocks: 200, text: 4000, items: 40, columns: 8, marks: 9, facts: 4, title: 200, summary: 400 };

interface Context {
  sources: Pick<Source, 'title'>[];
}

const isText = (v: unknown, max = LIMITS.text): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const isList = (v: unknown, max = LIMITS.items): v is unknown[] => Array.isArray(v) && v.length > 0 && v.length <= max;
const MARKUP = /<\/?[a-z!][^>]*>/i;

/** Every string in a block, wherever it sits. */
function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out));
  else if (value && typeof value === 'object') Object.entries(value).forEach(([k, v]) => k !== 't' && strings(v, out));
  return out;
}

function figureProblem(f: unknown): string | null {
  const fig = f as { asset?: unknown; alt?: unknown; marks?: unknown };
  if (!isAssetId(fig?.asset)) return 'names a picture that is not approved';
  if (!isText(fig.alt, 400)) return 'has a picture with no description';
  if (fig.marks !== undefined) {
    if (!Array.isArray(fig.marks) || fig.marks.length > LIMITS.marks) return 'has too many marks on a picture';
    for (const m of fig.marks as { x?: unknown; y?: unknown; text?: unknown }[]) {
      const inFrame = (n: unknown) => typeof n === 'number' && n >= 0 && n <= 100;
      if (!inFrame(m.x) || !inFrame(m.y) || !isText(m.text, 200)) return 'has a mark that is off the picture, or says nothing';
    }
  }
  return null;
}

/** What is wrong with one block, or null. The renderer shows a block only when this is null. */
export function blockProblem(block: unknown, ctx: Context): string | null {
  const b = block as Record<string, unknown> & { t?: unknown };
  if (!b || typeof b !== 'object' || typeof b.t !== 'string') return 'is not a block';
  // Only names the registry itself holds. `in` would also accept what every object inherits,
  // like "constructor", and such a block would pass here and then render as nothing.
  if (!Object.hasOwn(REGISTRY, b.t)) return `is a kind of block idk does not have (“${b.t.slice(0, 24)}”)`;
  // Code is shown character for character and never read for marks, so it may hold anything.
  const all = b.t === 'code' ? strings({ lang: b.lang, label: b.label }) : strings(b);
  if (all.some((s) => s.length > LIMITS.text)) return 'has text that is too long';
  if (all.some((s) => MARKUP.test(s))) return 'contains markup. Articles are text, and markup is never run';
  for (const s of all) {
    for (const token of parseInline(s)) {
      if (token.k === 'link' && !safeHref(token.href)) return `links somewhere that is not approved (“${token.href.slice(0, 40)}”)`;
      if (token.k === 'cite' && !ctx.sources[token.n - 1]) return `cites source ${token.n}, which this article does not have`;
    }
  }
  const items = (key = 'items') => b[key];
  const each = (v: unknown, ok: (x: Record<string, unknown>) => boolean) => isList(v) && (v as Record<string, unknown>[]).every((x) => x && typeof x === 'object' && ok(x));
  const item = (x: unknown) => isText(x) || (!!x && typeof x === 'object' && isText((x as { text?: unknown }).text) && isList((x as { items?: unknown }).items) && ((x as { items: unknown[] }).items).every((y) => isText(y)));

  switch (b.t as BlockType) {
    case 'h2':
    case 'h3':
    case 'h4':
      return isText(b.text, 120) ? null : 'has no heading text';
    case 'lead':
    case 'p':
    case 'answer':
    case 'note':
      return isText(b.text) ? null : 'is empty';
    case 'callout':
      return isText(b.text) && ['note', 'tip', 'important', 'warning'].includes(b.tone as string) ? null : 'is a callout with no text, or no known tone';
    case 'quote':
      return isText(b.text) && typeof b.source === 'number' && ctx.sources[b.source - 1] ? null : 'quotes a source this article does not have';
    case 'ul':
    case 'ol':
      return isList(items()) && (items() as unknown[]).every(item) ? null : 'is a list with nothing in it, or nested too deep';
    case 'prereqs':
      return isList(items()) && (items() as unknown[]).every((x) => isText(x)) ? null : 'has nothing to prepare';
    case 'checklist':
      return isText(b.id, 80) && isList(items()) && (items() as unknown[]).every((x) => isText(x)) ? null : 'is a checklist with no id, or nothing to tick';
    case 'steps':
      if (!each(items(), (s) => isText(s.title, 160) && (s.text === undefined || isText(s.text)) && (s.tip === undefined || isText(s.tip)))) return 'has a step with no title';
      for (const s of items() as { figure?: unknown }[]) {
        const problem = s.figure === undefined ? null : figureProblem(s.figure);
        if (problem) return problem;
      }
      return null;
    case 'trouble':
      return each(items(), (x) => isText(x.symptom, 200) && isText(x.cause, 400) && isList(x.fix) && (x.fix as unknown[]).every((f) => isText(f)))
        ? null
        : 'has a problem with no cause, or no fix';
    case 'request':
      return isText(b.text, 300) && ['issue', 'feature', 'form', 'email', 'app'].includes(b.kind as string) ? null : 'starts a kind of request that does not exist';
    case 'facts':
      return each(items(), (x) => isText(x.label, 40) && isText(x.value, 80)) && (items() as unknown[]).length <= LIMITS.facts ? null : 'has more than four facts, or an empty one';
    case 'table': {
      const head = b.head;
      const rows = b.rows;
      if (!isList(head, LIMITS.columns) || !(head as unknown[]).every((h) => isText(h, 80))) return 'is a table with no headings, or too many columns';
      if (!isList(rows, 60)) return 'is a table with no rows';
      return (rows as unknown[]).every((r) => Array.isArray(r) && r.length === (head as unknown[]).length && r.every((c) => typeof c === 'string' && c.length <= 400))
        ? null
        : 'has a row that does not match its headings';
    }
    case 'compare': {
      const options = b.options;
      if (!isList(options, 4) || (options as unknown[]).length < 2 || !(options as unknown[]).every((o) => isText(o, 60))) return 'compares fewer than two things, or more than four';
      const n = (options as unknown[]).length;
      if (b.pick !== undefined && !(typeof b.pick === 'number' && b.pick >= 0 && b.pick < n)) return 'marks a choice that is not there';
      return each(b.rows, (r) => isText(r.label, 60) && Array.isArray(r.values) && r.values.length === n && r.values.every((v) => isText(v, 200)))
        ? null
        : 'has a row that does not match its options';
    }
    case 'defs':
      return each(items(), (x) => isText(x.term, 80) && isText(x.text)) ? null : 'has a term with no meaning';
    case 'faq':
      return each(items(), (x) => isText(x.q, 200) && isText(x.a)) ? null : 'has a question with no answer';
    case 'timeline':
      return each(items(), (x) => isText(x.when, 60) && isText(x.title, 120) && (x.text === undefined || isText(x.text))) ? null : 'has a moment with no time, or no title';
    case 'campus':
      return isText(b.standard) && each(b.campuses, (c) => isText(c.name, 60) && isText(c.text)) ? null : 'has no central standard, or an empty campus';
    case 'code':
      return typeof b.text === 'string' && b.text.length > 0 && b.text.length <= LIMITS.text && isText(b.lang, 20) ? null : 'is an empty code block';
    case 'params':
      return each(items(), (x) => isText(x.name, 80) && isText(x.type, 40) && isText(x.text)) ? null : 'has a field with no name, type, or meaning';
    case 'figure':
      return figureProblem(b);
    case 'gallery': {
      if (!isList(items(), 8)) return 'is an empty gallery';
      for (const f of items() as unknown[]) {
        const problem = figureProblem(f);
        if (problem) return problem;
      }
      return null;
    }
    case 'links':
      return each(items(), (x) => isText(x.label, 120) && typeof x.href === 'string' && safeHref(x.href) !== null) ? null : 'links somewhere that is not approved';
    case 'downloads':
      return each(items(), (x) => isAssetId(x.asset) && isText(x.name, 120) && isText(x.format, 8))
        ? null
        : 'offers a file that is not approved';
    default:
      // A kind added to the registry without a rule here is refused, not waved through.
      return 'is a kind of block idk has no rule for yet';
  }
}

/**
 * Checks a whole article before it is published. Publishing is refused when this returns
 * anything. The renderer checks each block again on the way out, because the store is not the
 * boundary: a block that got past one check still cannot get past the other.
 */
export function validateArticle(blocks: unknown, ctx: Context): Issue[] {
  if (!Array.isArray(blocks)) return [{ index: -1, type: 'article', problem: 'is not a list of blocks' }];
  const issues: Issue[] = [];
  if (blocks.length > LIMITS.blocks) issues.push({ index: -1, type: 'article', problem: 'is too long for one article' });
  const typeOf = (b: unknown) => String((b as { t?: unknown })?.t ?? 'unknown');
  blocks.forEach((b, index) => {
    const problem = blockProblem(b, ctx);
    if (problem) issues.push({ index, type: typeOf(b), problem });
  });
  const count = (t: string) => blocks.filter((b) => typeOf(b) === t).length;
  if (count('lead') > 1) issues.push({ index: -1, type: 'lead', problem: 'appears more than once' });
  if (count('answer') > 1) issues.push({ index: -1, type: 'answer', problem: 'appears more than once' });
  // Headings step down one level at a time, so the outline a screen reader hears is true.
  let level = 1;
  blocks.forEach((b, index) => {
    const t = typeOf(b);
    if (t !== 'h2' && t !== 'h3' && t !== 'h4') return;
    const next = Number(t[1]);
    if (next > level + 1) issues.push({ index, type: t, problem: 'skips a heading level' });
    level = next;
  });
  const lists = blocks.filter((b) => typeOf(b) === 'checklist').map((b) => (b as { id?: string }).id);
  if (new Set(lists).size !== lists.length) issues.push({ index: -1, type: 'checklist', problem: 'shares an id with another checklist' });
  return issues;
}

// ---------- Plain text, for writers, diffs and search ----------

/** Every sentence a block says, flattened. Used for the plain "what would change" view. */
export function linesOf(b: Block): string[] {
  const c = plain;
  const li = (items: Item[], mark: (n: number) => string) =>
    items.flatMap((it, n) => (typeof it === 'string' ? [`${mark(n)} ${c(it)}`] : [`${mark(n)} ${c(it.text)}`, ...it.items.map((x) => `   - ${c(x)}`)]));
  switch (b.t) {
    case 'h2':
      return [`Section: ${b.text}`];
    case 'h3':
    case 'h4':
      return [`Heading: ${b.text}`];
    case 'lead':
    case 'p':
      return [c(b.text)];
    case 'answer':
      return [`Short answer: ${c(b.text)}`];
    case 'note':
      return [`Note: ${c(b.text)}`];
    case 'callout':
      return [`${b.tone[0]!.toUpperCase()}${b.tone.slice(1)}: ${b.title ? `${b.title}. ` : ''}${c(b.text)}`];
    case 'quote':
      return [`Quote from source ${b.source}: ${c(b.text)}`];
    case 'ul':
      return li(b.items, () => '•');
    case 'ol':
      return li(b.items, (n) => `${n + 1}.`);
    case 'prereqs':
      return b.items.map((i) => `Before you start: ${c(i)}`);
    case 'checklist':
      return b.items.map((i) => `[ ] ${c(i)}`);
    case 'steps':
      return b.items.flatMap((s, n) => [
        `Step ${n + 1}: ${s.title}`,
        ...(s.text ? [`   ${c(s.text)}`] : []),
        ...(s.figure ? [`   Picture: ${s.figure.alt}`] : []),
        ...(s.tip ? [`   Tip: ${c(s.tip)}`] : []),
      ]);
    case 'trouble':
      return b.items.flatMap((x) => [`You see: ${x.symptom}`, `   Usually: ${c(x.cause)}`, ...x.fix.map((f, n) => `   Try ${n + 1}: ${c(f)}`)]);
    case 'request':
      return [`Start a request (${b.kind}): ${c(b.text)}`];
    case 'facts':
      return b.items.map((f) => `${f.label}: ${f.value}`);
    case 'table':
      return [...(b.caption ? [`Table: ${b.caption}`] : []), ...[b.head, ...b.rows].map((r) => r.join(' | '))];
    case 'compare':
      return [`Compared: ${b.options.join(' | ')}`, ...b.rows.map((r) => `${r.label}: ${r.values.join(' | ')}`)];
    case 'defs':
      return b.items.map((d) => `${d.term}: ${c(d.text)}`);
    case 'faq':
      return b.items.flatMap((f) => [`Q: ${f.q}`, `A: ${c(f.a)}`]);
    case 'timeline':
      return b.items.map((t) => `${t.when}: ${t.title}${t.text ? `. ${c(t.text)}` : ''}`);
    case 'campus':
      return [`Central standard: ${c(b.standard)}`, ...b.campuses.map((x) => `${x.name}: ${c(x.text)}`)];
    case 'code':
      return [`Code (${b.lang}): ${b.text}`];
    case 'params':
      return b.items.map((p) => `Field ${p.name} (${p.type}${p.required ? ', required' : ''}): ${c(p.text)}`);
    case 'figure':
      return [`Picture: ${b.alt}`, ...(b.marks ?? []).map((m, n) => `   ${n + 1}. ${m.text}`)];
    case 'gallery':
      return b.items.map((f) => `Picture: ${f.alt}`);
    case 'links':
      return b.items.map((l) => `Link: ${l.label}`);
    case 'downloads':
      return b.items.map((d) => `File: ${d.name} (${d.format})`);
  }
}

/** The blocks a writer can type as plain text. Everything else is a component, kept whole. */
const TYPED: BlockType[] = ['h2', 'h3', 'h4', 'p', 'ul', 'ol', 'note', 'table'];
const flat = (items: (string | { text: string; items: string[] })[]) => items.every((i) => typeof i === 'string');
// A list with nested items, and a table with a caption or a bar inside a cell, cannot be written
// in the plain syntax without losing something, so they are kept whole like any other component.
const typed = (b: Block) =>
  TYPED.includes(b.t) &&
  !((b.t === 'ul' || b.t === 'ol') && !flat(b.items)) &&
  !(b.t === 'table' && (b.caption !== undefined || [b.head, ...b.rows].some((r) => r.some((c) => c.includes('|')))));
const HOLDER = /^\{\{\s*([a-z0-9 ]+?)\s*#(\d+)\s*\}\}$/i;

/**
 * Blocks to the plain text a writer edits, and back. A component a writer cannot type shows as
 * one line in double curly brackets. It can be moved or deleted, and it comes back exactly as it
 * was: a writer's text box never rewrites a component.
 */
export function toText(blocks: Block[]): string {
  return blocks
    .map((b, n) => {
      if (!typed(b)) return `{{ ${REGISTRY[b.t].name.toLowerCase()} #${n + 1} }}`;
      switch (b.t) {
        case 'h2':
          return `## ${b.text}`;
        case 'h3':
          return `### ${b.text}`;
        case 'h4':
          return `#### ${b.text}`;
        case 'ul':
          return b.items.map((i) => `- ${i as string}`).join('\n');
        case 'ol':
          return b.items.map((i, k) => `${k + 1}. ${i as string}`).join('\n');
        case 'note':
          return `> ${b.text}`;
        case 'table':
          return [b.head, ...b.rows].map((r) => `| ${r.join(' | ')} |`).join('\n');
        default:
          return (b as { text: string }).text;
      }
    })
    .join('\n\n');
}

export function fromText(text: string, kept: Block[] = []): Block[] {
  return text
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    // A heading is one line. Text typed on the line under it is the next block, not part of the
    // heading: kept in the heading it would publish as one long heading, or be refused as one.
    .flatMap((chunk) => {
      const [first = '', ...rest] = chunk.split('\n');
      return /^#{2,4} /.test(first) && rest.some((l) => l.trim()) ? [first.trim(), rest.join('\n').trim()] : [chunk];
    })
    .map((chunk): Block => {
      const lines = chunk.split('\n').map((l) => l.trim());
      const holder = HOLDER.exec(chunk);
      const original = holder ? kept[Number(holder[2]) - 1] : undefined;
      if (original && !typed(original)) return original;
      // A heading comes back exactly as it was written. Saving a correction to one paragraph must
      // not reword a heading somewhere else. The page adds a section heading's closing period itself.
      if (chunk.startsWith('#### ')) return { t: 'h4', text: chunk.slice(5) };
      if (chunk.startsWith('### ')) return { t: 'h3', text: chunk.slice(4) };
      if (chunk.startsWith('## ')) return { t: 'h2', text: chunk.slice(3) };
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
  return [`Title: ${title}`, `Summary: ${summary}`, ...blocks.flatMap(linesOf)].join('\n');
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
