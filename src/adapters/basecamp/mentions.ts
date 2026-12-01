/**
 * Structured mention extraction for Basecamp rich text.
 *
 * Basecamp stores a real mention as a `bc-attachment` element whose content
 * type is `application/vnd.basecamp.mention`, carrying a signed ID and the
 * mentioned person's global ID. Text that merely looks like a mention
 * ("@Yourself", "@DeptHead", a typed name) is not one.
 *
 * This reads the structure and nothing else. It never matches a display name.
 * Anything it cannot read with certainty is left out, so the failure mode is a
 * missed notification rather than a message to the wrong person.
 *
 * Structure verified against live template bodies on 2026-12-01. Behaviour on
 * real comments is still to be proven on a sandbox project (see the event
 * coverage research ticket).
 */

export const MENTION_CONTENT_TYPE = 'application/vnd.basecamp.mention';

export interface StructuredMention {
  /** Basecamp person ID, as a string. Opaque outside this adapter. */
  readonly personId: string;
}

const MENTION_ELEMENT = 'bc-attachment';
const PERSON_GID = /gid:\/\/bc3\/Person\/(\d+)/g;

/**
 * Elements whose content is text, not markup. Anything that looks like a tag
 * inside one of these is not a tag, so the scanner skips to the element's end.
 */
const TEXT_ONLY_ELEMENTS = new Set([
  'script',
  'style',
  'textarea',
  'title',
  'xmp',
  'iframe',
  'noembed',
  'noframes',
  'plaintext',
]);

function isNameCharacter(character: string | undefined): boolean {
  return character !== undefined && /[A-Za-z0-9_:.-]/.test(character);
}

function isWhitespace(character: string | undefined): boolean {
  return character !== undefined && /\s/.test(character);
}

/**
 * Parse the attributes of a start tag beginning at `from` (just after the tag
 * name). Honours quoted values, so a `>` inside a quoted attribute does not end
 * the tag. Returns null when the tag never closes.
 *
 * When an attribute is repeated, HTML keeps the first. So does this, and it
 * also reports the repeat, because a repeated attribute on a mention is a sign
 * that what Basecamp shows and what a naive reader extracts could differ.
 */
interface ParsedTag {
  /** First occurrence of each attribute, which is the one an HTML parser keeps. */
  readonly attributes: ReadonlyMap<string, string>;
  /** Names that appeared more than once on the tag. */
  readonly duplicated: ReadonlySet<string>;
  readonly end: number;
}

function readAttributes(html: string, from: number): ParsedTag | null {
  const attributes = new Map<string, string>();
  const duplicated = new Set<string>();
  const keepFirst = (name: string, value: string): void => {
    if (attributes.has(name)) {
      duplicated.add(name);
    } else {
      attributes.set(name, value);
    }
  };
  let index = from;

  while (index < html.length) {
    while (isWhitespace(html[index])) {
      index += 1;
    }
    const character = html[index];
    if (character === undefined) {
      return null;
    }
    if (character === '>') {
      return { attributes, duplicated, end: index + 1 };
    }
    if (character === '/') {
      index += 1;
      continue;
    }

    const nameStart = index;
    while (isNameCharacter(html[index])) {
      index += 1;
    }
    if (index === nameStart) {
      // Not a character an attribute name can start with. Skip it rather than loop.
      index += 1;
      continue;
    }
    const name = html.slice(nameStart, index).toLowerCase();

    while (isWhitespace(html[index])) {
      index += 1;
    }
    if (html[index] !== '=') {
      keepFirst(name, '');
      continue;
    }
    index += 1;
    while (isWhitespace(html[index])) {
      index += 1;
    }

    const quote = html[index];
    if (quote === '"' || quote === "'") {
      const close = html.indexOf(quote, index + 1);
      if (close === -1) {
        return null;
      }
      keepFirst(name, html.slice(index + 1, close));
      index = close + 1;
    } else {
      const valueStart = index;
      while (index < html.length && !isWhitespace(html[index]) && html[index] !== '>') {
        index += 1;
      }
      keepFirst(name, html.slice(valueStart, index));
    }
  }
  return null;
}

const IDENTIFYING_ATTRIBUTES = ['content-type', 'content', 'sgid'] as const;

/**
 * Find `</element` at or after `from`, ignoring ASCII case, without building a
 * lowercased copy of the text. `element` comes from a fixed set of plain names.
 */
function indexOfClosingTag(html: string, element: string, from: number): number {
  const pattern = new RegExp(`</${element}`, 'gi');
  pattern.lastIndex = from;
  return pattern.exec(html)?.index ?? -1;
}

/** The single person a mention element names, or null if that is not certain. */
function mentionedPerson(tag: ParsedTag): string | null {
  const { attributes } = tag;
  if (attributes.get('content-type') !== MENTION_CONTENT_TYPE) {
    return null;
  }
  if (IDENTIFYING_ATTRIBUTES.some((name) => tag.duplicated.has(name))) {
    return null;
  }
  // A real mention always carries Basecamp's signed ID for the person.
  if ((attributes.get('sgid') ?? '').trim() === '') {
    return null;
  }
  const people = new Set<string>();
  for (const match of (attributes.get('content') ?? '').matchAll(PERSON_GID)) {
    const personId = match[1];
    if (personId !== undefined) {
      people.add(personId);
    }
  }
  // Exactly one person, or this is not a mention we can trust.
  if (people.size !== 1) {
    return null;
  }
  const [personId] = [...people];
  return personId ?? null;
}

/**
 * Return the people genuinely mentioned in a piece of Basecamp rich text, in
 * order of first appearance, without duplicates.
 *
 * The scanner walks every tag, of any element, to its real end. Markup that
 * appears inside another element's attribute value, inside a comment or inside
 * a text-only element is therefore never read as a tag. If the markup is
 * malformed, scanning stops: what was found so far is returned and nothing is
 * guessed from the remainder.
 */
export function extractStructuredMentions(richText: string): StructuredMention[] {
  const found: string[] = [];
  let cursor = 0;

  while (cursor < richText.length) {
    const open = richText.indexOf('<', cursor);
    if (open === -1) {
      break;
    }

    if (richText.startsWith('<!--', open)) {
      const close = richText.indexOf('-->', open + 4);
      if (close === -1) {
        break;
      }
      cursor = close + 3;
      continue;
    }

    let nameStart = open + 1;
    const isClosingTag = richText[nameStart] === '/';
    if (isClosingTag) {
      nameStart += 1;
    }
    if (!/[A-Za-z]/.test(richText[nameStart] ?? '')) {
      // A stray "<" in text, or a declaration. Not a tag.
      cursor = open + 1;
      continue;
    }
    let nameEnd = nameStart;
    while (isNameCharacter(richText[nameEnd])) {
      nameEnd += 1;
    }
    // Lowercase the name only. Lowercasing the whole text can change its length
    // (some characters lowercase to two), which would shift every later index.
    const element = richText.slice(nameStart, nameEnd).toLowerCase();

    const tag = readAttributes(richText, nameEnd);
    if (tag === null) {
      break;
    }
    cursor = tag.end;

    if (isClosingTag) {
      continue;
    }
    if (TEXT_ONLY_ELEMENTS.has(element)) {
      const closing = indexOfClosingTag(richText, element, cursor);
      if (closing === -1) {
        break;
      }
      cursor = closing;
      continue;
    }
    if (element !== MENTION_ELEMENT) {
      continue;
    }

    const personId = mentionedPerson(tag);
    if (personId !== null && !found.includes(personId)) {
      found.push(personId);
    }
  }

  return found.map((personId) => ({ personId }));
}
