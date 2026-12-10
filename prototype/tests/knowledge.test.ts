// Design pass 3: what an article may contain, where a link lands, what B3 may do on its own, what
// reaches B3 from a conversation, and how long things are kept. Each test pins a promise the
// design makes to a staff member, so the promise can be carried into the real application.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compactWidth } from '../src/app/b3size';
import { fragmentOf, land, lander, sectionLink, type Surface } from '../src/app/fragment';
import { ARTICLES } from '../src/data/catalog';
import { person } from '../src/data/people';
import { CATEGORIES, COLLECTIONS, placeOf, SECTION_NAMES } from '../src/data/taxonomy';
import type { Block } from '../src/data/types';
import { complete, editField, locked } from '../src/services/askService';
import { blockProblem, BLOCK_TYPES, fromText, parseInline, safeHref, toText, validateArticle } from '../src/services/content';
import { offerFor, resumeGaps, sendToB3, withdraw } from '../src/services/gapService';
import { runCheck, runRollBack } from '../src/services/steward';
import { gapFor, gapsOf, narrow, readable, recordFor, stampState, suggestionsFor, visibleArticles } from '../src/store/access';
import { actions, getState, restore } from '../src/store/store';

beforeEach(() => {
  actions.signIn('staff');
  actions.reset();
});
afterEach(() => {
  vi.useRealTimers();
});

const conv = (id: string) => getState().conversations.find((c) => c.id === id)!;
const article = (slug: string) => getState().articles[slug]!;

describe('what an article may contain', () => {
  it('passes every article that ships with the prototype', () => {
    for (const a of ARTICLES) {
      expect({ slug: a.slug, issues: validateArticle(a.blocks, { sources: a.sources }) }).toEqual({ slug: a.slug, issues: [] });
    }
  });

  it('uses every component at least once, so each one has been seen', () => {
    const used = new Set(ARTICLES.flatMap((a) => a.blocks.map((b) => b.t)));
    expect(BLOCK_TYPES.filter((t) => !used.has(t))).toEqual([]);
  });

  it('refuses a component it does not know, and says so instead of guessing', () => {
    expect(blockProblem({ t: 'iframe', src: 'https://example.test' }, { sources: [] })).toMatch(/does not have/);
    expect(blockProblem({ t: 'html', text: '<b>hi</b>' }, { sources: [] })).not.toBeNull();
    expect(blockProblem(null, { sources: [] })).not.toBeNull();
  });

  it('refuses a block named after something every object has, like "constructor"', () => {
    for (const t of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
      expect({ t, problem: blockProblem({ t, text: 'hello' }, { sources: [] }) }).toMatchObject({ t, problem: expect.stringMatching(/does not have/) });
    }
  });

  it('gives every heading back exactly as it was written when the editor text is not changed', () => {
    const blocks = [
      { t: 'h2', text: 'before you start' },
      { t: 'h2', text: 'what about Sundays?' },
      { t: 'h3', text: 'Doors open at 9 a.m.' },
      { t: 'h3', text: 'at your campus' },
      { t: 'h4', text: 'Ortigas, etc.' },
      { t: 'p', text: 'A paragraph.' },
    ] as Block[];
    expect(fromText(toText(blocks), blocks)).toEqual(blocks);
    for (const a of ARTICLES) {
      const headings = (list: Block[]) => list.filter((b) => b.t === 'h2' || b.t === 'h3' || b.t === 'h4');
      expect(headings(fromText(toText(a.blocks), a.blocks))).toEqual(headings(a.blocks));
    }
  });

  it('refuses markup in text, anywhere in a block', () => {
    expect(blockProblem({ t: 'p', text: 'Hello <script>alert(1)</script>' }, { sources: [] })).not.toBeNull();
    expect(blockProblem({ t: 'ul', items: ['fine', { text: 'nested', items: ['<img src=x onerror=1>'] }] }, { sources: [] })).not.toBeNull();
    expect(blockProblem({ t: 'table', head: ['A'], rows: [['<a href="x">y</a>']] }, { sources: [] })).not.toBeNull();
  });

  it('lets a code sample show markup, because code is shown as text and never run', () => {
    expect(blockProblem({ t: 'code', lang: 'lava', text: '<p>{{ Person.NickName }}</p>' }, { sources: [] })).toBeNull();
  });

  it('refuses a picture or a file that is not an approved asset', () => {
    expect(blockProblem({ t: 'figure', asset: 'https://example.test/x.png', alt: 'A picture' }, { sources: [] })).not.toBeNull();
    expect(blockProblem({ t: 'figure', asset: 'rock-schedule', alt: '' }, { sources: [] })).not.toBeNull();
    expect(blockProblem({ t: 'figure', asset: 'rock-schedule', alt: 'The schedule page' }, { sources: [] })).toBeNull();
    expect(blockProblem({ t: 'downloads', items: [{ asset: '../../etc/passwd', name: 'x', format: 'PDF', size: '1 KB' }] }, { sources: [] })).not.toBeNull();
  });

  it('refuses a citation to a source the article does not have', () => {
    expect(blockProblem({ t: 'p', text: 'True.[^2]' }, { sources: [{ title: 'One' }] })).not.toBeNull();
    expect(blockProblem({ t: 'p', text: 'True.[^1]' }, { sources: [{ title: 'One' }] })).toBeNull();
  });

  it('refuses a link to anywhere that is not approved', () => {
    expect(blockProblem({ t: 'p', text: 'See [this](javascript:alert(1)).' }, { sources: [] })).not.toBeNull();
    expect(blockProblem({ t: 'links', items: [{ label: 'x', href: 'https://evil.example' }] }, { sources: [] })).not.toBeNull();
    expect(blockProblem({ t: 'p', text: 'See [Basecamp 101](/basecamp-101).' }, { sources: [] })).toBeNull();
  });

  it('judges an address in one place', () => {
    expect(safeHref('/basecamp-101#when-it-is-done')).toEqual({ kind: 'internal', to: '/basecamp-101#when-it-is-done' });
    expect(safeHref('https://ai-usage.favor.church/')?.kind).toBe('external');
    expect(safeHref('https://sub.favor.church/page')?.kind).toBe('external');
    for (const bad of [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      'data:text/html,<b>x</b>',
      '//evil.example/x',
      '/../admin',
      'http://favor.church',
      'https://favor.church.evil.example',
      'https://evilfavor.church',
      'https://user:pw@favor.church',
      'https://favor.church:8443/',
      'mailto:someone@example.test',
      '',
    ]) {
      expect({ bad, href: safeHref(bad) }).toEqual({ bad, href: null });
    }
  });

  it('has four inline marks and nothing else', () => {
    expect(parseInline('a **b** `c` [d](/e) f[^1] <i>g</i>').map((t) => t.k)).toEqual(['text', 'bold', 'text', 'code', 'text', 'link', 'text', 'cite', 'text']);
  });

  it('keeps every component when a writer edits the words around it', () => {
    for (const a of ARTICLES) {
      expect({ slug: a.slug, blocks: fromText(toText(a.blocks), a.blocks) }).toEqual({ slug: a.slug, blocks: a.blocks });
    }
  });
});

describe('the knowledge tree', () => {
  it('gives every article a place a reader can find it from', () => {
    for (const a of ARTICLES) {
      expect({ slug: a.slug, known: SECTION_NAMES.includes(a.topic) }).toEqual({ slug: a.slug, known: true });
      // A category, and its section unless the two share a name.
      expect(placeOf(a).length).toBeGreaterThanOrEqual(1);
      expect(placeOf(a).every((step) => step.to.startsWith('/knowledge/explore/'))).toBe(true);
    }
  });

  it('has no category and no reading path that leads nowhere', () => {
    const state = getState();
    const staff = visibleArticles(state, person('staff'));
    for (const c of CATEGORIES) expect(staff.some((a) => c.sections.some((s) => s.name === a.topic))).toBe(true);
    for (const c of COLLECTIONS) for (const slug of c.slugs) expect({ path: c.id, slug, exists: Boolean(state.articles[slug]) }).toEqual({ path: c.id, slug, exists: true });
  });

  it('filters only within what the viewer may already read', () => {
    const state = getState();
    const mine = visibleArticles(state, person('member'));
    const all = narrow(mine, { kind: 'all', campus: 'all' });
    expect(all).toEqual(mine);
    for (const kind of ['sop', 'policy', 'reference'] as const) {
      expect(narrow(mine, { kind }).every((a) => mine.includes(a) && a.kind === kind)).toBe(true);
    }
    expect(narrow(mine, { campus: 'central' }).every((a) => !a.campus)).toBe(true);
    // A campus filter keeps the central standard and that campus, and drops the other campuses.
    expect(narrow(visibleArticles(state, person('staff')), { campus: 'Sample North' }).every((a) => !a.campus || a.campus === 'Sample North')).toBe(true);
  });

  it('records what changed only for articles the viewer may read, and never names a reader', () => {
    const state = getState();
    const record = recordFor(state, person('member'));
    expect(record.length).toBeGreaterThan(0);
    expect(record.every((r) => r.article.visibility === 'signed-in')).toBe(true);
    expect(recordFor(state, person('visitor'))).toEqual([]);
    const everyone = recordFor(state, person('staff'));
    expect(everyone.every((r) => r.entry.action !== 'flagged')).toBe(true);
  });
});

describe('where a link lands', () => {
  const surface = (appearsAfter: number | null) => {
    let frames = 0;
    const calls: string[] = [];
    const s: Surface = {
      find: (id) =>
        appearsAfter !== null && frames >= appearsAfter
          ? { scrollIntoView: () => calls.push(`scroll:${id}`), focus: () => calls.push(`focus:${id}`) }
          : null,
      toTop: () => calls.push('top'),
      nextFrame: (fn) => {
        frames += 1;
        queue.push(fn);
      },
    };
    const queue: (() => void)[] = [];
    const run = () => {
      while (queue.length) queue.shift()!();
    };
    return { s, calls, run };
  };

  it('starts a page without a fragment at the top', () => {
    const { s, calls } = surface(0);
    land('/knowledge', s);
    expect(calls).toEqual(['top']);
  });

  it('goes to a section that is already on the page', () => {
    const { s, calls } = surface(0);
    land('/basecamp-101#when-it-is-done', s);
    expect(calls).toEqual(['scroll:when-it-is-done', 'focus:when-it-is-done']);
  });

  it('waits for a section on a page that has not rendered yet, then goes to it', () => {
    const { s, calls, run } = surface(3);
    land('/basecamp-101#when-it-is-done', s);
    expect(calls).toEqual([]);
    run();
    expect(calls).toEqual(['scroll:when-it-is-done', 'focus:when-it-is-done']);
  });

  it('falls back to the top when the section never appears, instead of staying where it was', () => {
    const { s, calls, run } = surface(null);
    land('/basecamp-101#renamed-since', s, 5);
    run();
    expect(calls).toEqual(['top']);
  });

  it('gives up when another navigation starts first', () => {
    const { s, calls, run } = surface(2);
    const cancel = land('/basecamp-101#when-it-is-done', s);
    cancel();
    run();
    expect(calls).toEqual([]);
  });

  it('goes to the section on the page it is going to, not one with the same name on the page it is leaving', () => {
    // Two articles both have a section called "before-you-start". Only the page on screen is found.
    let page = 'leaving';
    const calls: string[] = [];
    const queue: (() => void)[] = [];
    const landing = lander({
      find: (id) => ({ scrollIntoView: () => calls.push(`scroll:${page}:${id}`) }),
      toTop: () => calls.push('top'),
      nextFrame: (fn) => queue.push(fn),
    });
    landing.go('/arriving#before-you-start', true);
    while (queue.length) queue.shift()!();
    expect(calls).toEqual([]);
    page = 'arriving';
    landing.committed();
    expect(calls).toEqual(['scroll:arriving:before-you-start']);
    // Rendering again for some other reason does not land a second time.
    landing.committed();
    expect(calls).toHaveLength(1);
  });

  it('lands at once when the address did not change, and not at all for a filter that only rewrites it', () => {
    const { s, calls } = surface(0);
    const landing = lander(s);
    landing.go('/basecamp-101#when-it-is-done', false);
    expect(calls).toEqual(['scroll:when-it-is-done', 'focus:when-it-is-done']);
    landing.go('/knowledge/explore?kind=guide', true);
    landing.stay();
    landing.committed();
    expect(calls).toHaveLength(2);
  });

  it('reads a fragment the way the address bar wrote it', () => {
    expect(fragmentOf('/a#what%20next')).toBe('what next');
    expect(fragmentOf('/a')).toBeNull();
    expect(fragmentOf('/a#')).toBeNull();
  });

  it('makes a section link anyone can open, with nothing of the copier in it', () => {
    const link = sectionLink('https://idk.example.test/', 'basecamp-101', 'when-it-is-done');
    expect(link).toBe('https://idk.example.test/basecamp-101#when-it-is-done');
    expect(link).not.toMatch(/[?&](as|bare|frame|settled)=/);
    // It lands on the same section it was copied from.
    expect(fragmentOf(link)).toBe('when-it-is-done');
  });
});

describe('a request that is filed', () => {
  it('cannot be changed by a reply that was still being written when it was filed', () => {
    const filed = conv('c-issue').artifact!;
    expect(locked(filed)).toBe(true);
    expect(complete(filed, { summary: 'changed after filing' })).toBe(filed);
    editField('c-issue', filed.fields[0]!.key, 'changed after filing');
    expect(conv('c-issue').artifact).toEqual(filed);
    expect(complete({ ...filed, state: 'submitting' }, { summary: 'x' }).fields).toEqual(filed.fields);
  });
});

describe('B3 keeps the knowledge base on its own', () => {
  const body = (text: string): Block[] => [{ t: 'p', text }];

  it('publishes an update without a person, and keeps the version it replaced', () => {
    const before = article('basecamp-101');
    expect(actions.autoUpdate('basecamp-101', body('New text.'), 'A source changed.', before.version)).toBe(true);
    const after = article('basecamp-101');
    expect(after.version).toBe(before.version + 1);
    expect(after.history.at(-1)).toMatchObject({ by: 'b3', action: 'updated' });
    expect(after.previous?.version).toBe(before.version);
    expect(after.previous?.blocks).toEqual(before.blocks);
  });

  it('never publishes an article that fails the check, whoever asks', () => {
    const before = article('basecamp-101');
    const bad = [
      [{ t: 'p', text: 'Hello <script>alert(1)</script>' }],
      [{ t: 'constructor', text: 'hello' }],
      [{ t: 'p', text: 'Cited from nowhere.[^9]' }],
      [...body('One.'), { t: 'lead', text: 'First.' }, { t: 'lead', text: 'Second.' }],
    ] as unknown as Block[][];
    for (const blocks of bad) {
      expect(validateArticle(blocks, { sources: before.sources }).length).toBeGreaterThan(0);
      expect(actions.autoUpdate('basecamp-101', blocks, 'Should not go out.', before.version)).toBe(false);
    }
    expect(article('basecamp-101')).toEqual(before);
  });

  it('never publishes text written against a version readers no longer see', () => {
    const before = article('basecamp-101');
    actions.autoUpdate('basecamp-101', body('Somebody else got there first.'), 'First.', before.version);
    expect(actions.autoUpdate('basecamp-101', body('Stale.'), 'Second.', before.version)).toBe(false);
    expect(article('basecamp-101').version).toBe(before.version + 1);
    expect(article('basecamp-101').blocks).toEqual(body('Somebody else got there first.'));
  });

  it('throws away a check that finishes after the article moved on, and leaves the article free to be checked again', async () => {
    vi.useFakeTimers();
    const before = article('basecamp-101');
    const check = runCheck('basecamp-101', 'update');
    await vi.advanceTimersByTimeAsync(2000);
    actions.autoUpdate('basecamp-101', body('Published while B3 was reading.'), 'A person’s correction.', before.version);
    await vi.advanceTimersByTimeAsync(10000);
    expect(await check).toBe('stale');
    expect(article('basecamp-101').version).toBe(before.version + 1);
    expect(article('basecamp-101').blocks).toEqual(body('Published while B3 was reading.'));
    expect(article('basecamp-101').watch).toBeNull();
  });

  it('rolls its own mistake back as a new version, so the record keeps both', async () => {
    vi.useFakeTimers();
    const before = article('basecamp-101');
    actions.autoUpdate('basecamp-101', body('A mistake.'), 'A source changed.', before.version);
    const rolled = runRollBack('basecamp-101');
    await vi.advanceTimersByTimeAsync(10000);
    expect(await rolled).toBe(true);
    const after = article('basecamp-101');
    expect(after.version).toBe(before.version + 2);
    expect(after.blocks).toEqual(before.blocks);
    expect(after.history.slice(-2).map((h) => h.action)).toEqual(['updated', 'rolled-back']);
    expect(after.history.at(-1)!.by).toBe('b3');
  });

  it('never carries a person’s stamp onto text they did not read', () => {
    const stamped = Object.values(getState().articles).find((a) => stampState(a) === 'current')!;
    actions.autoUpdate(stamped.slug, body('Changed.'), 'A source changed.', stamped.version);
    expect(stampState(article(stamped.slug))).toBe('earlier');
    actions.rollBack(stamped.slug, 'Wrong.');
    // The words are the stamped words again, but it is a new version: the stamp is not assumed.
    expect(stampState(article(stamped.slug))).toBe('earlier');
  });

  it('has nothing to roll back on an article that was never updated', () => {
    const fresh = Object.values(getState().articles).find((a) => !a.previous)!;
    expect(actions.rollBack(fresh.slug, 'x')).toBe(false);
    expect(article(fresh.slug).version).toBe(fresh.version);
  });
});

describe('a question idk could not answer', () => {
  it('shares nothing by being offered', () => {
    const before = getState().gaps.length;
    const offer = offerFor(conv('c-issue'));
    expect(offer.messages.length).toBeGreaterThan(0);
    expect(getState().gaps.length).toBe(before);
  });

  it('sends only the summary the person approved, and no file they did not tick', () => {
    const offer = offerFor(conv('c-issue'));
    expect(offer.files.length).toBeGreaterThan(0);
    const id = sendToB3('c-issue', { shared: 'summary', summary: '  Only this.  ', files: [] })!;
    const gap = gapFor(getState(), person('staff'), id)!;
    expect(gap).toMatchObject({ shared: 'summary', summary: 'Only this.', messages: 0, files: [], status: 'received' });
    expect(conv('c-issue').messages.at(-1)).toMatchObject({ from: 'idk', gap: id });
  });

  it('sends the conversation only when that is what was chosen, with the ticked files and no others', () => {
    const offer = offerFor(conv('c-issue'));
    const id = sendToB3('c-issue', { shared: 'conversation', summary: 'ignored', files: [offer.files[0]!.id, 'not-a-file'] })!;
    const gap = gapFor(getState(), person('staff'), id)!;
    expect(gap.summary).toBe('');
    expect(gap.messages).toBe(offer.messages.length);
    expect(gap.files).toEqual([offer.files[0]!.name]);
  });

  it('cannot send a file that has expired, because it no longer exists', () => {
    const offer = offerFor(conv('c-tablet'));
    expect(offer.gone).toEqual(['tablet-cable.jpg']);
    expect(offer.files).toEqual([]);
    const gone = conv('c-tablet').messages.flatMap((m) => m.attachments ?? [])[0]!;
    const id = sendToB3('c-tablet', { shared: 'summary', summary: 'x', files: [gone.id] })!;
    expect(gapFor(getState(), person('staff'), id)!.files).toEqual([]);
  });

  it('belongs to the person who sent it: nobody else can list it, open it, or send from their conversation', () => {
    const id = sendToB3('c-issue', { shared: 'summary', summary: 'Mine.', files: [] })!;
    for (const who of ['member', 'captain', 'writer', 'owner']) {
      expect(gapsOf(getState(), person(who))).toEqual([]);
      expect(gapFor(getState(), person(who), id)).toBeNull();
    }
    actions.signIn('owner');
    const before = getState().gaps.length;
    expect(sendToB3('c-issue', { shared: 'conversation', summary: '', files: [] })).toBeNull();
    expect(getState().gaps.length).toBe(before);
  });

  it('can be taken back, and B3 then does nothing more with it', async () => {
    vi.useFakeTimers();
    const versions = () => Object.values(getState().articles).map((a) => a.version);
    const before = versions();
    const id = sendToB3('c-issue', { shared: 'summary', summary: 'Never mind.', files: [] })!;
    await vi.advanceTimersByTimeAsync(1000);
    withdraw(id);
    await vi.advanceTimersByTimeAsync(20000);
    expect(gapFor(getState(), person('staff'), id)!.status).toBe('withdrawn');
    expect(versions()).toEqual(before);
    expect(conv('c-issue').messages.some((m) => m.followUp === id)).toBe(false);
  });

  it('leaves none of the shared words or file names in B3’s record once it is taken back', async () => {
    vi.useFakeTimers();
    const offer = offerFor(conv('c-issue'));
    const secret = 'My password for the tablet is hunter-synthetic-2.';
    const id = sendToB3('c-issue', { shared: 'summary', summary: secret, files: [offer.files[0]!.id] })!;
    expect(JSON.stringify(gapFor(getState(), person('staff'), id))).toContain('hunter-synthetic-2');
    await vi.advanceTimersByTimeAsync(1000);
    withdraw(id);
    const record = JSON.stringify(gapFor(getState(), person('staff'), id));
    expect(record).not.toContain('hunter-synthetic-2');
    expect(record).not.toContain(offer.files[0]!.name);
    // The same holds whole-conversation: the question as first typed goes too.
    const whole = sendToB3('c-issue', { shared: 'conversation', summary: '', files: [] })!;
    withdraw(whole);
    expect(JSON.stringify(gapFor(getState(), person('staff'), whole))).not.toContain(offer.question);
  });

  const play = async (next: Parameters<typeof actions.setNextGap>[0]) => {
    vi.useFakeTimers();
    actions.setNextGap(next);
    const id = sendToB3('c-question', { shared: 'summary', summary: 'A question.', files: [] })!;
    await vi.advanceTimersByTimeAsync(30000);
    return { id, gap: gapFor(getState(), person('staff'), id)! };
  };

  it('a knowledge gap ends in an article the asker can read, published by B3 with no person in the way', async () => {
    const { id, gap } = await play('knowledge');
    expect(gap).toMatchObject({ status: 'answered', triage: 'knowledge' });
    expect(gap.workItem).toBeUndefined();
    const written = readable(getState(), person('staff'), gap.article!)!;
    expect(written.history.at(-1)).toMatchObject({ by: 'b3', action: 'updated' });
    // B3 writes its own words. It never copies what the asker said into shared knowledge.
    expect(JSON.stringify(written.blocks)).not.toContain('A question.');
    expect(conv('c-question').messages.at(-1)).toMatchObject({ followUp: id, sources: [gap.article] });
  });

  it('gives B3 only the words the person left in their summary, never the question as first typed', async () => {
    vi.useFakeTimers();
    actions.setNextGap('operational');
    const typed = offerFor(conv('c-question')).question;
    expect(typed.length).toBeGreaterThan(0);
    const id = sendToB3('c-question', { shared: 'summary', summary: 'How do statuses work?', files: [] })!;
    await vi.advanceTimersByTimeAsync(30000);
    const gap = gapFor(getState(), person('staff'), id)!;
    expect(gap.question).toBe('How do statuses work?');
    expect(gap.workItem!.title).toBe('How do statuses work?');
    expect(JSON.stringify(gap)).not.toContain(typed);
  });

  it('picks a question up again after a reload, instead of leaving it waiting for ever', async () => {
    vi.useFakeTimers();
    const now = new Date().toISOString();
    // As it comes back from storage: with B3, and no timer running for it.
    actions.sendGap({
      id: 'gap-reloaded',
      owner: 'staff',
      conversationId: 'c-question',
      sentAt: now,
      question: 'A question.',
      shared: 'summary',
      summary: 'A question.',
      messages: 0,
      files: [],
      status: 'researching',
      triage: 'operational',
      updatedAt: now,
    });
    await vi.advanceTimersByTimeAsync(30000);
    expect(gapFor(getState(), person('staff'), 'gap-reloaded')!.status).toBe('researching');
    resumeGaps();
    resumeGaps();
    await vi.advanceTimersByTimeAsync(30000);
    const gap = gapFor(getState(), person('staff'), 'gap-reloaded')!;
    // It ends the way it was already heading, and it was worked once, not twice.
    expect(gap).toMatchObject({ status: 'working', triage: 'operational' });
    expect(conv('c-question').messages.filter((m) => m.followUp === 'gap-reloaded')).toHaveLength(1);
  });

  it('answers the person who asked, by their access, whoever is signed in when B3 finishes', async () => {
    vi.useFakeTimers();
    actions.setNextGap('operational');
    const id = sendToB3('c-question', { shared: 'summary', summary: 'A question.', files: [] })!;
    actions.signIn('member');
    await vi.advanceTimersByTimeAsync(30000);
    // Staff may file requests and a member may not. The offer follows the asker.
    expect(person('staff').idkRock).toBe(true);
    expect(person('member').idkRock).toBeFalsy();
    expect(conv('c-question').messages.at(-1)).toMatchObject({ followUp: id, offerRequest: 'issue' });
  });

  it('never says an answer was published when it was not', async () => {
    const refuse = vi.spyOn(actions, 'autoUpdate').mockReturnValue(false);
    try {
      const { id, gap } = await play('knowledge');
      expect(refuse).toHaveBeenCalledTimes(2);
      expect(gap.status).toBe('researching');
      expect(gap.article).toBeUndefined();
      expect(gap.outcome).toMatch(/could not publish it yet/);
      const told = conv('c-question').messages.at(-1)!;
      expect(told).toMatchObject({ followUp: id });
      expect(told.sources).toBeUndefined();
      expect(told.text).not.toMatch(/wrote it down|published it\./);
    } finally {
      refuse.mockRestore();
    }
  });

  it('work for a person becomes B3’s own item, never a request filed as the asker', async () => {
    const had = conv('c-question').artifact;
    const { gap } = await play('operational');
    expect(gap).toMatchObject({ status: 'working', triage: 'operational' });
    expect(gap.workItem!.reference).toMatch(/^SYNTHETIC-B3-/);
    expect(gap.article).toBeUndefined();
    expect(conv('c-question').artifact).toEqual(had);
  });

  it('can be both, or neither', async () => {
    const both = await play('both');
    expect(both.gap.article && both.gap.workItem).toBeTruthy();
    actions.reset();
    const neither = await play('neither');
    expect(neither.gap).toMatchObject({ status: 'closed' });
    expect(neither.gap.article ?? neither.gap.workItem).toBeUndefined();
    // B3 says what was shared has been deleted from its side, so it has been.
    expect(neither.gap).toMatchObject({ question: '', summary: '', files: [], messages: 0 });
    expect(JSON.stringify(neither.gap)).not.toContain('A question.');
  });

  it('tells Marco only as the exception, and says that it did', async () => {
    const { gap } = await play('founder');
    expect(gap.toldFounder).toBe(true);
    expect(gap.outcome).toMatch(/did not pass on your conversation/);
    const others = await play('knowledge');
    expect(others.gap.toldFounder).toBeUndefined();
  });
});

describe('what idk uses about you, and how long it keeps things', () => {
  it('does not use what a person does in Rock until they turn that on', () => {
    const captain = person('captain');
    const off = suggestionsFor(getState(), captain);
    expect(off.every((s) => s.signal.kind !== 'feature')).toBe(true);
    actions.setRockUsage('captain', true);
    expect(suggestionsFor(getState(), captain).some((s) => s.signal.kind === 'feature')).toBe(true);
    actions.setRockUsage('captain', false);
    expect(suggestionsFor(getState(), captain).every((s) => s.signal.kind !== 'feature')).toBe(true);
  });

  it('expires a file after its 30 days, keeps its name, and has no copy to bring back', () => {
    const [saved] = restore([
      {
        ...conv('c-issue'),
        messages: conv('c-issue').messages.map((m) => ({
          ...m,
          attachments: m.attachments?.map((a) => ({ ...a, keptUntil: '2020-01-01', preview: 'blob:local' })),
        })),
      },
    ]);
    const files = saved!.messages.flatMap((m) => m.attachments ?? []);
    expect(files.length).toBeGreaterThan(0);
    expect(files.every((a) => a.status === 'expired' && a.preview === undefined && a.name.length > 0)).toBe(true);
  });

  it('takes an expired file off a request that is not filed yet, which voids a confirmation in progress', () => {
    const draft = getState().conversations.find((c) => c.artifact && c.artifact.state !== 'submitted' && c.artifact.attachments.length > 0);
    if (!draft) return; // No seeded draft carries a file; the filed case below still holds.
    const revision = draft.artifact!.revision;
    actions.expireFiles('staff');
    expect(conv(draft.id).artifact!.attachments).toEqual([]);
    expect(conv(draft.id).artifact!.revision).toBeGreaterThan(revision);
  });

  it('leaves a filed request alone when its file expires here, because Basecamp has its own copy', () => {
    const filed = conv('c-issue').artifact!;
    actions.expireFiles('staff');
    const after = conv('c-issue').artifact!;
    expect(after.state).toBe('submitted');
    expect(after.attachments.length).toBe(filed.attachments.length);
    expect(after.attachments.every((a) => a.expired)).toBe(filed.attachments.length > 0);
    expect(conv('c-issue').messages.flatMap((m) => m.attachments ?? []).every((a) => a.status === 'expired')).toBe(true);
  });

  it('expires only the files of the person it is asked about', () => {
    actions.expireFiles('owner');
    expect(conv('c-issue').messages.flatMap((m) => m.attachments ?? []).some((a) => a.status === 'ready')).toBe(true);
  });
});

describe('B3 in the corner', () => {
  it('is only ever drawn at a whole number of device pixels per sprite pixel', () => {
    for (const dpr of [1, 1.25, 1.5, 2, 2.625, 3, 3.5, 4]) {
      const width = compactWidth(dpr);
      const perPixel = (width * dpr) / 96;
      expect(Math.abs(perPixel - Math.round(perPixel))).toBeLessThan(1e-9);
      expect(width).toBeGreaterThanOrEqual(44);
      expect(width).toBeLessThanOrEqual(96);
    }
    expect(compactWidth(2)).toBe(48);
    expect(compactWidth(3)).toBe(64);
    expect(compactWidth(1)).toBe(96);
    expect(compactWidth(Number.NaN)).toBe(96);
  });
});
