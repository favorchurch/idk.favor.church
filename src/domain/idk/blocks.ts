// The closed article component registry and its one validator (docs/design/content-rendering.md,
// docs/design/article-components.md). An article is data, never markup: a list of typed blocks
// from this registry, with plain text inside and four inline marks. The same `validateBlocks` runs
// when a version is published, where any issue refuses the whole publication, and again when an
// article is read, where an issue hides only that block.
//
// Pure: no I/O, no clock, no globals. The approved link hosts and the approved asset ids are passed
// in, so the server and every client share one definition and one set of rules.
import type { BlockType } from '../../contract/idk.js';

/** Proposed limits from content-rendering.md, rule 7. */
export const LIMITS = Object.freeze({
  blocks: 200,
  text: 4000,
  items: 40,
  columns: 8,
  rows: 60,
  marks: 9,
  facts: 4,
  galleryItems: 8,
  headingText: 120,
  anchor: 80,
  title: 200,
  summary: 400,
});

/** The registry version. A component's shape changes only with a new version (rule 10). */
export const REGISTRY_VERSION = 1;

/** Stable ids: anchors, checklist ids and asset ids share this shape. */
export const ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export interface Issue {
  /** Which block, by position. -1 for the article as a whole. */
  readonly index: number;
  readonly type: string;
  readonly problem: string;
}

export interface ValidationContext {
  /** Approved picture ids the reader of this article may see. */
  readonly images: ReadonlySet<string>;
  /** Approved file ids the reader of this article may see. */
  readonly files: ReadonlySet<string>;
  /** Outside hosts an article may link to (https only). A host also admits its subdomains. */
  readonly linkHosts: readonly string[];
  /** How many numbered sources the article has, for `[^n]` and `quote.source`. */
  readonly sourceCount: number;
}

// ------------------------------------------------------------------ addresses

export type Href = { readonly kind: 'internal'; readonly to: string } |
  { readonly kind: 'external'; readonly to: string; readonly host: string } | null;

/**
 * The one judge of an address in an article. A path on idk, or https on the approved host list
 * with no credentials and no port. Everything else (javascript:, data:, http, protocol-relative,
 * look-alike hosts) is refused.
 */
export function safeHref(raw: string, linkHosts: readonly string[]): Href {
  const href = raw.trim();
  if (href.length === 0 || href.length > 2000) return null;
  if (/^\/(?!\/)[a-z0-9\-._~/#?=&%]*$/i.test(href) && !href.includes('..') && !href.includes('\\')) {
    return { kind: 'internal', to: href };
  }
  if (!/^https:\/\//i.test(href)) return null;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return null;
  const host = url.hostname.toLowerCase();
  const ok = linkHosts.some((allowed) => {
    const h = allowed.toLowerCase();
    return h !== '' && (host === h || host.endsWith(`.${h}`));
  });
  return ok ? { kind: 'external', to: url.toString(), host } : null;
}

// ------------------------------------------------------------------ inline text

export type Token =
  | { readonly k: 'text'; readonly text: string }
  | { readonly k: 'bold'; readonly text: string }
  | { readonly k: 'code'; readonly text: string }
  | { readonly k: 'link'; readonly text: string; readonly href: string }
  | { readonly k: 'cite'; readonly n: number };

const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[\^\d{1,2}\]|\[[^\]\n]+\]\([^)\s]+\))/g;

/** The whole inline grammar: **bold**, `code`, [words](address), [^n]. Nothing else. */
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
      if (link) return { k: 'link', text: link[1] ?? '', href: link[2] ?? '' };
      return { k: 'text', text: part };
    });
}

/** Text with its marks taken off, for search, snippets and plain views. */
export const plain = (text: string): string =>
  parseInline(text)
    .map((t) => (t.k === 'cite' ? '' : t.text))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();

// ------------------------------------------------------------------ helpers

type Obj = Record<string, unknown>;

const MARKUP = /<\/?[a-z!?][^>]*>/i;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown, max: number = LIMITS.text): v is string =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const optText = (v: unknown, max: number = LIMITS.text): boolean => v === undefined || isText(v, max);
const isList = (v: unknown, max: number = LIMITS.items): v is unknown[] =>
  Array.isArray(v) && v.length > 0 && v.length <= max;
const looksLikeAddress = (v: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(v) || v.startsWith('//') || v.includes('/');

/** Own keys only, and only those the type allows. Anything else is refused, not ignored. */
function onlyKeys(value: Obj, allowed: readonly string[]): string | null {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) return `has a field idk does not know (“${key.slice(0, 24)}”)`;
  }
  return null;
}

/** Deeper than any block nests (a list item in a table cell is a few levels). */
const MAX_DEPTH = 16;

/**
 * Every string in a value, wherever it sits, except the block's own type tag. Null when the value
 * nests deeper than any block can: such a value is refused, rather than walked until the stack runs out.
 */
function strings(value: unknown, out: string[] = [], depth = 0): string[] | null {
  if (depth > MAX_DEPTH) return null;
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) {
    for (const v of value) if (strings(v, out, depth + 1) === null) return null;
  } else if (isObj(value)) {
    for (const [k, v] of Object.entries(value)) if (k !== 't' && strings(v, out, depth + 1) === null) return null;
  }
  return out;
}

function assetProblem(raw: unknown, approved: ReadonlySet<string>, what: 'picture' | 'file'): string | null {
  if (typeof raw !== 'string' || raw === '') return `has a ${what} with no id`;
  if (looksLikeAddress(raw)) return `names a ${what} by address. Pictures and files are named by approved id only`;
  if (!ID_PATTERN.test(raw) || raw.length > LIMITS.anchor) return `names a ${what} with an id that is not well formed`;
  if (!approved.has(raw)) return `names a ${what} that is not approved`;
  return null;
}

function figureProblem(value: unknown, ctx: ValidationContext, allowT = false): string | null {
  if (!isObj(value)) return 'has a picture that is not a picture';
  const keys = onlyKeys(value, allowT ? ['t', 'asset', 'alt', 'caption', 'marks'] : ['asset', 'alt', 'caption', 'marks']);
  if (keys) return keys;
  const asset = assetProblem(value.asset, ctx.images, 'picture');
  if (asset) return asset;
  if (!isText(value.alt, 400)) return 'has a picture with no description';
  if (!optText(value.caption, 400)) return 'has a picture caption that is empty or too long';
  if (value.marks !== undefined) {
    if (!Array.isArray(value.marks) || value.marks.length > LIMITS.marks) return 'has too many marks on a picture';
    for (const mark of value.marks) {
      if (!isObj(mark) || onlyKeys(mark, ['x', 'y', 'side', 'text'])) return 'has a mark that is not a mark';
      const inFrame = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100;
      if (!inFrame(mark.x) || !inFrame(mark.y) || !isText(mark.text, 200)) return 'has a mark that is off the picture, or says nothing';
      if (mark.side !== undefined && mark.side !== 'e' && mark.side !== 'w') return 'has a mark on a side that does not exist';
    }
  }
  return null;
}

/** A list item: text, or text with one nested list of text. Two levels is the limit. */
function itemOk(x: unknown): boolean {
  if (isText(x)) return true;
  if (!isObj(x) || onlyKeys(x, ['text', 'items'])) return false;
  return isText(x.text) && isList(x.items) && x.items.every((y) => isText(y));
}

const each = (v: unknown, keys: readonly string[], ok: (x: Obj) => boolean, max: number = LIMITS.items): boolean =>
  isList(v, max) && v.every((x) => isObj(x) && onlyKeys(x, keys) === null && ok(x));

// ------------------------------------------------------------------ the registry

interface Rule {
  readonly name: string;
  readonly keys: readonly string[];
  readonly check: (b: Obj, ctx: ValidationContext) => string | null;
}

const heading = (name: string): Rule => ({
  name,
  keys: ['t', 'text', 'id'],
  check: (b) => {
    if (!isText(b.text, LIMITS.headingText)) return 'has no heading text, or too much';
    if (b.id !== undefined && (typeof b.id !== 'string' || !ID_PATTERN.test(b.id) || b.id.length > LIMITS.anchor)) {
      return 'has a section id that is not well formed';
    }
    return null;
  },
});
const textOnly = (name: string): Rule => ({
  name, keys: ['t', 'text'], check: (b) => (isText(b.text) ? null : 'is empty'),
});
const list = (name: string): Rule => ({
  name, keys: ['t', 'items'],
  check: (b) => (isList(b.items) && b.items.every(itemOk) ? null : 'is a list with nothing in it, or nested too deep'),
});
const REQUEST_KINDS = ['issue', 'feature', 'form', 'email', 'app'];
const TONES = ['note', 'tip', 'important', 'warning'];

/**
 * Every component B3 and writers may use, and nothing else. A Map, so a name is found only if it
 * was put here: "constructor", "__proto__" and other inherited names are never components.
 */
export const REGISTRY: ReadonlyMap<string, Rule> = new Map<BlockType, Rule>([
  // Structure
  ['h2', heading('Section heading')],
  ['h3', heading('Heading')],
  ['h4', heading('Small heading')],
  ['lead', textOnly('Lead')],
  ['p', textOnly('Paragraph')],
  ['ul', list('List')],
  ['ol', list('Numbered list')],
  // Emphasis
  ['answer', textOnly('Short answer')],
  ['note', textOnly('Note')],
  ['callout', {
    name: 'Callout', keys: ['t', 'tone', 'title', 'text'],
    check: (b) => (isText(b.text) && typeof b.tone === 'string' && TONES.includes(b.tone) && optText(b.title, 120)
      ? null : 'is a callout with no text, or no known tone'),
  }],
  ['quote', {
    name: 'Source quote', keys: ['t', 'text', 'source'],
    check: (b, ctx) => (isText(b.text) && Number.isInteger(b.source) && (b.source as number) >= 1 &&
      (b.source as number) <= ctx.sourceCount ? null : 'quotes a source this article does not have'),
  }],
  // Doing
  ['prereqs', {
    name: 'Before you start', keys: ['t', 'title', 'items'],
    check: (b) => (optText(b.title, 120) && isList(b.items) && b.items.every((x) => isText(x)) ? null : 'has nothing to prepare'),
  }],
  ['steps', {
    name: 'Steps', keys: ['t', 'items'],
    check: (b, ctx) => {
      if (!each(b.items, ['title', 'text', 'figure', 'tip'], (s) => isText(s.title, 160) && optText(s.text) && optText(s.tip))) {
        return 'has a step with no title';
      }
      for (const step of b.items as Obj[]) {
        const problem = step.figure === undefined ? null : figureProblem(step.figure, ctx);
        if (problem) return problem;
      }
      return null;
    },
  }],
  ['checklist', {
    name: 'Checklist', keys: ['t', 'id', 'title', 'items'],
    check: (b) => (typeof b.id === 'string' && ID_PATTERN.test(b.id) && b.id.length <= LIMITS.anchor && optText(b.title, 120) &&
      isList(b.items) && b.items.every((x) => isText(x)) ? null : 'is a checklist with no well-formed id, or nothing to tick'),
  }],
  ['trouble', {
    name: 'Troubleshooting', keys: ['t', 'items'],
    check: (b) => (each(b.items, ['symptom', 'cause', 'fix'], (x) => isText(x.symptom, 200) && isText(x.cause, 400) &&
      isList(x.fix) && x.fix.every((f) => isText(f))) ? null : 'has a problem with no cause, or no fix'),
  }],
  ['request', {
    name: 'Start a request', keys: ['t', 'kind', 'text'],
    check: (b) => (isText(b.text, 300) && typeof b.kind === 'string' && REQUEST_KINDS.includes(b.kind)
      ? null : 'starts a kind of request that does not exist'),
  }],
  // Reference
  ['facts', {
    name: 'Key facts', keys: ['t', 'items'],
    check: (b) => (each(b.items, ['label', 'value'], (x) => isText(x.label, 40) && isText(x.value, 80), LIMITS.facts)
      ? null : 'has more than four facts, or an empty one'),
  }],
  ['table', {
    name: 'Table', keys: ['t', 'caption', 'head', 'rows'],
    check: (b) => {
      if (!optText(b.caption, 200)) return 'has a caption that is empty or too long';
      if (!isList(b.head, LIMITS.columns) || !b.head.every((h) => isText(h, 80))) return 'is a table with no headings, or too many columns';
      if (!isList(b.rows, LIMITS.rows)) return 'is a table with no rows, or too many';
      const width = b.head.length;
      return b.rows.every((r) => Array.isArray(r) && r.length === width && r.every((c) => typeof c === 'string' && c.length <= 400))
        ? null : 'has a row that does not match its headings';
    },
  }],
  ['compare', {
    name: 'Comparison', keys: ['t', 'caption', 'options', 'rows', 'pick'],
    check: (b) => {
      if (!optText(b.caption, 200)) return 'has a caption that is empty or too long';
      if (!isList(b.options, 4) || b.options.length < 2 || !b.options.every((o) => isText(o, 60))) return 'compares fewer than two things, or more than four';
      const n = b.options.length;
      if (b.pick !== undefined && !(Number.isInteger(b.pick) && (b.pick as number) >= 0 && (b.pick as number) < n)) return 'marks a choice that is not there';
      return each(b.rows, ['label', 'values'], (r) => isText(r.label, 60) && Array.isArray(r.values) && r.values.length === n &&
        r.values.every((v) => isText(v, 200))) ? null : 'has a row that does not match its options';
    },
  }],
  ['defs', {
    name: 'Definitions', keys: ['t', 'items'],
    check: (b) => (each(b.items, ['term', 'text'], (x) => isText(x.term, 80) && isText(x.text)) ? null : 'has a term with no meaning'),
  }],
  ['faq', {
    name: 'Questions and answers', keys: ['t', 'items'],
    check: (b) => (each(b.items, ['q', 'a'], (x) => isText(x.q, 200) && isText(x.a)) ? null : 'has a question with no answer'),
  }],
  ['timeline', {
    name: 'Timeline', keys: ['t', 'items'],
    check: (b) => (each(b.items, ['when', 'title', 'text'], (x) => isText(x.when, 60) && isText(x.title, 120) && optText(x.text))
      ? null : 'has a moment with no time, or no title'),
  }],
  ['campus', {
    name: 'Campus guidance', keys: ['t', 'standard', 'campuses'],
    check: (b) => (isText(b.standard) && each(b.campuses, ['name', 'text'], (c) => isText(c.name, 60) && isText(c.text))
      ? null : 'has no central standard, or an empty campus'),
  }],
  // Technical
  ['code', {
    name: 'Code', keys: ['t', 'lang', 'label', 'text'],
    check: (b) => (typeof b.text === 'string' && b.text.length > 0 && b.text.length <= LIMITS.text && isText(b.lang, 20) &&
      optText(b.label, 120) ? null : 'is an empty code block'),
  }],
  ['params', {
    name: 'Fields', keys: ['t', 'items'],
    check: (b) => (each(b.items, ['name', 'type', 'required', 'text'], (x) => isText(x.name, 80) && isText(x.type, 40) &&
      isText(x.text) && (x.required === undefined || typeof x.required === 'boolean'))
      ? null : 'has a field with no name, type, or meaning'),
  }],
  // Pictures and files
  ['figure', { name: 'Picture', keys: ['t', 'asset', 'alt', 'caption', 'marks'], check: (b, ctx) => figureProblem(b, ctx, true) }],
  ['gallery', {
    name: 'Gallery', keys: ['t', 'items'],
    check: (b, ctx) => {
      if (!isList(b.items, LIMITS.galleryItems)) return 'is an empty gallery, or too long';
      for (const figure of b.items) {
        const problem = figureProblem(figure, ctx);
        if (problem) return problem;
      }
      return null;
    },
  }],
  ['links', {
    name: 'Links', keys: ['t', 'title', 'items'],
    check: (b, ctx) => (optText(b.title, 120) && each(b.items, ['label', 'href', 'note'], (x) => isText(x.label, 120) &&
      typeof x.href === 'string' && safeHref(x.href, ctx.linkHosts) !== null && optText(x.note, 200))
      ? null : 'links somewhere that is not approved'),
  }],
  ['downloads', {
    name: 'Downloads', keys: ['t', 'items'],
    check: (b, ctx) => {
      if (!each(b.items, ['asset', 'name', 'format', 'size', 'note'], (x) => isText(x.name, 120) && isText(x.format, 8) &&
        typeof x.size === 'number' && Number.isInteger(x.size) && x.size >= 0 && optText(x.note, 200))) {
        return 'offers a file with no name, format or size';
      }
      for (const item of b.items as Obj[]) {
        const problem = assetProblem(item.asset, ctx.files, 'file');
        if (problem) return problem;
      }
      return null;
    },
  }],
]);

// The contract's Block union, spelled out so the compiler fails if a type is added there and not
// here, and the module refuses to load if one of them has no rule.
const EVERY_TYPE: Record<BlockType, true> = {
  h2: true, h3: true, h4: true, lead: true, p: true, ul: true, ol: true, answer: true, note: true, callout: true,
  quote: true, prereqs: true, steps: true, checklist: true, trouble: true, request: true, facts: true, table: true,
  compare: true, defs: true, faq: true, timeline: true, campus: true, code: true, params: true, figure: true,
  gallery: true, links: true, downloads: true,
};
for (const t of Object.keys(EVERY_TYPE)) {
  if (!REGISTRY.has(t)) throw new Error(`The block registry has no rule for ${t}.`);
}
if (REGISTRY.size !== Object.keys(EVERY_TYPE).length) throw new Error('The block registry has a rule for a type the contract does not have.');

export const BLOCK_TYPES: readonly string[] = [...REGISTRY.keys()];

/** What is wrong with one block, or null. A reader is shown a block only when this is null. */
export function blockProblem(block: unknown, ctx: ValidationContext): string | null {
  if (!isObj(block) || typeof block.t !== 'string') return 'is not a block';
  const rule = REGISTRY.get(block.t);
  if (rule === undefined) return `is a kind of block idk does not have (“${block.t.slice(0, 24)}”)`;
  const keys = onlyKeys(block, rule.keys);
  if (keys) return keys;
  // Code is shown character for character and never read for marks, so its text may hold anything.
  const all = block.t === 'code' ? strings({ lang: block.lang, label: block.label }) : strings(block);
  if (all === null) return 'nests deeper than any block can';
  if (all.some((s) => s.length > LIMITS.text)) return 'has text that is too long';
  if (all.some((s) => CONTROL.test(s))) return 'has a control character in its text';
  if (all.some((s) => MARKUP.test(s))) return 'contains markup. Articles are text, and markup is never run';
  for (const s of all) {
    for (const token of parseInline(s)) {
      if (token.k === 'link' && safeHref(token.href, ctx.linkHosts) === null) {
        return `links somewhere that is not approved (“${token.href.slice(0, 40)}”)`;
      }
      if (token.k === 'cite' && (token.n < 1 || token.n > ctx.sourceCount)) {
        return `cites source ${token.n}, which this article does not have`;
      }
    }
  }
  return rule.check(block, ctx);
}

const typeOf = (b: unknown): string => (isObj(b) && typeof b.t === 'string' ? b.t.slice(0, 24) : 'unknown');

/**
 * Checks a whole article. Publishing is refused when this returns anything. The same function
 * runs on the way out, block by block, because the store is not the boundary.
 */
export function validateBlocks(blocks: unknown, ctx: ValidationContext): Issue[] {
  if (!Array.isArray(blocks)) return [{ index: -1, type: 'article', problem: 'is not a list of blocks' }];
  const issues: Issue[] = [];
  if (blocks.length === 0) issues.push({ index: -1, type: 'article', problem: 'has nothing in it' });
  if (blocks.length > LIMITS.blocks) {
    return [{ index: -1, type: 'article', problem: 'is too long for one article' }];
  }
  blocks.forEach((b, index) => {
    const problem = blockProblem(b, ctx);
    if (problem) issues.push({ index, type: typeOf(b), problem });
  });
  const count = (t: string) => blocks.filter((b) => typeOf(b) === t).length;
  if (count('lead') > 1) issues.push({ index: -1, type: 'lead', problem: 'appears more than once' });
  if (count('answer') > 1) issues.push({ index: -1, type: 'answer', problem: 'appears more than once' });
  // Headings step down one level at a time, so the outline a screen reader hears is true.
  let level = 1;
  const anchors = new Set<string>();
  blocks.forEach((b, index) => {
    const t = typeOf(b);
    if (t !== 'h2' && t !== 'h3' && t !== 'h4') return;
    const next = Number(t[1]);
    if (next > level + 1) issues.push({ index, type: t, problem: 'skips a heading level' });
    level = next;
    const id = (b as Obj).id;
    if (typeof id === 'string') {
      if (anchors.has(id)) issues.push({ index, type: t, problem: 'shares a section id with another heading' });
      anchors.add(id);
    }
  });
  const lists = blocks.filter((b) => typeOf(b) === 'checklist').map((b) => (b as Obj).id);
  if (new Set(lists).size !== lists.length) issues.push({ index: -1, type: 'checklist', problem: 'shares an id with another checklist' });
  return issues;
}

/** An issue in words a writer can act on. */
export const describeIssue = (issue: Issue): string =>
  issue.index < 0 ? `The article ${issue.problem}.` : `Block ${issue.index + 1} (${issue.type}) ${issue.problem}.`;

/** Plain text that is not part of a block: titles and summaries. One line, no markup. */
export function plainFieldProblem(value: unknown, what: string, max: number): string | null {
  if (!isText(value, max)) return `The ${what} is empty or longer than ${max} characters.`;
  if (CONTROL.test(value) || /\n/.test(value)) return `The ${what} must be one line of text.`;
  if (MARKUP.test(value)) return `The ${what} contains markup. It must be text.`;
  return null;
}

// ------------------------------------------------------------------ anchors

/** A section id from heading text: lowercase words joined by hyphens. */
export function slugify(text: string): string {
  const slug = plain(text)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return slug === '' ? 'section' : slug;
}

export interface Anchor {
  readonly id: string;
  readonly level: 2 | 3 | 4;
  readonly text: string;
}

/**
 * Gives every heading a stable id. An id the writer or B3 already gave is kept, so a reworded
 * heading keeps its links. A heading without one gets one from its words, made unique.
 */
/**
 * Ids the article page gives its own parts (its sources, history, "was this useful?" and so on). A
 * heading given one of these would take the page's links, so a new heading never gets one. The web
 * client keeps the same list.
 */
export const PAGE_ANCHORS: readonly string[] = ['changes', 'useful', 'src', 'toc', 'rel', 'shelf'];

export function withHeadingIds(blocks: readonly unknown[]): unknown[] {
  const taken = new Set<string>(PAGE_ANCHORS);
  for (const b of blocks) {
    if (isObj(b) && (b.t === 'h2' || b.t === 'h3' || b.t === 'h4') && typeof b.id === 'string') taken.add(b.id);
  }
  return blocks.map((b) => {
    if (!isObj(b) || (b.t !== 'h2' && b.t !== 'h3' && b.t !== 'h4') || typeof b.id === 'string') return b;
    const base = slugify(typeof b.text === 'string' ? b.text : '');
    let id = base;
    for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
    taken.add(id);
    return { ...b, id };
  });
}

/** The headings of an article, in order, with their ids. */
export function anchorsOf(blocks: readonly unknown[]): Anchor[] {
  const out: Anchor[] = [];
  for (const b of blocks) {
    if (isObj(b) && (b.t === 'h2' || b.t === 'h3' || b.t === 'h4') && typeof b.id === 'string' && typeof b.text === 'string') {
      out.push({ id: b.id, level: Number(b.t[1]) as 2 | 3 | 4, text: plain(b.text) });
    }
  }
  return out;
}

/**
 * Old anchor to new anchor, for headings whose id changed between two versions. A heading is
 * matched by its position among headings of the same level; one that is gone leaves no alias.
 */
export function movedAnchors(before: readonly Anchor[], after: readonly Anchor[]): Map<string, string> {
  const now = new Set(after.map((a) => a.id));
  const moved = new Map<string, string>();
  for (const level of [2, 3, 4] as const) {
    const was = before.filter((a) => a.level === level);
    const is = after.filter((a) => a.level === level);
    was.forEach((old, i) => {
      const next = is[i];
      if (!now.has(old.id) && next !== undefined && !before.some((a) => a.id === next.id)) moved.set(old.id, next.id);
    });
  }
  return moved;
}

// ------------------------------------------------------------------ what a block references

/** Asset ids a set of blocks names, by kind. Used to look up approvals before validating. */
export function assetsNamed(blocks: readonly unknown[]): { images: Set<string>; files: Set<string> } {
  const images = new Set<string>();
  const files = new Set<string>();
  const fig = (f: unknown) => {
    if (isObj(f) && typeof f.asset === 'string') images.add(f.asset);
  };
  for (const b of blocks) {
    if (!isObj(b)) continue;
    if (b.t === 'figure') fig(b);
    if (b.t === 'gallery' && Array.isArray(b.items)) b.items.forEach(fig);
    if (b.t === 'steps' && Array.isArray(b.items)) for (const s of b.items) if (isObj(s)) fig(s.figure);
    if (b.t === 'downloads' && Array.isArray(b.items)) {
      for (const d of b.items) if (isObj(d) && typeof d.asset === 'string') files.add(d.asset);
    }
  }
  return { images, files };
}

/** The checklist with this id, if the blocks have one. */
export function checklistOf(blocks: readonly unknown[], id: string): { items: number } | null {
  for (const b of blocks) {
    if (isObj(b) && b.t === 'checklist' && b.id === id && Array.isArray(b.items)) return { items: b.items.length };
  }
  return null;
}

// ------------------------------------------------------------------ plain text, for search

function itemLines(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  return items.flatMap((it) => (typeof it === 'string' ? [plain(it)]
    : isObj(it) ? [plain(String(it.text ?? '')), ...itemLines(it.items)] : []));
}

/** Every sentence an article says, without marks. What search indexes and snippets come from. */
export function plainText(blocks: readonly unknown[]): string {
  const lines: string[] = [];
  const add = (...values: unknown[]) => {
    for (const v of values) if (typeof v === 'string' && v.trim() !== '') lines.push(plain(v));
  };
  for (const b of blocks) {
    if (!isObj(b)) continue;
    switch (b.t) {
      case 'ul': case 'ol': case 'prereqs': case 'checklist':
        add(b.title);
        lines.push(...itemLines(b.items));
        break;
      case 'steps':
        for (const s of Array.isArray(b.items) ? b.items : []) if (isObj(s)) add(s.title, s.text, s.tip, isObj(s.figure) ? s.figure.alt : undefined);
        break;
      case 'trouble':
        for (const x of Array.isArray(b.items) ? b.items : []) if (isObj(x)) { add(x.symptom, x.cause); lines.push(...itemLines(x.fix)); }
        break;
      case 'facts':
        for (const x of Array.isArray(b.items) ? b.items : []) if (isObj(x)) add(`${String(x.label)}: ${String(x.value)}`);
        break;
      case 'table':
        add(b.caption);
        for (const r of [b.head, ...(Array.isArray(b.rows) ? b.rows : [])]) if (Array.isArray(r)) add(r.join(' '));
        break;
      case 'compare':
        add(b.caption, Array.isArray(b.options) ? b.options.join(' ') : undefined);
        for (const r of Array.isArray(b.rows) ? b.rows : []) if (isObj(r)) add(r.label, Array.isArray(r.values) ? r.values.join(' ') : undefined);
        break;
      case 'defs':
        for (const x of Array.isArray(b.items) ? b.items : []) if (isObj(x)) add(x.term, x.text);
        break;
      case 'faq':
        for (const x of Array.isArray(b.items) ? b.items : []) if (isObj(x)) add(x.q, x.a);
        break;
      case 'timeline':
        for (const x of Array.isArray(b.items) ? b.items : []) if (isObj(x)) add(x.when, x.title, x.text);
        break;
      case 'campus':
        add(b.standard);
        for (const x of Array.isArray(b.campuses) ? b.campuses : []) if (isObj(x)) add(x.name, x.text);
        break;
      case 'params':
        for (const x of Array.isArray(b.items) ? b.items : []) if (isObj(x)) add(x.name, x.text);
        break;
      case 'figure':
        add(b.alt, b.caption);
        break;
      case 'gallery':
        for (const f of Array.isArray(b.items) ? b.items : []) if (isObj(f)) add(f.alt, f.caption);
        break;
      case 'links':
        add(b.title);
        for (const x of Array.isArray(b.items) ? b.items : []) if (isObj(x)) add(x.label, x.note);
        break;
      case 'downloads':
        for (const x of Array.isArray(b.items) ? b.items : []) if (isObj(x)) add(x.name, x.note);
        break;
      case 'code':
        add(b.label);
        break;
      default:
        add(b.title, b.text);
    }
  }
  return lines.join('\n');
}
