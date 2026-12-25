import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error a plain script without type declarations
import { checkFile, checkText, sha256 } from '../scripts/check-public.mjs';

type Options = { approvals?: unknown[]; pins?: Record<string, string | string[]>; mode?: string; earlier?: boolean };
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

describe('the range scan judges each older version by what the head or the base vouches for', () => {
  const script = fileURLToPath(new URL('../scripts/check-public.mjs', import.meta.url));
  const made: string[] = [];
  afterEach(() => { for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true }); });

  // A throwaway repository with made-up files: an allowed source file, one pinned certificate and the two settings files.
  const repository = () => {
    const dir = mkdtempSync(join(tmpdir(), 'check-public-range-'));
    made.push(dir);
    const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null',
      GIT_AUTHOR_NAME: 'Sample', GIT_AUTHOR_EMAIL: 'sample@example.test', GIT_COMMITTER_NAME: 'Sample', GIT_COMMITTER_EMAIL: 'sample@example.test' };
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, env }).toString('utf8').trim();
    const write = (path: string, text: string) => { mkdirSync(join(dir, dirname(path)), { recursive: true }); writeFileSync(join(dir, path), text); };
    const remove = (path: string) => rmSync(join(dir, path));
    const pins = (value: Record<string, string | string[]>) => write('.github/pinned-files.json', `${JSON.stringify(value)}\n`);
    const approvals = (approved: { path: string; text: string }[]) => write('.github/public-approvals.json', `${JSON.stringify({
      approved: approved.map(({ path, text }) => ({ path, sha256: sha256(Buffer.from(text)), approvedBy: 'sample-owner', approvedOn: '2026-01-01' })),
    })}\n`);
    const commit = (message: string) => { git('add', '-A'); git('commit', '-q', '--allow-empty', '-m', message); };
    const scan = () => {
      const run = spawnSync('node', [script, '--range', 'main..feature'], { cwd: dir, env: { ...env, CI: '' } });
      return { passed: run.status === 0, output: `${run.stdout.toString()}${run.stderr.toString()}` };
    };
    git('init', '-q', '-b', 'main');
    write('src/sample.ts', 'export {};\n');
    write('db/certs/sample.crt', 'certificate one\n');
    pins({ 'db/certs/sample.crt': sha256(Buffer.from('certificate one\n')) });
    approvals([]);
    commit('base');
    git('checkout', '-q', '-b', 'feature');
    return { write, remove, pins, approvals, commit, scan };
  };
  const hash = (text: string) => sha256(Buffer.from(text));
  const cert = 'db/certs/sample.crt';

  it('passes a pinned file updated in two commits once the head lists the version in between', () => {
    const r = repository();
    r.write(cert, 'certificate two\n'); r.pins({ [cert]: hash('certificate two\n') }); r.commit('update');
    r.write(cert, 'certificate three\n'); r.pins({ [cert]: hash('certificate three\n') }); r.commit('update again');
    // Pinned in its own commit only: still refused, as before.
    expect(r.scan()).toMatchObject({ passed: false, output: expect.stringContaining('not-the-pinned-file') });
    r.pins({ [cert]: [hash('certificate three\n'), hash('certificate two\n')] }); r.commit('vouch for the version in between');
    expect(r.scan()).toMatchObject({ passed: true });
  });

  it('passes an older version already in the base, and nothing the base did not have', () => {
    const r = repository();
    r.write(cert, 'certificate two\n'); r.pins({ [cert]: hash('certificate two\n') }); r.commit('try a new one');
    r.write(cert, 'certificate one\n'); r.pins({ [cert]: hash('certificate one\n') }); r.commit('back to the old one');
    r.write(cert, 'certificate three\n'); r.pins({ [cert]: [hash('certificate three\n'), hash('certificate two\n')] }); r.commit('the new one');
    expect(r.scan()).toMatchObject({ passed: true });
    // Without the head's word for "two", only "one" is cleared, by the base.
    r.pins({ [cert]: hash('certificate three\n') }); r.commit('drop the word for two');
    const result = r.scan();
    expect(result.passed).toBe(false);
    expect(result.output.match(/not-the-pinned-file/g)).toHaveLength(1);
  });

  it('passes an approved release updated in two commits when the head keeps both approvals', () => {
    const r = repository();
    const path = 'docs/sample-release.md';
    r.write(path, 'Release one.\n'); r.approvals([{ path, text: 'Release one.\n' }]); r.commit('release');
    r.write(path, 'Release two.\n'); r.approvals([{ path, text: 'Release two.\n' }, { path, text: 'Release one.\n' }]); r.commit('release again');
    expect(r.scan()).toMatchObject({ passed: true });
  });

  it('still catches a private file added with its own approval and removed again', () => {
    const r = repository();
    const path = 'docs/private-sample-notes.md';
    r.write(path, 'Made-up private notes.\n'); r.approvals([{ path, text: 'Made-up private notes.\n' }]); r.commit('add');
    r.remove(path); r.approvals([]); r.commit('remove');
    expect(r.scan()).toMatchObject({ passed: false, output: expect.stringContaining(`${path} at`) });
  });

  it('still catches a private file at a pinned path, pinned in its own commit and removed again', () => {
    const r = repository();
    const path = '.claude/skills/impeccable/private-sample.md';
    r.write(path, 'Made-up private notes.\n');
    r.pins({ [cert]: hash('certificate one\n'), [path]: hash('Made-up private notes.\n') }); r.commit('add');
    r.remove(path); r.pins({ [cert]: hash('certificate one\n') }); r.commit('remove');
    expect(r.scan()).toMatchObject({ passed: false, output: expect.stringContaining(`${path} at`) });
  });

  it('still catches a pinned file swapped for private content and back, with its pin changed in the same range', () => {
    const r = repository();
    r.write(cert, 'Made-up private notes.\n'); r.pins({ [cert]: hash('Made-up private notes.\n') }); r.commit('swap');
    r.write(cert, 'certificate one\n'); r.pins({ [cert]: hash('certificate one\n') }); r.commit('swap back');
    expect(r.scan()).toMatchObject({ passed: false, output: expect.stringContaining('not-the-pinned-file') });
    // The head can't vouch for it through a list in some later commit that is gone by the head either.
    r.pins({ [cert]: [hash('certificate one\n'), hash('Made-up private notes.\n')] }); r.commit('vouch');
    r.pins({ [cert]: hash('certificate one\n') }); r.commit('unvouch');
    expect(r.scan().passed).toBe(false);
  });

  it('never clears a content rule, even for a version the head approves', () => {
    const r = repository();
    const path = 'docs/sample-release.md';
    const leaky = 'Release one. Ask sample.person@favor.church.\n';
    r.write(path, leaky); r.approvals([{ path, text: leaky }]); r.commit('release');
    r.write(path, 'Release two.\n'); r.approvals([{ path, text: 'Release two.\n' }, { path, text: leaky }]); r.commit('fix');
    expect(r.scan()).toMatchObject({ passed: false, output: expect.stringContaining('staff-address') });
  });

  it('holds the head to the first hash of a list: an earlier version is not the pinned file now', () => {
    expect(check(cert, 'certificate two\n', { pins: { [cert]: [hash('certificate three\n'), hash('certificate two\n')] } })).toEqual(['not-the-pinned-file']);
    expect(check(cert, 'certificate three\n', { pins: { [cert]: [hash('certificate three\n'), hash('certificate two\n')] } })).toEqual([]);
    expect(check(cert, 'x', { pins: JSON.parse('{"__proto__": "x"}') })).toEqual(['not-the-pinned-file']);
  });
});
