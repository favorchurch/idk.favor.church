import { describe, expect, it } from 'vitest';
// @ts-expect-error a plain script without type declarations
import { checkFile, checkText, sha256 } from '../scripts/check-public.mjs';

type Options = { approvals?: unknown[]; pins?: Record<string, string>; mode?: string };
const bytes = (text: string | Buffer): Buffer => Buffer.from(text as string);
const check = (path: string, text: string | Buffer = 'export {};\n', options: Options = {}): string[] =>
  checkFile(path, bytes(text), options) as string[];

describe('public content check', () => {
  it.each([
    'docs/how-to/sample/article.html', 'docs/anything.md', 'drafts/sample.md', 'web/public/article.html',
    'web/src/article.md', 'web/public/screenshot.png', 'prototype/public/sample.html', 'notes.md',
    'docs/handovers/2026-01-01-sample.md', 'steward/procedures/sample.md', 'deploy/sample.py', 'export.csv',
    'examples/real-request.json', '.github/ISSUE_TEMPLATE/article.yml', 'web/src/sample.pdf', 'src/deep/evidence.webp',
    'db/notes.sh', '.claude/skills/other/SKILL.md', 'Docs/sample.MD', 'web/src/../../docs/sample.md\u0000',
  ])('refuses %s, which is outside the allowlist', (path) => {
    expect(check(path)).toContain('path-not-allowed');
  });

  it.each(['src/domain/refs.ts', 'web/src/pages/Ask.tsx', 'web/src/pages/[id].tsx', 'web/index.html', 'web/postcss.config.js',
    'db/migrations/0027_sample.sql', 'examples/sample.synthetic.json', 'README.md'])('allows website file %s', (path) => {
    expect(check(path)).toEqual([]);
  });

  it.each([
    ['private-repository-link', 'see https://github.com/favorchurch/some-private-repo/issues/1'],
    ['private-repository-link', 'recorded in favorchurch/some-private-repo'],
    ['private-repository-link', 'https://raw.githubusercontent.com/favorchurch/some-private-repo/main/a'],
    ['private-repository-link', 'favorchurch/favor-skills-private'],
    ['private-repository-link', 'github.com%2Ffavorchurch%2Fsome-private-repo'],
    ['private-workspace-link', 'https://app.basecamp.com/1234567/projects/1'],
    ['private-workspace-link', 'https://docs.google.com/document/d/abcdefghijklmnop/edit'],
    ['private-workspace-link', 'https://sample.slack.com/archives/C000'],
    ['private-workspace-link', 'https://www.notion.so/sample-page'],
    ['deployment-identifier', `prj_${'a'.repeat(24)}`],
    ['deployment-identifier', 'https://sample-abc123-favor-church.vercel.app'],
    ['agent-session-link', 'https://claude.ai/code/session_0123456789abcdef'],
    ['staff-address', 'ask sample.person@favor.church'],
    ['staff-address', 'ask sample.person@mail.favor.church'],
    ['staff-address', 'ask sample.person%40favor.church'],
    ['staff-address', 'ask sample.person\\u0040favor.church'],
    ['staff-address', 'ask sample.person@fa\u200bvor.church'],
    ['personal-address', 'sample.person@gmail.com'],
    ['personal-address', 'sample.person@proton.me'],
    ['phone-number', 'call +63 917 000 0000'],
    ['phone-number', 'call 09170000000'],
    ['phone-number', 'call (0917) 000-0000'],
    ['home-folder-path', '/Users/sample/project/file'],
    ['draft-marker', 'This article is not approved for publication.'],
    ['draft-marker', 'title: Sample\nstatus: draft\n'],
    ['draft-marker', '# CONFIDENTIAL\n'],
    ['private-key', '-----BEGIN PRIVATE KEY-----'],
    ['private-key', '-----BEGIN OPENSSH PRIVATE KEY-----'],
    ['credential', `ghp_${'a'.repeat(36)}`],
    ['credential', 'postgres://sample:not-a-real-one@db.sample-host.com:5432/x'],
  ])('finds %s in an otherwise allowed file: %s', (rule, text) => {
    expect(check('src/domain/refs.ts', text)).toContain(rule);
    expect(checkText(text)).toContain(rule);
  });

  it.each([
    'https://github.com/favorchurch/idk.favor.church and https://github.com/favorchurch/idk.favor.church.git',
    'bananabot@favor.church, someone@example.test',
    'postgres://app:synthetic@db.example.test:5432/x',
    "router.get('/api/Users/list/'); go('/home/dashboard/')",
    "const status: Draft = 'draft';",
  ])('accepts ordinary website text: %s', (text) => {
    expect(checkText(text)).toEqual([]);
  });

  it('refuses links, submodules and text it cannot read', () => {
    expect(check('src/link.ts', '/etc/hosts', { mode: '120000' })).toEqual(['not-a-regular-file']);
    expect(check('src/module.ts', '', { mode: '160000' })).toEqual(['not-a-regular-file']);
    expect(check('src/wide.ts', Buffer.from('sample.person@gmail.com', 'utf16le'))).toContain('not-plain-text');
  });

  it.each(['web/public/fonts/FavorSans.otf', 'db/certs/sample.crt', '.claude/skills/impeccable/notes.txt', 'web/public/b3/pet.js'])(
    'accepts %s only when it is the exact pinned file', (path) => {
      const pins = { [path]: sha256(bytes('known')) as string };
      expect(check(path, 'known', { pins })).toEqual([]);
      expect(check(path, 'something else', { pins })).toEqual(['not-the-pinned-file']);
      expect(check(path, 'known')).toEqual(['not-the-pinned-file']);
    });

  it('honours an approval for the exact content only', () => {
    const path = 'web/public/release.html';
    const approval = { path, sha256: sha256(bytes('approved')), approvedBy: 'owner', approvedOn: '2026-01-01' };
    expect(check(path, 'approved', { approvals: [approval] })).toEqual([]);
    expect(check(path, 'approved, then edited', { approvals: [approval] })).toContain('path-not-allowed');
    expect(check(path, 'approved', { approvals: [{ ...approval, approvedBy: '' }] })).toContain('path-not-allowed');
  });

  it('never lets an approval excuse private content', () => {
    const path = 'web/public/release.html';
    const text = 'sample.person@gmail.com';
    const approvals = [{ path, sha256: sha256(bytes(text)), approvedBy: 'owner', approvedOn: '2026-01-01' }];
    expect(check(path, text, { approvals })).toEqual(['personal-address']);
  });

  it('stays fast on one very long line', () => {
    const started = performance.now();
    checkText('a'.repeat(2_000_000));
    checkText('9'.repeat(2_000_000));
    checkText('a-'.repeat(1_000_000));
    expect(performance.now() - started).toBeLessThan(10_000);
  });
});
