import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain ES module script with no type declarations
import { acceptsApplied } from '../scripts/migration-checksums.mjs';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const NAME = '0011_capability_grants_proposed.sql';
const EARLIER = 'aa60f2c1cee8e6724845666f8d56836108322b7c9d5167739310635093f5d094';
const current = sha(readFileSync(new URL(`../db/migrations/${NAME}`, import.meta.url), 'utf8'));

describe('applied migration checksums', () => {
  it('accepts a migration whose text is unchanged', () => {
    expect(acceptsApplied('0001_any.sql', 'abc', 'abc')).toBe(true);
  });

  it('refuses a migration whose text changed after it was applied', () => {
    expect(acceptsApplied('0001_any.sql', 'abc', 'def')).toBe(false);
  });

  it('accepts the known earlier text only against the exact current text that replaced it', () => {
    expect(acceptsApplied(NAME, EARLIER, current)).toBe(true);
    expect(acceptsApplied(NAME, EARLIER, sha('a later, different edit'))).toBe(false);
    expect(acceptsApplied(NAME, 'some other checksum', current)).toBe(false);
  });
});
