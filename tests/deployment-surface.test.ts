import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path: string): string => readFileSync(`${root}${path}`, 'utf8');

interface VercelConfig {
  outputDirectory?: string;
  buildCommand?: string;
  rewrites?: { source: string; destination: string }[];
  headers?: { source: string; headers: { key: string; value: string }[] }[];
  crons?: { path: string; schedule: string }[];
}
const config = (): VercelConfig => JSON.parse(read('vercel.json')) as VercelConfig;

describe('what a deployment can serve', () => {
  it('serves static files only from the built web client, never from the repository root', () => {
    // Without an output directory the host serves the repository root, which would publish
    // staff-only documents and source at the deployment URL. web/dist holds only the build.
    expect(config().outputDirectory).toBe('web/dist');
    expect(config().buildCommand).toBe('pnpm --dir web run build');
  });

  it('limits public files to B3, fonts, the theme bootstrap and a robots file that asks crawlers to stay out', () => {
    expect(readdirSync(`${root}web/public`).sort()).toEqual(['b3', 'fonts', 'robots.txt', 'theme-init.js']);
    expect(read('web/public/robots.txt')).toContain('Disallow: /');
  });

  it('sends the API, sign-in, health and cron paths to the function, and every other address to the app', () => {
    const rewrites = config().rewrites ?? [];
    for (const source of ['/v1/:path*', '/auth/:path*', '/internal/:path*', '/health']) {
      expect(rewrites).toContainEqual({ source, destination: '/api' });
    }
    const spa = rewrites.at(-1);
    expect(spa?.destination).toBe('/index.html');
    const toApp = new RegExp(`^${spa?.source ?? '$^'}$`);
    for (const path of ['/', '/basecamp-101', '/knowledge/explore', '/ask/abc']) expect(toApp.test(path)).toBe(true);
    for (const path of ['/v1/me', '/auth/sign-in', '/internal/jobs/run', '/health', '/api']) expect(toApp.test(path)).toBe(false);
  });

  it('allows only the two Rock origins to frame the app, and leaves the function’s own headers alone', () => {
    const rule = config().headers?.[0];
    expect(rule?.headers).toContainEqual({
      key: 'content-security-policy',
      value: 'frame-ancestors https://rock-preview.favor.church https://rock.favor.church',
    });
    expect(new RegExp(`^${rule?.source ?? ''}$`).test('/v1/me')).toBe(false);
  });

  it('resolves web request types in the function builder language service without changing the root typecheck', () => {
    const file = `${root}api/tsconfig.json`;
    const parsed = ts.getParsedCommandLineOfConfigFile(file, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} });
    expect(parsed).toBeDefined();
    if (parsed === undefined) throw new Error('Cannot read function tsconfig');
    expect(parsed.errors).toEqual([]);
    expect(parsed.options.strict).toBe(true);
    // Vercel's function builder sets strict=false if module is absent in this file,
    // before TypeScript resolves inherited options.
    expect(JSON.parse(read('api/tsconfig.json')).compilerOptions.module).toBe('NodeNext');
    expect(JSON.parse(read('tsconfig.json')).compilerOptions.lib).toEqual(['ES2023']);
    const host: ts.LanguageServiceHost = {
      getScriptFileNames: () => parsed.fileNames,
      getScriptVersion: () => '0',
      getScriptSnapshot: (path) => {
        const content = ts.sys.readFile(path);
        return content === undefined ? undefined : ts.ScriptSnapshot.fromString(content);
      },
      getCurrentDirectory: () => root,
      getCompilationSettings: () => parsed.options,
      getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
      fileExists: ts.sys.fileExists,
      readFile: ts.sys.readFile,
      readDirectory: ts.sys.readDirectory,
      directoryExists: ts.sys.directoryExists,
      getDirectories: ts.sys.getDirectories,
    };
    const service = ts.createLanguageService(host);
    try {
      for (const path of ['src/service/session.ts', 'src/service/idk/identity/sessions.ts']) {
        expect(service.getSemanticDiagnostics(`${root}${path}`)).toEqual([]);
      }
    } finally {
      service.dispose();
    }
  });

  it('schedules the steward batches through the cron route', () => {
    const paths = (config().crons ?? []).map((cron) => cron.path);
    expect(paths).toContain('/internal/jobs/run?kind=gap.follow-up');
    expect(paths).toContain('/internal/jobs/run?kind=steward.outbox');
    expect(paths).toContain('/internal/jobs/run?kind=sessions.purge');
  });

  it('does not upload documents, fixtures, tests or tooling to the host', () => {
    const ignored = read('.vercelignore')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#'));
    for (const path of ['/docs', '/deploy', '/examples', '/tests', '/scripts', '/.github', '/*.md', '/web/tests', '/web/e2e', '/web/*.md']) {
      expect(ignored).toContain(path);
    }
    // The function imports from src/, and the build needs web/, so both must be uploaded.
    expect(ignored).not.toContain('/src');
    expect(ignored).not.toContain('/api');
    expect(ignored).not.toContain('/web');
  });
});
