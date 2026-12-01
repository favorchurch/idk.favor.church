#!/usr/bin/env node
// Architecture boundary checks. Fast, offline, no dependencies.
//
// These turn decision records into something that fails a build:
//   1. Only the model gateway may know about a model vendor.        (ADR 0008)
//   2. The core never names a specific request or chat provider.    (ADR 0010)
//   3. Only adapters, and nothing in the core, import adapters.     (ADR 0010)
//      The one exception is the composition root, api/ (see COMPOSITION_ROOTS).
//   4. Fixtures are synthetic, say so, and carry no real identifiers.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

function walk(directory) {
  const entries = [];
  let names;
  try {
    names = readdirSync(directory);
  } catch {
    return entries;
  }
  for (const name of names) {
    const full = join(directory, name);
    if (statSync(full).isDirectory()) {
      entries.push(...walk(full));
    } else {
      entries.push(full);
    }
  }
  return entries;
}

const toPosix = (path) => relative(root, path).split(sep).join('/');
const violations = [];
const report = (file, rule, detail) => violations.push(`${file}: [${rule}] ${detail}`);

// `api/` holds the host entrypoint. It is scanned like `src/`, with one exemption below.
const sourceFiles = [...walk(join(root, 'src')), ...walk(join(root, 'api'))].filter((file) =>
  file.endsWith('.ts'),
);

// The composition root. The host entrypoint must import an adapter to wire it into the
// service, so rule 3 does not apply to this one directory. Nothing else is exempt: not
// src/service, not src/config, not any other directory. Add to this list only with a decision record.
const COMPOSITION_ROOTS = ['api/'];

const CORE_PREFIXES = ['src/config/', 'src/domain/', 'src/ports/', 'src/model-gateway/'];
const MODEL_VENDOR = /@anthropic-ai\/|api\.anthropic\.com|ANTHROPIC_[A-Z_]+/;
const PROVIDER_NAMES = /basecamp|bc3|37signals|launchpad|googleapis|google[ -]?chat/i;
const ADAPTER_IMPORT = /(?:from\s+|import\s*\(\s*|import\s+)['"][^'"]*adapters\//;

for (const file of sourceFiles) {
  const path = toPosix(file);
  const text = readFileSync(file, 'utf8');

  if (MODEL_VENDOR.test(text) && !path.startsWith('src/model-gateway/')) {
    report(path, 'model-vendor', 'model vendor identifiers are only allowed under src/model-gateway/');
  }
  if (CORE_PREFIXES.some((prefix) => path.startsWith(prefix)) && PROVIDER_NAMES.test(text)) {
    report(path, 'provider-neutral-core', 'the core must not name a specific request or chat provider');
  }
  if (
    ADAPTER_IMPORT.test(text) &&
    !path.startsWith('src/adapters/') &&
    !COMPOSITION_ROOTS.some((prefix) => path.startsWith(prefix))
  ) {
    report(path, 'adapter-direction', 'only adapters import adapters; the core depends on ports');
  }
}

const REAL_IDENTIFIERS = [
  { pattern: /@favor\.church/i, detail: 'a favor.church address' },
  { pattern: /\b5049369\b/, detail: 'the real Basecamp account ID' },
  { pattern: /\b47278003\b/, detail: 'the real Basecamp project ID' },
  { pattern: /rock(-preview)?\.favor\.church/i, detail: 'a real Rock host' },
];
const fixtureFiles = [...walk(join(root, 'examples')), ...walk(join(root, 'tests', 'fixtures'))].filter(
  (file) => !file.endsWith('README.md'),
);

for (const file of fixtureFiles) {
  const path = toPosix(file);
  if (!/\.synthetic\./.test(path)) {
    report(path, 'synthetic-fixtures', 'fixture file names must contain ".synthetic."');
  }
  const text = readFileSync(file, 'utf8');
  for (const { pattern, detail } of REAL_IDENTIFIERS) {
    if (pattern.test(text)) {
      report(path, 'synthetic-fixtures', `contains ${detail}; fixtures must be fictional`);
    }
  }
}

if (violations.length > 0) {
  console.error(`Boundary check failed with ${violations.length} violation(s):`);
  for (const violation of violations) {
    console.error(`  ${violation}`);
  }
  process.exit(1);
}
console.log(
  `Boundary check passed: ${sourceFiles.length} source file(s), ${fixtureFiles.length} fixture file(s).`,
);
