/**
 * JSON parsing that does not corrupt large identifiers.
 *
 * Request systems issue 64-bit integer IDs. JavaScript numbers are exact only
 * up to 2^53, and `JSON.parse` silently rounds anything larger, so an ID can
 * come back pointing at a different record. Basecamp's own webhook examples
 * use IDs above that limit.
 *
 * Every adapter parses inbound payloads with this function and treats IDs as
 * opaque strings from then on. An ID is never routed through a number.
 */

interface ReviverContext {
  readonly source?: string;
}

type SourceAwareReviver = (this: unknown, key: string, value: unknown, context?: ReviverContext) => unknown;

const INTEGER_LITERAL = /^-?\d+$/;

function sourceTextIsAvailable(): boolean {
  let available = false;
  const probe: SourceAwareReviver = (_key, value, context) => {
    available = available || typeof context?.source === 'string';
    return value;
  };
  JSON.parse('1', probe as Parameters<typeof JSON.parse>[1]);
  return available;
}

/**
 * Parse JSON, returning any integer too large to be exact as its original
 * digits in a string. Smaller integers stay numbers.
 *
 * Fails closed on a runtime that cannot expose the source text of a number,
 * rather than returning rounded identifiers.
 */
export function parseJsonPreservingLargeIntegers(text: string): unknown {
  if (!sourceTextIsAvailable()) {
    throw new Error('This runtime cannot parse large integers losslessly. Refusing to parse.');
  }
  const reviver: SourceAwareReviver = (_key, value, context) => {
    if (
      typeof value === 'number' &&
      typeof context?.source === 'string' &&
      INTEGER_LITERAL.test(context.source) &&
      !Number.isSafeInteger(value)
    ) {
      return context.source;
    }
    return value;
  };
  return JSON.parse(text, reviver as Parameters<typeof JSON.parse>[1]) as unknown;
}

/**
 * Turn an identifier from a parsed payload into its string form. Accepts an
 * exact integer or a string of digits and nothing else.
 */
export function identifierToString(value: unknown): string {
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    return value;
  }
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return String(value);
  }
  throw new Error('Expected an identifier: a non-negative integer or a string of digits.');
}
