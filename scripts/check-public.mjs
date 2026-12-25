#!/usr/bin/env node
// Public repository gate. Deny by default, offline, no dependencies.
//
//   node scripts/check-public.mjs                     every tracked file, as staged
//   node scripts/check-public.mjs --tree COMMIT       every file in that commit instead
//   node scripts/check-public.mjs --range BASE..HEAD  also every version, message and author a range adds
//   node scripts/check-public.mjs --text-env A,B      also the text in these environment variables
//   node scripts/check-public.mjs --pin               rewrite the pinned hashes (a code owner must approve)
//
// A file must match ALLOWED_PATHS, or be listed in .github/public-approvals.json with the SHA-256 of
// the exact approved content. Vendored and binary files must match .github/pinned-files.json instead.
// Approval never excuses private content: the content rules always apply to text.
//
// A pin is one hash, or a list whose first hash is the file as it must be now and whose later hashes
// are earlier versions a code owner also vouches for. Only --range reads those later hashes: a branch
// that updates a pinned file in two commits lists the in-between version there, or is squashed.
// In --range, an older version passes only what the head's settings vouch for, or if that exact
// version is already in the base's tree. Settings changed inside the range vouch for nothing, so a
// version pinned or approved only by its own commit, and gone again by the head, still fails.
//
// This is a net, not a judge. It cannot tell an article from a string in a code file. A person must.
// CI logs are public, so in CI only rule names and counts are printed. Run it locally for details.
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const APPROVALS = '.github/public-approvals.json';
export const PINS = '.github/pinned-files.json';
const CODE = '(?:ts|tsx|mjs|js|css|json)';
const NAME = '[\\w./()\\[\\]$+-]';

export const ALLOWED_PATHS = [
  new RegExp(`^(?:src|tests|api|scripts)/${NAME}+\\.${CODE}$`),
  /^scripts\/check-destination\.sh$/,
  new RegExp(`^(?:web|prototype)/(?:src|tests|e2e|scripts)/${NAME}+\\.${CODE}$`),
  /^(?:web|prototype)\/(?:index\.html|package\.json|pnpm-lock\.yaml|tsconfig(?:\.\w+)?\.json|vercel\.json|\.gitignore|[\w.-]+\.config\.(?:ts|js|mjs))$/,
  /^(?:web|prototype)\/public\/(?:robots\.txt|theme-init\.js|b3\/PROVENANCE\.md)$/,
  /^prototype\/(?:README\.md|public\/fonts\/README\.md)$/,
  /^web\/B3-PROVENANCE\.md$/,
  /^steward\/runtime\/[\w-]+\.ts$/,
  /^db\/(?:migrations\/\d{4}_\w+\.sql|tests\/[\w.-]+\.synthetic\.sql|(?:check-local|restore-drill)\.sh)$/,
  /^examples\/(?:README\.md|[\w.-]+\.synthetic\.(?:json|html))$/,
  /^\.impeccable\/(?:config|design)\.json$/,
  /^\.githooks\/pre-push$/,
  /^\.github\/(?:CODEOWNERS|PULL_REQUEST_TEMPLATE\.md|dependabot\.yml|review-test-command|public-approvals\.json|pinned-files\.json|workflows\/(?:ci|public-boundary)\.yml)$/,
  /^(?:AGENTS|CLAUDE|README|SECURITY|DESIGN)\.md$/,
  /^(?:\.env\.example|\.gitattributes|\.gitignore|\.gitleaks\.toml|\.vercelignore|package\.json|pnpm-lock\.yaml|tsconfig(?:\.build)?\.json|vercel\.json|vitest\.config\.ts|eslint\.config\.js)$/,
];

/** Third-party or binary files that the content rules cannot judge. Only their exact known bytes pass. */
export const PINNED_PATHS = [
  /^\.claude\/(?:agents\/impeccable-[\w-]+\.md|skills\/impeccable\/.+)$/,
  /^(?:web|prototype)\/public\/(?:fonts\/[\w-]+\.otf|b3\/(?:art|pet)\.js)$/,
  /^db\/certs\/[\w-]+\.crt$/,
];

const PUBLIC_REPO = String.raw`(?!(?:idk\.favor\.church|favor-skills)(?:\.git)?(?![\w-]|\.\w))`;
const PROVIDERS = 'gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|aol|icloud|me|hey|proton|protonmail';

export const CONTENT_RULES = [
  ['private-repository-link', new RegExp(String.raw`(?:github\.com|raw\.githubusercontent\.com)\/(?:repos\/)?favorchurch\/${PUBLIC_REPO}[\w.-]+`, 'i')],
  ['private-repository-link', new RegExp(String.raw`(?<![\w@/.-])favorchurch\/${PUBLIC_REPO}[a-z][\w.-]+`, 'i')],
  ['private-workspace-link', /basecamp(?:api)?\.com\/(?!0+(?!\d))\d+/i],
  ['private-workspace-link', /(?:docs|drive|sheets|slides)\.google\.com\/(?:document|spreadsheets|presentation|forms|file|drive|open)\b/i],
  ['private-workspace-link', /(?<![\w-])(?:[\w-]{1,63}\.slack\.com|chat\.google\.com|(?:www\.)?notion\.so|[\w-]{1,63}\.notion\.site|[\w-]{1,63}\.sharepoint\.com)\//i],
  ['agent-session-link', /\b(?:claude\.(?:ai|com)\/(?:code|share|chat|public)\/|chatgpt\.com\/(?:share|c)\/)[\w-]{8,}/i],
  ['deployment-identifier', /\b(?:prj|dpl|team)_[A-Za-z0-9]{20,}\b/],
  ['deployment-identifier', /(?<![\w-])[\w-]{1,80}-favor-church\.vercel\.app\b|\b[a-z]{20}\.supabase\.co\b|\b[a-z]{2,20}-[a-z]{2,20}-\d{4,}\.upstash\.io\b/i],
  ['staff-address', /(?<![\w.%+-])(?!(?:bananabot|pw)@)[a-z0-9._%+-]{1,64}@(?:[a-z0-9-]{1,63}\.){0,3}favor\.church\b/i],
  ['personal-address', new RegExp(String.raw`(?<![\w.%+-])[a-z0-9._%+-]{1,64}@(?:${PROVIDERS})\.(?:com|me|net|co\.\w\w|com\.\w\w)\b`, 'i')],
  ['phone-number', /(?<![\w.])(?:\+?63|0)[ .-]?\(?9\d{2}\)?[ .-]?\d{3}[ .-]?\d{4}(?![\w.])/],
  ['home-folder-path', /(?<![\w/])\/Users\/(?!you\b|runner\b)[a-z][\w.-]{0,40}\/|\b[A-Z]:\\Users\\/],
  ['draft-marker', /\b(?:not for (?:publication|public release)|not approved for publication|do not (?:circulate|distribute)|internal[ -]use[ -]only|idk-offline-draft|awaiting editorial (?:review|approval))\b/i],
  ['draft-marker', /^[ \t]{0,8}(?:status|state):[ \t]*["']?(?:draft|in review|unpublished)["']?[ \t]*$/im],
  ['draft-marker', /^[\W_]{0,8}CONFIDENTIAL\b/m],
  ['private-key', /-----BEGIN (?:[A-Z]+ ){0,3}PRIVATE KEY(?: BLOCK)?-----/],
  ['credential', /\b(?:sk-ant-(?!admin-synthetic)[\w-]{20,}|gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{30,}|AKIA[A-Z0-9]{16}|AIza[\w-]{35}|xox[abprs]-[\w-]{20,}|sb_secret_[\w-]{20,})/],
  ['credential', /(?<![\w-])eyJ[\w-]{20,2000}\.eyJ[\w-]{20,4000}\.[\w-]{20}/],
  ['credential', /\b(?:postgres(?:ql)?|rediss?|mysql|mongodb(?:\+srv)?):\/\/[^\s:@/'"`<>$]{1,64}:[^\s@/'"`<>$]{1,128}@(?:[\w-]{1,63}\.){1,6}(?!test\b|example\b|invalid\b|localhost\b)[a-z]{2,}\b/i],
];

// These must spell the patterns out to define or test them.
const CONTENT_EXEMPT = new Set(['scripts/check-public.mjs', 'tests/check-public.test.ts']);

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Undo the simplest ways a word can be hidden from a pattern. */
const plain = (text) => text.normalize('NFKC').replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '')
  .replace(/%40|\\u0040|\\x40|&#(?:64|x40);|&commat;/gi, '@').replace(/%2F|\\u002F|\\\//gi, '/');

export function checkText(text) {
  const readable = plain(text);
  return [...new Set(CONTENT_RULES.filter(([, rule]) => rule.test(text) || rule.test(readable)).map(([name]) => name))];
}

/** The hashes a pin vouches for: the current one only, or, for an older version in a range, also the earlier ones. */
function pinnedHashes(pin, earlier) {
  const hashes = Array.isArray(pin) ? pin : [pin];
  return (earlier ? hashes : hashes.slice(0, 1)).filter((hash) => typeof hash === 'string');
}

export function checkFile(path, bytes, { approvals = [], pins = {}, mode = '100644', earlier = false } = {}) {
  // Links and submodules point at content this check would never see.
  if (mode !== '100644' && mode !== '100755') return ['not-a-regular-file'];
  if (PINNED_PATHS.some((rule) => rule.test(path))) {
    return Object.hasOwn(pins, path) && pinnedHashes(pins[path], earlier).includes(sha256(bytes)) ? [] : ['not-the-pinned-file'];
  }
  const approved = approvals.some((entry) => entry.path === path && entry.sha256 === sha256(bytes) && entry.approvedBy && entry.approvedOn);
  const found = [];
  if (!approved && !ALLOWED_PATHS.some((rule) => rule.test(path))) found.push('path-not-allowed');
  if (bytes.includes(0)) return approved ? found : [...found, 'not-plain-text'];
  if (!CONTENT_EXEMPT.has(path)) found.push(...checkText(`${path}\n${bytes.toString('utf8')}`));
  return found;
}

const git = (...args) => execFileSync('git', args, { maxBuffer: 1 << 28 }).toString('utf8');

/** Reads many objects with one git process, by object id. */
function readAll(ids) {
  const found = new Map();
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return found;
  const out = execFileSync('git', ['cat-file', '--batch'], { input: `${wanted.join('\n')}\n`, maxBuffer: 1 << 30 });
  let at = 0;
  for (const id of wanted) {
    const end = out.indexOf(10, at);
    const size = Number(/ \w+ (\d+)$/.exec(out.toString('utf8', at, end))?.[1] ?? NaN);
    if (Number.isNaN(size)) throw new Error('could not read an object; fetch the full history first');
    found.set(id, out.subarray(end + 1, end + 1 + size));
    at = end + 1 + size + 1;
  }
  return found;
}

const entry = (line) => {
  const tab = line.indexOf('\t');
  const fields = line.slice(0, tab).split(' ');
  return { path: line.slice(tab + 1), mode: fields[0], id: fields.find((field) => /^[0-9a-f]{40,64}$/.test(field)) };
};

function filesIn(tree) {
  const raw = tree ? git('ls-tree', '-r', '-z', tree) : git('ls-files', '-s', '-z');
  return raw.split('\0').filter(Boolean).map(entry);
}

/** Every file version a commit adds or changes, against each of its parents. */
function filesChangedIn(commit) {
  const parts = git('diff-tree', '--root', '-r', '-m', '--no-commit-id', '--no-renames', '--raw', '--no-abbrev', '--diff-filter=AMT', '-z', commit)
    .split('\0').filter(Boolean);
  const files = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [, mode, , id] = parts[i].split(' ');
    files.push({ path: parts[i + 1], mode, id });
  }
  return files;
}

function main(argv) {
  const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const tracked = filesIn(option('--tree'));
  const contents = readAll(tracked.filter((file) => file.mode !== '160000').map((file) => file.id));

  if (argv.includes('--pin')) {
    const pinned = tracked.filter((file) => PINNED_PATHS.some((rule) => rule.test(file.path)));
    const pins = Object.fromEntries(pinned.map((file) => [file.path, sha256(contents.get(file.id))]).sort(([a], [b]) => (a < b ? -1 : 1)));
    writeFileSync(PINS, `${JSON.stringify(pins, null, 2)}\n`);
    console.log(`Pinned ${pinned.length} file(s). Review the difference before you commit it.`);
    return 0;
  }

  const hits = [];
  const add = (where, rules) => rules.forEach((rule) => hits.push({ where, rule }));
  const settings = (path, fallback) => {
    try {
      return JSON.parse(contents.get(tracked.find((file) => file.path === path).id).toString('utf8'));
    } catch {
      hits.push({ where: path, rule: 'settings-file-missing-or-invalid' });
      return fallback;
    }
  };
  const approvals = settings(APPROVALS, { approved: [] }).approved ?? [];
  const pins = settings(PINS, {});
  const check = (where, file, bytes) => add(where, checkFile(file.path, bytes ?? Buffer.alloc(0), { approvals, pins, mode: file.mode }));

  for (const file of tracked) check(file.path, file, contents.get(file.id));

  const range = option('--range');
  if (range) {
    // A version already in the base's tree is already public and reviewed, so a range may bring it back.
    // A base that can't be read clears nothing.
    const inBase = (() => {
      const match = /^([^.\s][^\s]*?)(\.\.\.?)([^.\s][^\s]*)$/.exec(range);
      if (match === null) return new Set();
      try {
        const at = match[2] === '...' ? git('merge-base', match[1], match[3]).trim() : git('rev-parse', '--verify', `${match[1]}^{commit}`).trim();
        return new Set(filesIn(at).map((file) => `${file.mode} ${file.id} ${file.path}`));
      } catch {
        return new Set();
      }
    })();
    // An older version: the head's pins may vouch with their earlier hashes too. One already in the
    // base's tree is cleared of the path and pin rules. Content rules are never cleared.
    const older = (file, bytes) => {
      const found = checkFile(file.path, bytes, { approvals, pins, mode: file.mode, earlier: true });
      return inBase.has(`${file.mode} ${file.id} ${file.path}`)
        ? found.filter((rule) => !['path-not-allowed', 'not-the-pinned-file', 'not-plain-text'].includes(rule))
        : found;
    };
    const seen = new Set(tracked.map((file) => `${file.mode} ${file.id} ${file.path}`));
    for (const commit of git('rev-list', range).split('\n').filter(Boolean)) {
      const short = commit.slice(0, 8);
      add(`message or author of ${short}`, checkText(git('show', '-s', '--format=%an <%ae>%n%cn <%ce>%n%B', commit)));
      const fresh = filesChangedIn(commit).filter((file) => {
        const key = `${file.mode} ${file.id} ${file.path}`;
        return !seen.has(key) && seen.add(key);
      });
      const versions = readAll(fresh.filter((file) => file.mode !== '160000').map((file) => file.id));
      for (const file of fresh) add(`${file.path} at ${short}`, older(file, versions.get(file.id) ?? Buffer.alloc(0)));
    }
  }
  for (const name of (option('--text-env') ?? '').split(',').filter(Boolean)) add(`text in ${name}`, checkText(process.env[name] ?? ''));

  if (hits.length === 0) {
    console.log(`Public content check passed: ${tracked.length} file(s).`);
    return 0;
  }
  console.error(`Public content check failed: ${hits.length} problem(s).`);
  if (process.env.CI) {
    const counts = {};
    for (const { rule } of hits) counts[rule] = (counts[rule] ?? 0) + 1;
    for (const [rule, count] of Object.entries(counts)) console.error(`  ${rule}: ${count}`);
    console.error('This log is public. Run "pnpm run check:public" locally to see where.');
  } else {
    for (const { where, rule } of hits) console.error(`  ${where}: ${rule}`);
  }
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));
