// A file the service would refuse on every try is refused in the browser, and not offered "try again".
import { describe, expect, it } from 'vitest';
import { refusal } from '../src/services/attachments';

describe('a file that can never be sent', () => {
  it('is refused before it is uploaded', () => {
    expect(refusal({ name: 'empty.txt', size: 0, type: 'text/plain' })).toBe('This file is empty.');
    expect(refusal({ name: `${'a'.repeat(252)}.txt`, size: 10, type: 'text/plain' })).toMatch(/name/);
    expect(refusal({ name: 'notes.txt', size: 10, type: 'text/plain' })).toBeNull();
  });
});
