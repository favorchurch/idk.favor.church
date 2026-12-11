// @vitest-environment node
// The production build carries none of the fake API, its synthetic people, the design stage, the
// prototype's controls, scripted replies or simulated receipts. Built here into a temporary folder
// and searched, so this test does not depend on a build having run first.
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = mkdtempSync(join(tmpdir(), 'idk-web-build-'));
afterAll(() => rmSync(out, { recursive: true, force: true }));

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));

describe('the production build', () => {
  it('contains no development fake, persona switch, design stage or prototype control', async () => {
    // Vitest runs with NODE_ENV=test, which Vite reads as "development". A real build does not.
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await build({ root, logLevel: 'silent', mode: 'production', build: { outDir: out, emptyOutDir: true } });
    } finally {
      process.env.NODE_ENV = env;
    }
    const js = walk(out)
      .filter((f) => /\.(js|html)$/.test(f))
      .map((f) => readFileSync(f, 'utf8'))
      .join('\n');
    expect(js.length).toBeGreaterThan(10_000);
    for (const marker of ['createFakeApi', 'installFakeApi', 'Sam Sample', 'SYNTHETIC', 'scripted demo', 'Viewing as', 'Reset sample data', 'design stage', 'Prototype controls', 'development stand-in']) {
      expect(js, marker).not.toContain(marker);
    }
    // The client does talk to the real routes.
    expect(js).toContain('/v1/conversations');
    expect(js).toContain('/v1/b3/activity');
    // Astra's B3 files ship byte-identical, loaded as same-origin modules.
    const pet = readFileSync(join(out, 'b3', 'pet.js'));
    const original = readFileSync(join(root, 'public', 'b3', 'pet.js'));
    expect(pet.equals(original)).toBe(true);
  }, 60_000);
});
