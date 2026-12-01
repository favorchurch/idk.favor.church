import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path: string): string => readFileSync(`${root}${path}`, 'utf8');

describe('what a deployment can serve', () => {
  it('serves static files only from public/, never from the repository root', () => {
    const config = JSON.parse(read('vercel.json')) as { outputDirectory?: string };
    // Without an output directory the host serves the repository root, which
    // would publish staff-only documents and source at the deployment URL.
    expect(config.outputDirectory).toBe('public');
  });

  it('keeps public/ to a robots file that asks crawlers to stay out', () => {
    expect(readdirSync(`${root}public`)).toEqual(['robots.txt']);
    expect(read('public/robots.txt')).toContain('Disallow: /');
  });

  it('does not upload documents, fixtures, tests or tooling to the host', () => {
    const ignored = read('.vercelignore')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#'));
    for (const path of ['/docs', '/deploy', '/examples', '/tests', '/scripts', '/.github', '/*.md']) {
      expect(ignored).toContain(path);
    }
    // The function imports from src/, so it must be uploaded.
    expect(ignored).not.toContain('/src');
    expect(ignored).not.toContain('/api');
  });
});
