#!/usr/bin/env node
// Fails the build if anything that exists only for development or the design prototype reached the
// production bundle: the fake API, its synthetic seed data, persona switches, the design stage,
// prototype controls, scripted replies or simulated receipts. Run after `vite build`.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist', import.meta.url));

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

// Each marker is something only the fake, its seed, or the prototype's controls contain.
const MARKERS = [
  ['createFakeApi', 'the development fake API'],
  ['installFakeApi', 'the development fake API installer'],
  ['__b3dev', 'the development console hook'],
  ['SYNTHETIC REQUEST PIPELINE', 'the fake destination'],
  ['SYNTHETIC-0042', 'a fake filing receipt'],
  ['SYNTHETIC-B3-', 'a fake work item'],
  ['Sam Sample', 'a synthetic persona'],
  ['Wren Sample', 'a synthetic persona'],
  ['Ona Sample', 'a synthetic persona'],
  ['development stand-in', 'scripted replies'],
  ['Viewing as', 'the prototype persona switch'],
  ['Reset sample data', 'the prototype controls'],
  ['Open the design stage', 'the design stage'],
  ['Prototype controls', 'the prototype controls'],
  ['scripted demo', 'the scripted-demo label'],
  ['Simulated. Nothing', 'a simulated receipt'],
  ['simulated: nothing', 'a simulated action'],
  ['Make the next reply fail', 'the prototype controls'],
  ['rock-team-roster', 'a drawn stand-in asset'],
];

const files = walk(dist).filter((f) => /\.(js|html|map)$/.test(f));
const found = [];
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  for (const [marker, what] of MARKERS) if (text.includes(marker)) found.push(`${relative(dist, file)}: ${what} ("${marker}")`);
}
if (found.length) {
  console.error('The production build contains development or prototype code:');
  for (const f of found) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`check-bundle: ${files.length} files in dist/, none contain development or prototype code (${MARKERS.length} markers).`);
