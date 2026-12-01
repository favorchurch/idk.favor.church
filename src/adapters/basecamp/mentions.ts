/**
 * Structured mention extraction for Basecamp rich text.
 *
 * Basecamp stores a real mention as a `bc-attachment` element whose content
 * type is `application/vnd.basecamp.mention`, carrying the mentioned person's
 * global ID. Text that merely looks like a mention ("@Yourself", "@DeptHead",
 * a typed name) is not one.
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

const TAG_NAME = 'bc-attachment';
const PERSON_GID = /gid:\/\/bc3\/Person\/(\d+)/g;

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
 */
function readAttributes(html: string, from: number): { attributes: Map<string, string>; end: number } | null {
  const attributes = new Map<string, string>();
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
      return { attributes, end: index + 1 };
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
      attributes.set(name, '');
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
      attributes.set(name, html.slice(index + 1, close));
      index = close + 1;
    } else {
      const valueStart = index;
      while (index < html.length && !isWhitespace(html[index]) && html[index] !== '>') {
        index += 1;
      }
      attributes.set(name, html.slice(valueStart, index));
    }
  }
  return null;
}

/**
 * Return the people genuinely mentioned in a piece of Basecamp rich text, in
 * order of first appearance, without duplicates.
 */
export function extractStructuredMentions(richText: string): StructuredMention[] {
  const found: string[] = [];
  const lower = richText.toLowerCase();
  const opener = `<${TAG_NAME}`;
  let cursor = 0;

  while (cursor < richText.length) {
    const start = lower.indexOf(opener, cursor);
    if (start === -1) {
      break;
    }
    const afterName = start + opener.length;
    // `<bc-attachment-something>` is a different element.
    if (isNameCharacter(richText[afterName])) {
      cursor = afterName;
      continue;
    }
    const parsed = readAttributes(richText, afterName);
    if (parsed === null) {
      break;
    }
    cursor = parsed.end;

    if (parsed.attributes.get('content-type') !== MENTION_CONTENT_TYPE) {
      continue;
    }
    const content = parsed.attributes.get('content') ?? '';
    const people = new Set<string>();
    for (const match of content.matchAll(PERSON_GID)) {
      const personId = match[1];
      if (personId !== undefined) {
        people.add(personId);
      }
    }
    // Exactly one person, or this is not a mention we can trust.
    if (people.size !== 1) {
      continue;
    }
    const [personId] = [...people];
    if (personId !== undefined && !found.includes(personId)) {
      found.push(personId);
    }
  }

  return found.map((personId) => ({ personId }));
}
