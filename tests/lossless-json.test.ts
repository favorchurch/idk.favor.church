import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { identifierToString, parseJsonPreservingLargeIntegers } from '../src/adapters/lossless-json.js';

describe('parseJsonPreservingLargeIntegers', () => {
  it('shows the hazard: plain JSON.parse changes a large ID', () => {
    const rounded = JSON.parse('{"id":9900000000000101}') as { id: number };
    expect(String(rounded.id)).not.toBe('9900000000000101');
  });

  it('keeps every digit of an ID above 2^53', () => {
    const parsed = parseJsonPreservingLargeIntegers('{"id":9900000000000101,"ids":[9007199254741623,7]}');
    expect(parsed).toEqual({ id: '9900000000000101', ids: ['9007199254741623', 7] });
  });

  it('leaves ordinary numbers, decimals and strings alone', () => {
    const parsed = parseJsonPreservingLargeIntegers('{"id":10506312604,"ratio":0.5,"big":1e30,"text":"9900000000000101"}');
    expect(parsed).toEqual({ id: 10506312604, ratio: 0.5, big: 1e30, text: '9900000000000101' });
  });

  it('reads the synthetic webhook example without losing the record ID', () => {
    const text = readFileSync(
      new URL('../examples/provider-event.todo-completed.synthetic.json', import.meta.url),
      'utf8',
    );
    const payload = parseJsonPreservingLargeIntegers(text) as { id: unknown; recording: { id: unknown } };
    expect(identifierToString(payload.id)).toBe('9900000000000001');
    expect(identifierToString(payload.recording.id)).toBe('9900000000000101');
  });

  it('still rejects invalid JSON', () => {
    expect(() => parseJsonPreservingLargeIntegers('{"id":')).toThrow();
  });
});

describe('identifierToString', () => {
  it('accepts exact integers and digit strings', () => {
    expect(identifierToString(10506312604)).toBe('10506312604');
    expect(identifierToString('9900000000000101')).toBe('9900000000000101');
  });

  it('rejects anything that could be a corrupted or forged identifier', () => {
    const tooLargeToBeExact = Number.MAX_SAFE_INTEGER + 2;
    for (const value of [tooLargeToBeExact, -1, 1.5, '12a', '', null, undefined, {}, '1e3']) {
      expect(() => identifierToString(value)).toThrow();
    }
  });
});
