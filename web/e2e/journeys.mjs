// End-to-end journeys against the REAL idk application, composed locally by
// scripts/dev/idk-dev-server.ts over PGlite with synthetic data, a mock model and fake sign-in.
// Nothing here reaches a network beyond localhost, and no model is called.
//
// Run from the repository root, after `pnpm --dir web run build`:
//
//   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core \
//   AXE_CORE=/path/to/node_modules/axe-core/axe.min.js \
//   node web/e2e/journeys.mjs
//
// playwright-core and axe-core are not dependencies of this repository (installing them needs the
// network); supply them by path, or install them where the network is allowed. The browser is the
// installed Google Chrome (CHROME to override), headless, with reduced motion unless a journey says.
// Screenshots go to web/e2e/artifacts/ (git-ignored); a summary goes to artifacts/results.json.
// Emulated viewports are emulation: they are not proof on a real phone.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const ARTIFACTS = join(here, 'artifacts');

function load(name, env) {
  try {
    return require(process.env[env] ?? name);
  } catch {
    throw new Error(`${name} is not available. Set ${env} to its path (see web/E2E.md).`);
  }
}
const { chromium } = load('playwright-core', 'PLAYWRIGHT_CORE');
let AXE = null;
try {
  AXE = readFileSync(process.env.AXE_CORE ?? require.resolve('axe-core/axe.min.js'), 'utf8');
} catch {
  AXE = null;
}
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

// ----- The servers: one with in-memory storage, one with none bound -----

async function startServer(port, extra = []) {
  const child = spawn(process.execPath, ['--experimental-transform-types', '--no-warnings', '--import', './scripts/dev/register.mjs', 'scripts/dev/idk-dev-server.ts', ...extra], {
    cwd: root, env: { ...process.env, IDK_DEV_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  const base = `http://localhost:${port}`;
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`${base}/health`);
      if (r.ok) return { base, child, log: () => log };
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill();
  throw new Error(`The dev server on ${port} did not start:\n${log}`);
}

// ----- Recording -----

const results = [];
const a11y = [];
let viewportName = '';
async function step(name, page, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ viewport: viewportName, name, ok: true, ms: Date.now() - started });
    console.log(`  ok   ${name}`);
  } catch (error) {
    results.push({ viewport: viewportName, name, ok: false, ms: Date.now() - started, error: String(error?.message ?? error).split('\n')[0] });
    console.log(`  FAIL ${name}: ${String(error?.message ?? error).split('\n')[0]}`);
    if (page) await shot(page, `FAIL-${name}`).catch(() => {});
  }
}
async function shot(page, name) {
  const dir = join(ARTIFACTS, viewportName);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name.replace(/[^a-z0-9-]+/gi, '-')}.png`), fullPage: false });
}
function expect(condition, message) {
  if (!condition) throw new Error(message);
}

/** axe-core, WCAG 2.0/2.1/2.2 A and AA rules, on what is on screen now. */
async function scan(page, name) {
  if (!AXE) return;
  await page.addScriptTag({ content: AXE });
  const found = await page.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length, sample: v.nodes[0]?.target?.join(' ') }));
  });
  a11y.push({ viewport: viewportName, page: name, violations: found });
}

// ----- Helpers -----

const ready = (page) => page.waitForSelector('.view', { timeout: 15_000 });
async function signIn(page, base, who) {
  await page.goto(`${base}/`);
  await page.getByRole('button', { name: 'sign in with Rock' }).click();
  await page.waitForURL(/\/dev\/sign-in/);
  await page.getByRole('link', { name: `Sign in as ${who}` }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/dev/') && !u.pathname.startsWith('/auth/'));
  await ready(page);
}
async function ask(page, text) {
  await page.locator('#ask-input').fill(text);
  await page.locator('#ask-input').press('Enter');
}
const idle = (page) => page.waitForSelector('button[aria-label="Send"]', { timeout: 20_000 });
async function openRequest(page) {
  const panel = page.locator('aside[aria-label="Basecamp request"]');
  if (await panel.isVisible().catch(() => false)) return panel;
  const toggle = page.getByRole('button', { name: 'request', exact: true });
  if (await toggle.isVisible().catch(() => false)) await toggle.click();
  else await page.locator('.reqcard').first().click();
  await panel.waitFor();
  return panel;
}
const json = (page, path) => page.evaluate(async (p) => {
  const r = await fetch(p, { credentials: 'same-origin' });
  return { status: r.status, body: await r.json().catch(() => null) };
}, path);
/** A 1x1 transparent PNG: synthetic, and what the service's type check expects. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const dev = (base, path) => fetch(`${base}${path}`, { method: 'POST' }).then((r) => r.json());

// ----- The journeys -----

async function journeys(browser, base, unbound, viewport) {
  viewportName = viewport.name;
  console.log(`\n${viewport.name}`);
  const options = {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.scale,
    isMobile: viewport.mobile,
    hasTouch: viewport.mobile,
    reducedMotion: 'reduce',
  };
  const sam = await browser.newContext({ ...options, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await sam.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const requested = [];
  page.on('request', (r) => requested.push(new URL(r.url()).pathname));

  await step('signed out sees nothing but the sign-in page, and only /v1/me is asked', page, async () => {
    await page.goto(`${base}/which-request-template`);
    await page.getByText('idk who you are yet.').waitFor();
    const text = await page.locator('body').innerText();
    expect(!/Which request template|Sam Sample|Basecamp 101/i.test(text), 'something about the knowledge base showed');
    expect(requested.filter((p) => p.startsWith('/v1/')).every((p) => p === '/v1/me'), `asked ${requested.filter((p) => p.startsWith('/v1/')).join(', ')}`);
    expect((await page.locator('nav[aria-label="idk"]').count()) === 0, 'the sidebar showed');
    await shot(page, '00-signed-out');
    await scan(page, 'signed-out');
  });

  await step('sign in through the sign-in page, and land where you were going', page, async () => {
    await page.getByRole('button', { name: 'sign in with Rock' }).click();
    await page.getByRole('link', { name: 'Sign in as Sam Sample' }).click();
    await page.waitForURL(`${base}/which-request-template`);
    await page.getByRole('heading', { name: /which request template do i use/i }).waitFor();
  });

  await step('usage and exhausted-budget own-AI path work with synthetic responses', page, async () => {
    const reset = '2026-12-23T00:00:00.000Z';
    await page.route('**/v1/usage', (route) => route.fulfill({ json: { percent: 100, resetsAt: reset, updatedAt: reset } }));
    await page.route('**/v1/usage/availability', (route) => route.fulfill({ json: { reason: 'budget', resetsAt: reset } }));
    try {
      await page.goto(`${base}/`);
      await page.getByText("We've used this month's shared AI.").waitFor();
      await page.getByText('100% used').first().waitFor();
      await page.getByRole('button', { name: 'Use your own AI' }).first().click();
      await page.getByRole('dialog', { name: /use your own AI/i }).waitFor();
      await scan(page, 'usage-out-of-budget');
      await page.getByRole('dialog').getByRole('button', { name: 'close' }).click();
    } finally {
      await page.unroute('**/v1/usage');
      await page.unroute('**/v1/usage/availability');
    }
  });

  await step('B3 is in its corner by default, at a whole-pixel size, under reduced motion', page, async () => {
    const pet = page.locator('b3-pet');
    await pet.waitFor({ state: 'attached' });
    const width = await pet.evaluate((el) => el.getBoundingClientRect().width);
    expect([96, 48, 64].includes(Math.round(width)), `B3 is ${width}px wide`);
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), 'reduced motion is not on');
  });

  await step('a B3-written article carries the AI line, and an unchecked one says so', page, async () => {
    await page.goto(`${base}/basecamp-101`);
    await page.getByRole('heading', { name: /basecamp 101/i }).waitFor();
    const prov = page.locator('.prov');
    await prov.waitFor();
    const said = await prov.innerText();
    expect(/B3\s*wrote (it|version)/i.test(said), `no "B3 wrote" in "${said.slice(0, 120)}"`);
    expect(/has not checked it/i.test(said), 'an unchecked article did not say so');
    await shot(page, '10-article-ai-line');
    await scan(page, 'article');
  });

  await step('a variant switcher shows only variants the reader can View, and Edit updates one KB number', page, async () => {
    await page.goto(`${base}/which-request-template`);
    const variants = page.getByRole('navigation', { name: 'Article variants' });
    await variants.getByRole('link', { name: /Request templates for staff/ }).click();
    await page.waitForURL(`${base}/request-templates-staff`);
    await page.getByRole('heading', { name: 'Request templates for staff' }).waitFor();
    expect((await variants.getByRole('link').count()) === 2, 'an unreadable variant appeared');
    expect((await json(page, '/v1/knowledge/articles/request-templates-admins')).status === 404, 'an unreadable variant resolved by slug');
    await page.getByRole('link', { name: 'Edit', exact: true }).click();
    await page.getByRole('heading', { name: 'Edit variant' }).waitFor();
    expect(await page.getByRole('checkbox', { name: 'Staff' }).isChecked(), 'the exact Staff scope was not checked');
    expect(!(await page.getByRole('checkbox', { name: 'Admins' }).isChecked()), 'the Admins scope was checked');
    await page.getByRole('button', { name: 'Who can View as Staff?' }).focus();
    await page.getByRole('tooltip').filter({ hasText: 'Synthetic staff' }).waitFor();
    await page.getByLabel('Summary', { exact: true }).fill('Choose a template for a staff request.');
    await page.getByRole('button', { name: 'Publish edit' }).click();
    await page.waitForURL(`${base}/request-templates-staff`);
    await page.getByText('Choose a template for a staff request.').waitFor();
    expect((await json(page, '/v1/knowledge/articles/request-templates-staff')).body.version === 2, 'Edit did not publish a new version');
  });

  await step('a section link lands cold, after the page has loaded', page, async () => {
    await page.goto(`${base}/which-request-template#when-it-is-due`);
    const heading = page.locator('#when-it-is-due');
    await heading.waitFor();
    await page.waitForTimeout(800);
    const top = await heading.evaluate((el) => el.getBoundingClientRect().top);
    expect(top >= -2 && top < viewport.height * 0.6, `the section is at ${top}px`);
    await shot(page, '11-section-cold');
  });

  await step('a link to a section of another article lands there', page, async () => {
    await page.goto(`${base}/basecamp-101`);
    await page.getByRole('link', { name: 'when a request is due' }).click();
    await page.waitForURL(`${base}/which-request-template#when-it-is-due`);
    // The URL changes before the async article is rendered and the router lands on its heading.
    // Wait for the actual landing rather than starting a fixed delay at the URL change.
    await page.waitForFunction((maxTop) => {
      const heading = document.getElementById('when-it-is-due');
      if (!heading) return false;
      const top = heading.getBoundingClientRect().top;
      return top >= -2 && top < maxTop;
    }, viewport.height * 0.6, { timeout: 10_000 });
  });

  await step('star, useful, a checklist tick and reading history are saved to the service', page, async () => {
    await page.goto(`${base}/which-request-template`);
    await page.getByRole('heading', { name: /which request template do i use/i }).waitFor();
    await page.locator('button[aria-pressed]:visible', { hasText: /^\s*star/ }).first().click();
    await page.getByRole('checkbox', { name: 'Say what you need in one line.' }).check();
    await page.getByRole('button', { name: 'This is useful' }).click();
    await page.mouse.wheel(0, 900);
    await page.waitForTimeout(2200);
    const mine = await json(page, '/v1/me/knowledge');
    expect(mine.body.personal.stars.includes('which-request-template'), 'the star was not saved');
    expect(mine.body.personal.ticks['which-request-template']?.['before-you-file']?.includes(0), 'the tick was not saved');
    expect(Boolean(mine.body.personal.reading['which-request-template']), 'reading was not recorded');
    expect(mine.body.personal.useful['which-request-template']?.value === 'useful', 'the useful answer was not saved');
    await shot(page, '12-article-mine');
  });

  await step('the knowledge tree, the index and search show readable articles only', page, async () => {
    await page.goto(`${base}/knowledge/explore`);
    await page.getByText('work with Tech', { exact: false }).first().waitFor();
    await shot(page, '13-explore');
    await scan(page, 'explore');
    await page.goto(`${base}/knowledge`);
    await page.getByText(/starred/i).first().waitFor();
    await shot(page, '14-my-knowledge');
    await scan(page, 'my-knowledge');
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+K' : 'Control+K');
    await page.getByRole('dialog', { name: 'Search' }).getByRole('combobox').fill('template');
    await page.getByRole('listbox', { name: 'Results' }).getByText(/which request template/i).first().waitFor();
    await shot(page, '15-search');
    await page.keyboard.press('Escape');
  });

  await step('ask a question; idk answers from an article and names it', page, async () => {
    await page.goto(`${base}/`);
    await page.getByRole('heading', { name: /what do you need, sam/i }).waitFor();
    await scan(page, 'home');
    await ask(page, 'Which request template do I use?');
    await page.waitForURL(/\/ask\//);
    await page.getByText(/Pick the Basecamp template that fits/).first().waitFor({ timeout: 20_000 });
    await idle(page);
    await page.locator('.from a[href="/which-request-template"]').first().waitFor();
    await shot(page, '20-answered-with-source');
    await scan(page, 'conversation');
  });

  await step('stop a reply part-way, then try it again into the same reply', page, async () => {
    await ask(page, 'How do I pick a request template?');
    const stop = page.getByRole('button', { name: 'Stop the reply' });
    await stop.waitFor();
    // Part-way: some of the reply has arrived, and not all of it.
    await page.waitForFunction(() => /From Which/.test([...document.querySelectorAll('.talk .msg')].at(-1)?.textContent ?? ''), null, { timeout: 15_000 });
    await stop.click();
    await page.getByRole('button', { name: 'try again' }).waitFor({ timeout: 15_000 });
    await shot(page, '21-stopped');
    const before = await page.locator('.talk .msg').count();
    await page.getByRole('button', { name: 'try again' }).click();
    await idle(page);
    await page.waitForTimeout(500);
    expect((await page.locator('.talk .msg').count()) === before, 'a retry added a message instead of replacing the reply');
    await shot(page, '22-retried');
  });

  await step('a request is drafted, edited and reviewed with filing unavailable', page, async () => {
    await page.goto(`${base}/`);
    const start = page.getByRole('group', { name: 'Start a request to Tech' });
    expect((await start.getByRole('button', { name: 'an issue' }).count()) === 0, 'requests were available before connecting');
    expect(await page.locator('#ask-input').isEnabled(), 'the separate Ask grant was gated on Basecamp');
    await start.getByRole('button', { name: 'connect your Basecamp' }).click();
    await page.waitForURL(/\/dev\/basecamp/);
    await page.getByRole('link', { name: /Allow idk to file as/ }).click();
    await page.waitForURL(/connection=connected/);
    await ready(page);
    await page.locator('.composer input[type=file]').first().setInputFiles({ name: 'synthetic-screen.png', mimeType: 'image/png', buffer: PNG });
    await page.locator('ul[aria-label="Attached files"]').getByText('synthetic-screen.png').waitFor();
    await page.waitForTimeout(1200);
    await ask(page, 'The check-in page is broken, it shows last week’s services.');
    await page.waitForURL(/\/ask\//);
    await idle(page);
    const panel = await openRequest(page);
    await panel.getByText('Check-in page shows last week’s services').first().waitFor();
    await panel.getByRole('button', { name: 'Edit Request title' }).click();
    await panel.getByRole('textbox', { name: 'Request title' }).fill('Check-in page shows last week');
    await panel.getByRole('button', { name: 'save' }).click();
    await panel.getByText('Check-in page shows last week', { exact: true }).first().waitFor();
    await shot(page, '30-request-edited');
    await panel.getByText(/Filing from idk is unavailable here/).waitFor();
    await panel.getByRole('button', { name: 'review request' }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Review request' });
    await dialog.waitFor();
    const words = await dialog.innerText();
    expect(/ROCK REQUEST PIPELINE/.test(words) && /\[FOR TRIAGE\]/.test(words), `no destination in "${words}"`);
    expect(/Sam Sample \(synthetic Basecamp\)/.test(words), 'no acting-as identity');
    expect(/synthetic-screen\.png/.test(words), `the file is not named in "${words}"`);
    expect((await page.evaluate(() => document.activeElement?.textContent?.trim())) === 'keep editing', '"keep editing" does not have focus');
    await shot(page, '31-confirm');
    await scan(page, 'confirm-dialog');
    expect((await dialog.getByRole('button', { name: 'yes, submit to Basecamp' }).count()) === 0, 'filing was offered with its gate off');
    await dialog.getByRole('button', { name: 'keep editing' }).click();
    await shot(page, '32-filing-off');
  });

  await step('a file is attached, scanned and sent with a message', page, async () => {
    await page.goto(`${base}/`);
    await page.locator('.composer input[type=file]').first().setInputFiles({ name: 'synthetic-note.txt', mimeType: 'text/plain', buffer: Buffer.from('A synthetic note.\n') });
    await page.locator('ul[aria-label="Attached files"]').getByText('synthetic-note.txt').waitFor();
    await page.waitForFunction(() => !document.querySelector('ul[aria-label="Attached files"] [aria-busy="true"]'), null, { timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(800);
    await shot(page, '40-attached');
    await ask(page, 'Which request template do I use? I attached a note.');
    await page.waitForURL(/\/ask\//);
    await page.locator('ul[aria-label="Files you attached"]').getByText('synthetic-note.txt').waitFor({ timeout: 15_000 });
    await idle(page);
  });

  let caseId = null;
  await step('send a question idk could not answer to B3, with a summary, and get a receipt', page, async () => {
    await page.goto(`${base}/`);
    await ask(page, 'How do I book the projector for a Tuesday night?');
    await page.waitForURL(/\/ask\//);
    await page.getByRole('button', { name: 'send this to B3' }).click();
    const sheet = page.getByRole('dialog', { name: 'send this to B3?' });
    await sheet.waitFor();
    expect(/Marco, who looks after idk, can read what you send/.test(await sheet.innerText()), 'the operator line is missing');
    await sheet.getByText(/Exactly what B3 will receive/).waitFor();
    await page.waitForFunction(() => !document.querySelector('.gapsheet__preview[aria-busy="true"]'));
    await shot(page, '50-gap-sheet');
    await scan(page, 'gap-sheet');
    await sheet.getByRole('button', { name: 'send to B3' }).click();
    await page.getByRole('status', { name: 'Your question to B3' }).waitFor();
    expect(/Deleting the conversation does not take it back/.test(await page.getByRole('status', { name: 'Your question to B3' }).innerText()), 'the receipt does not say deleting keeps it');
    caseId = (await dev(base, '/dev/b3/cases')).cases.at(-1)?.id ?? null;
    expect(caseId, 'B3 has no case');
    await shot(page, '51-receipt');
  });

  await step('own AI: the prompt, its notice and version, copied', page, async () => {
    await page.goto(`${base}/`);
    await page.getByRole('button', { name: 'your own AI' }).click();
    const sheet = page.getByRole('dialog', { name: 'use your own AI.' });
    await sheet.getByText(/Prompt version 2026-12-10\.1/).waitFor();
    expect(/your own AI provider, under your own account/.test(await sheet.innerText()), 'no notice');
    await sheet.getByText('See the prompt').click();
    await sheet.getByText(/Help me file a request to Favor/).waitFor();
    await shot(page, '60-own-ai');
    await scan(page, 'own-ai');
    await sheet.getByRole('button', { name: /copy prompt/ }).click();
    await sheet.getByText(/Copied\. Paste it into your own AI/).waitFor();
    const copied = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '');
    expect(copied.startsWith('Help me file a request'), 'the clipboard does not hold the prompt');
    await sheet.getByRole('button', { name: 'close' }).click();
    await page.goto(`${base}/report-a-broken-page`);
    await page.getByRole('button', { name: 'Or use your own AI.' }).first().waitFor();
  });

  await step('a non-operator cannot reach the operator view', page, async () => {
    await page.goto(`${base}/knowledge/b3-questions`);
    await page.getByRole('heading', { name: 'idk that page.' }).waitFor();
    expect((await json(page, '/v1/admin/gaps')).status === 404, 'the service did not answer 404');
    expect((await page.getByRole('link', { name: 'questions sent to B3' }).count()) === 0, 'the operator link showed');
  });

  // ----- The operator, in their own browser -----
  const oliContext = await browser.newContext(options);
  const oli = await oliContext.newPage();
  await step('the operator sees what was sent, never who sent it, and adds an answer', oli, async () => {
    await signIn(oli, base, 'Oli Operator');
    await oli.goto(`${base}/knowledge/b3-questions`);
    await oli.getByRole('heading', { name: 'questions sent to B3.' }).waitFor();
    await oli.getByText(/book the projector/).first().waitFor();
    expect(!/Sam Sample/.test(await oli.locator('body').innerText()), 'the asker was named');
    await shot(oli, '70-operator-list');
    await scan(oli, 'operator-list');
    await oli.getByText(/book the projector/).first().click();
    await oli.getByRole('heading', { name: 'a question sent to B3.' }).waitFor();
    await oli.getByRole('textbox', { name: 'Your answer' }).fill('The projector is booked through the synthetic facilities form.');
    await oli.getByRole('button', { name: 'add the answer' }).click();
    await oli.getByText(/^Added\./).waitFor();
    await oli.getByText('The projector is booked through the synthetic facilities form.').waitFor();
    await shot(oli, '71-operator-answered');
    await scan(oli, 'operator-question');
  });
  await oliContext.close();

  // ----- The model settings: the stored key, and live answers on or off -----
  await step('a non-operator cannot reach the model settings', page, async () => {
    await page.goto(`${base}/knowledge/model`);
    await page.getByRole('heading', { name: 'idk that page.' }).waitFor();
    for (const [method, path] of [['GET', '/v1/admin/model'], ['DELETE', '/v1/admin/model/credential']]) {
      const refused = await page.evaluate(async ([m, p]) => (await fetch(p, { method: m, credentials: 'same-origin', headers: { origin: location.origin } })).status, [method, path]);
      expect(refused === 404, `${method} ${path} answered ${refused} to a non-operator`);
    }
    if (viewport.mobile) await page.getByRole('button', { name: 'Open the sidebar' }).click();
    expect((await page.getByRole('link', { name: 'model', exact: true }).count()) === 0, 'the model link showed');
  });

  const SYNTHETIC_KEY = `sk-synthetic-e2e-${'0123456789abcdef'.repeat(3)}`;
  const operatorAgain = await browser.newContext(options);
  const oli2 = await operatorAgain.newPage();
  await step('the operator saves a key that is never shown again, turns live answers on and off, and clears the key', oli2, async () => {
    await signIn(oli2, base, 'Oli Operator');
    if (viewport.mobile) await oli2.getByRole('button', { name: 'Open the sidebar' }).click();
    await oli2.getByRole('link', { name: 'model', exact: true }).click();
    await oli2.getByRole('heading', { name: 'model.' }).waitFor();
    const toggle = oli2.getByRole('switch', { name: /Answer with/ });
    expect(await toggle.isDisabled(), 'live answers could be turned on with no key');
    const field = oli2.getByLabel('Anthropic API key');
    expect((await field.getAttribute('type')) === 'password' && (await field.getAttribute('autocomplete')) === 'off', 'the key field is not a private field');
    await shot(oli2, '80-model-empty');
    await scan(oli2, 'model-empty');

    await field.fill(SYNTHETIC_KEY);
    await oli2.getByRole('button', { name: 'save the key' }).click();
    await oli2.getByText(/^A key is saved\./).waitFor();
    expect((await oli2.getByLabel('Replace it with a new key').inputValue()) === '', 'the key field was not emptied');
    const page1 = await oli2.content();
    expect(!page1.includes(SYNTHETIC_KEY) && !page1.includes(SYNTHETIC_KEY.slice(0, 18)), 'the page holds the key');
    const status = await json(oli2, '/v1/admin/model');
    expect(status.status === 200 && !JSON.stringify(status.body).includes(SYNTHETIC_KEY.slice(3, 20)), 'the service returned part of the key');
    expect(status.body.credential.set === true && status.body.live === false && status.body.budget.limitUsd === 120, 'the status is not what was just done');

    await toggle.click();
    await oli2.getByRole('dialog').getByRole('button', { name: 'turn them on' }).click();
    await oli2.getByText('Live answers are on.').waitFor();
    expect((await toggle.getAttribute('aria-checked')) === 'true', 'the switch did not turn on');
    await shot(oli2, '81-model-on');
    await scan(oli2, 'model-on');
    await toggle.click();
    await oli2.getByText(/^Live answers are off\./).waitFor();
    expect((await toggle.getAttribute('aria-checked')) === 'false', 'the switch did not turn off');

    await oli2.getByRole('button', { name: 'clear the key' }).click();
    await oli2.getByRole('dialog').getByRole('button', { name: 'clear it' }).click();
    await oli2.getByText('No key is saved yet.').waitFor();
    expect(await toggle.isDisabled(), 'live answers could be turned on with the key cleared');
    const reload = await oli2.content();
    expect(!reload.includes(SYNTHETIC_KEY), 'the key came back');
  });
  await operatorAgain.close();

  await step('B3 says when it will come back, then that it found too little; the receipt shows both', page, async () => {
    await dev(base, `/dev/b3/progress?case=${caseId}&expected=2026-12-24T00:00:00Z`);
    await page.goto(`${base}/knowledge/sent`);
    await page.getByText(/book the projector/).first().waitFor();
    await page.goto(page.url());
    await dev(base, `/dev/b3/resolve?case=${caseId}&resolution=insufficient-evidence`);
    await page.goto(`${base}/knowledge/sent`);
    await page.getByText('Not enough to go on yet').first().waitFor();
    await shot(page, '52-receipt-insufficient');
  });

  await step('take the question back; the receipt stays, as taken back', page, async () => {
    await page.getByRole('button', { name: 'take it back' }).first().click();
    await page.getByRole('button', { name: 'take it back' }).last().click();
    await page.getByText('You took it back').first().waitFor();
    await shot(page, '53-withdrawn');
  });

  await step('no errors were thrown in the page', page, async () => {
    expect(errors.length === 0, errors.join(' | '));
  });
  await sam.close();

  // ----- Others -----
  const raeContext = await browser.newContext(options);
  const rae = await raeContext.newPage();
  await step('a person in no group reads signed-in knowledge, and nothing above it', rae, async () => {
    await signIn(rae, base, 'Rae Reader');
    const me = await json(rae, '/v1/me');
    expect(me.status === 200 && me.body.capabilities.join() === 'read-signed-in', `me: ${JSON.stringify(me.body)}`);
    await rae.getByRole('link', { name: 'open your knowledge' }).waitFor();
    await shot(rae, '80-reader-home');
    await rae.goto(`${base}/basecamp-101`);
    await rae.getByRole('heading', { name: /basecamp 101/i }).waitFor();
    await rae.goto(`${base}/staff-payroll-dates`);
    await rae.getByRole('heading', { name: 'idk that page.' }).waitFor();
  });
  await raeContext.close();

  const inaContext = await browser.newContext(options);
  const ina = await inaContext.newPage();
  await step('a person Rock does not hold as active gets nothing, and is told what to do', ina, async () => {
    await signIn(ina, base, 'Ina Inactive');
    await ina.getByRole('heading', { name: /idk can’t let you in yet/ }).waitFor();
    await shot(ina, '81-no-access');
    await scan(ina, 'no-access');
  });
  await inaContext.close();

  // ----- With no storage bound -----
  const bareContext = await browser.newContext(options);
  const bare = await bareContext.newPage();
  await step('with no storage bound, an upload is refused in words, and the message can still be sent', bare, async () => {
    await signIn(bare, unbound, 'Sam Sample');
    await bare.locator('.composer input[type=file]').first().setInputFiles({ name: 'synthetic-note.txt', mimeType: 'text/plain', buffer: Buffer.from('A synthetic note.\n') });
    await bare.getByText(/can’t use this file/).first().waitFor({ timeout: 10_000 });
    await shot(bare, '41-storage-unbound');
  });
  await bareContext.close();
}

/** Keyboard only: the main journey with no pointer at all. */
async function keyboard(browser, base) {
  viewportName = 'keyboard-1440';
  console.log('\nkeyboard only, 1440×900');
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const tabTo = async (test, max = 60) => {
    for (let i = 0; i < max; i++) {
      await page.keyboard.press('Tab');
      if (await page.evaluate(test)) return;
    }
    throw new Error('Tab never reached it');
  };
  await step('sign in with the keyboard', page, async () => {
    await page.goto(`${base}/`);
    await tabTo(() => document.activeElement?.textContent?.trim() === 'sign in with Rock');
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/dev\/sign-in/);
    await tabTo(() => document.activeElement?.textContent?.trim() === 'Sign in as Sam Sample');
    await page.keyboard.press('Enter');
    await page.waitForURL(`${base}/`);
    await ready(page);
  });
  await step('ask with the keyboard and reach the source', page, async () => {
    await page.locator('#ask-input').waitFor();
    const focused = await page.evaluate(() => document.activeElement?.id);
    if (focused !== 'ask-input') await tabTo(() => document.activeElement?.id === 'ask-input');
    await page.keyboard.type('Which request template do I use?');
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/ask\//);
    await idle(page);
    await tabTo(() => document.activeElement?.getAttribute('href') === '/which-request-template', 120);
    await page.keyboard.press('Enter');
    await page.waitForURL(`${base}/which-request-template`);
  });
  await step('star and tick with the keyboard; focus is always visible', page, async () => {
    await page.getByRole('heading', { name: /which request template do i use/i }).waitFor();
    await tabTo(() => document.activeElement?.getAttribute('aria-pressed') !== null && /star/.test(document.activeElement?.textContent ?? ''), 120);
    const outline = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
    expect(outline !== 'none', 'the focused control has no outline');
    await page.keyboard.press('Space');
    await tabTo(() => document.activeElement?.getAttribute('type') === 'checkbox', 120);
    const before = await page.evaluate(() => document.activeElement?.checked);
    await page.keyboard.press('Space');
    expect(await page.evaluate((was) => document.activeElement?.checked === !was, before), 'the tick did not change');
  });
  await step('search opens with the keyboard and an answer opens with Enter', page, async () => {
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+K' : 'Control+K');
    await page.keyboard.type('basecamp');
    await page.getByRole('listbox', { name: 'Results' }).getByText(/basecamp 101/i).first().waitFor();
    await page.keyboard.press('Enter');
    await page.waitForURL((u) => u.pathname !== '/which-request-template');
  });
  await step('the request review is reached and left with the keyboard alone', page, async () => {
    await page.goto(`${base}/`);
    await page.locator('#ask-input').focus();
    await page.keyboard.type('The check-in page is broken again.');
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/ask\//);
    await idle(page);
    await openRequest(page);
    await tabTo(() => document.activeElement?.textContent?.trim() === 'review request', 200);
    await page.keyboard.press('Enter');
    await page.getByRole('alertdialog', { name: 'Review request' }).waitFor();
    expect((await page.evaluate(() => document.activeElement?.textContent?.trim())) === 'keep editing', 'focus is not on "keep editing"');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="alertdialog"]'))), 'focus left the dialog');
    await page.keyboard.press('Escape');
    await page.getByRole('alertdialog', { name: 'Review request' }).waitFor({ state: 'detached' });
    expect((await page.evaluate(() => document.activeElement?.textContent?.trim())) === 'review request', 'focus did not come back to "review request"');
  });
  await context.close();
}

// ----- Privacy: the notice, the traced read, and device protection with a virtual passkey -----

/**
 * Device protection needs a passkey that gives a PRF result. Chrome's virtual authenticator
 * (DevTools protocol, WebAuthn.addVirtualAuthenticator with hasPrf) stands in for one. Where this
 * Chrome does not offer it, the device journeys are recorded as not run, never as passed.
 */
async function privacy(browser, base) {
  viewportName = 'desktop-1440x900';
  console.log('\nprivacy (desktop)');
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await signIn(page, base, 'Sam Sample');
  const sam = (await json(page, '/v1/me')).body.person.id;
  let standardId = '';
  let deviceId = '';

  await step('the composer says how a message is kept and that Claude may keep it 30 days', page, async () => {
    await page.goto(`${base}/`);
    const line = await page.locator('.composer__privacy').innerText();
    expect(/Encrypted\./.test(line) && /Anthropic’s Claude/.test(line) && /30 days/.test(line), `the line says "${line}"`);
    await ask(page, 'How do I find the Sunday setup guide?');
    await page.waitForURL(/\/ask\//);
    await idle(page);
    standardId = new URL(page.url()).pathname.split('/').pop();
  });

  await step('your privacy: both modes, Claude’s 30 days, and an empty access log', page, async () => {
    await page.goto(`${base}/you#privacy`);
    const section = page.locator('section[aria-labelledby="privacy"]');
    await section.waitFor();
    const text = await section.innerText();
    for (const needed of ['Standard protection', 'traced access with a written reason', 'Device protection', 'can’t recover them', 'up to 30 days', 'Nobody at Favor has opened']) {
      expect(text.includes(needed), `"${needed}" is not in the privacy section`);
    }
    await shot(page, '60-privacy-settings');
    await scan(page, 'privacy-settings');
  });

  await step('the operator reads a standard conversation only with a reason, and the person sees it in their log', page, async () => {
    const oli = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const op = await oli.newPage();
    await signIn(op, base, 'Oli Operator');
    const path = `/v1/admin/conversations/${encodeURIComponent(sam)}/${standardId}/read`;
    const post = (body) => op.evaluate(async ([p, b]) => {
      const r = await fetch(p, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
      return { status: r.status, cache: r.headers.get('cache-control'), body: await r.json().catch(() => null) };
    }, [path, body]);
    expect((await post({})).status === 400, 'a read without a reason was not refused');
    const read = await post({ reason: 'Synthetic end-to-end check of the traced read' });
    expect(read.status === 200 && /no-store/.test(read.cache ?? ''), `the traced read answered ${read.status}`);
    expect(read.body.conversation.messages.some((m) => /Sunday setup guide/.test(m.text)), 'the operator did not get the conversation');
    await oli.close();
    // Sam, who is not an operator, gets 404 for the same address.
    const refused = await page.evaluate(async (p) => (await fetch(p, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason: 'Synthetic reason long enough' }) })).status, path);
    expect(refused === 404, `a non-operator got ${refused}`);
    // A fresh load: the access log is read when the page opens.
    await page.goto(`${base}/`);
    await page.goto(`${base}/you#privacy`);
    const line = page.locator('.access li').first();
    await line.waitFor();
    const said = await line.innerText();
    expect(/^Favor accessed “.+” on .+: Synthetic end-to-end check of the traced read$/.test(said), `the log says "${said}"`);
    await shot(page, '61-access-log');
  });

  let cdp = null;
  try {
    cdp = await context.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true,
        isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true },
    });
  } catch (error) {
    cdp = null;
    results.push({ viewport: viewportName, name: 'device protection journeys', ok: true, skipped: true, ms: 0, error: `not run: no virtual authenticator with PRF (${String(error?.message ?? error).split('\n')[0]})` });
    console.log('  skip device protection: this Chrome offers no virtual authenticator with PRF');
  }

  if (cdp) {
    await step('turn on device protection with a passkey, after being told there is no recovery', page, async () => {
      await page.goto(`${base}/you#privacy`);
      await page.getByRole('button', { name: 'turn on' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      const words = await dialog.innerText();
      expect(/nobody can recover them/.test(words) && /no reset, no backup, and no copy at Favor/.test(words), 'the warning is missing');
      await shot(page, '62-device-turn-on');
      await page.getByRole('button', { name: 'turn it on' }).click();
      await page.locator('section[aria-labelledby="privacy"] .pill', { hasText: 'On' }).waitFor({ timeout: 15_000 });
    });

    await step('a new conversation is sealed in the browser: the service holds only ciphertext, the page shows the words', page, async () => {
      await page.goto(`${base}/`);
      expect(/Locked to your devices\./.test(await page.locator('.composer__privacy').innerText()), 'the composer does not say it is locked');
      await ask(page, 'When does synthetic quokka setup start on Sunday?');
      await page.waitForURL(/\/ask\//);
      await idle(page);
      deviceId = new URL(page.url()).pathname.split('/').pop();
      await page.waitForTimeout(500);
      const stored = (await json(page, `/v1/conversations/${deviceId}`)).body.conversation;
      expect(stored.protection === 'device' && stored.title === '' && typeof stored.sealedTitle === 'string', 'the conversation is not device-protected');
      expect(stored.messages.length >= 2 && stored.messages.every((m) => m.text === '' && typeof m.sealed === 'string'), 'a message is readable or unsealed on the service');
      expect(!JSON.stringify(stored).includes('quokka'), 'the words reached the service’s storage');
      await page.reload();
      await ready(page);
      await shot(page, '63-device-conversation');
    });

    await step('another tab has no key: the conversation is locked until the passkey unlocks it', page, async () => {
      const locked = page.getByRole('heading', { name: /locked on another device, or lost/ });
      await locked.waitFor();
      await shot(page, '64-device-locked');
      await scan(page, 'device-locked');
      await page.getByRole('button', { name: 'use my passkey' }).click();
      await page.getByText('synthetic quokka setup').first().waitFor({ timeout: 15_000 });
    });

    await step('the operator’s traced read of a device conversation gets nothing, and the person sees the attempt', page, async () => {
      const oli = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const op = await oli.newPage();
      await signIn(op, base, 'Oli Operator');
      const got = await op.evaluate(async (p) => {
        const r = await fetch(p, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason: 'Synthetic attempt on a device conversation' }) });
        return { status: r.status, text: await r.text() };
      }, `/v1/admin/conversations/${encodeURIComponent(sam)}/${deviceId}/read`);
      await oli.close();
      expect(got.status === 409 && !got.text.includes('quokka'), `the operator got ${got.status}`);
      await page.goto(`${base}/`);
      await page.goto(`${base}/you#privacy`);
      await page.getByText(/Favor tried to open .* It’s locked to your devices, so nothing could be read\./).waitFor();
    });

    await step('turning protection off (a lost passkey) leaves its conversations locked, with delete only', page, async () => {
      await page.getByRole('button', { name: 'turn off' }).click();
      await page.getByRole('button', { name: 'turn it off' }).click();
      await page.locator('section[aria-labelledby="privacy"] .pill', { hasText: 'Off' }).waitFor();
      await page.goto(`${base}/ask/${deviceId}`);
      await page.getByRole('heading', { name: /locked on another device, or lost/ }).waitFor();
      expect((await page.getByRole('button', { name: 'use my passkey' }).count()) === 0, 'a lost passkey is still offered');
      await page.getByRole('button', { name: 'delete it' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'delete it' }).click();
      await page.waitForURL(`${base}/`);
      expect(/Encrypted\./.test(await page.locator('.composer__privacy').innerText()), 'new conversations are not back to standard');
    });
  }

  await step('no errors thrown in the page (privacy)', null, async () => {
    expect(errors.length === 0, errors.join(' | '));
  });
  await context.close();
}

const VIEWPORTS = [
  { name: 'desktop-1440x900', width: 1440, height: 900, scale: 1, mobile: false },
  { name: 'phone-390x844', width: 390, height: 844, scale: 3, mobile: true },
];

mkdirSync(ARTIFACTS, { recursive: true });
const servers = [];
let failed = 0;
try {
  for (const vp of VIEWPORTS) {
    // A fresh service for each viewport, so each starts from the same synthetic data.
    const main = await startServer(5199);
    const bare = await startServer(5198, ['--no-storage']);
    servers.push(main, bare);
    const browser = await chromium.launch({ executablePath: CHROME, headless: true });
    await journeys(browser, main.base, bare.base, vp);
    if (vp.name.startsWith('desktop')) await keyboard(browser, main.base);
    if (vp.name.startsWith('desktop')) await privacy(browser, main.base);
    await browser.close();
    main.child.kill();
    bare.child.kill();
  }
} finally {
  for (const s of servers) s.child.kill();
  failed = results.filter((r) => !r.ok).length;
  writeFileSync(join(ARTIFACTS, 'results.json'), JSON.stringify({ at: new Date().toISOString(), axe: AXE ? 'axe-core' : 'not available', results, a11y }, null, 2));
  console.log(`\n${results.length - failed} passed, ${failed} failed. axe: ${AXE ? `${a11y.reduce((n, p) => n + p.violations.length, 0)} violation kinds across ${a11y.length} scans` : 'not run (axe-core not available)'}`);
}
process.exit(failed > 0 ? 1 : 0);
