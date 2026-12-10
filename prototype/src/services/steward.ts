// A stand-in for Bananabot's knowledge work. NOTHING HERE IS REAL: no source is read, no article
// is published anywhere, and Bananabot is not contacted or configured. It plays the three ways an
// automatic check can end, on a timer, so the design of each can be judged:
//   the sources still match          -> nothing changes but the "checked" date
//   a source changed, and settles it -> B3 publishes an update on its own
//   B3 must not decide alone         -> it stops and sends the decision to the section's owner
//
// The rules for which is which are PROPOSED in docs/design/stewardship.md, for Opus to formalize.
import type { Block } from '../data/types';
import { actions, getState } from '../store/store';
import { publish, simulate, stop } from './activity';

const PACE = typeof location !== 'undefined' && new URLSearchParams(location.search).has('slow') ? 4 : 1;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms * PACE));
const contextOf = (slug: string) => `article:${slug}`;

export type CheckOutcome = 'match' | 'update' | 'escalate';

/**
 * B3 finds its own last update was wrong and takes it back. The earlier text is published again as
 * a new version, so the record keeps both the mistake and the fix. No person approves this.
 */
export async function runRollBack(slug: string, viewerMaySee = true): Promise<boolean> {
  const article = getState().articles[slug];
  if (!article?.previous || article.watch?.state === 'checking') return false;
  const context = contextOf(slug);
  actions.setWatch(slug, { state: 'checking', reason: 'B3 is checking its last change against the sources.' });
  simulate(context, 'verifying', viewerMaySee);
  await wait(1600);
  simulate(context, 'revising', viewerMaySee);
  await wait(1200);
  const now = getState().articles[slug];
  // Same rule as an update: act only on the version that was read.
  if (!now || now.version !== article.version) {
    actions.setWatch(slug, null);
    simulate(context, 'idle', viewerMaySee);
    return false;
  }
  const done = actions.rollBack(slug, 'B3’s last update did not match the source after all.');
  if (done && viewerMaySee) publish(context, 'published', { ttl: 4500 });
  return done;
}

/** Adds one sentence to the first paragraph, so an automatic update has something to show. */
function withUpdate(blocks: Block[]): Block[] {
  const index = blocks.findIndex((b) => b.t === 'p');
  return blocks.map((b, i) =>
    i === index && b.t === 'p' ? { ...b, text: `${b.text} This paragraph was updated in a simulated check.` } : b,
  );
}

/**
 * Runs one simulated check on an article. `viewerMaySee` is the authorization step the real
 * backend performs before any activity reaches a browser: when it is false, B3 shows nothing.
 */
export async function runCheck(slug: string, outcome: CheckOutcome, viewerMaySee = true) {
  const article = getState().articles[slug];
  if (!article || article.watch?.state === 'checking') return;
  const context = contextOf(slug);
  const count = article.sources.length;
  const sources = count === 1 ? 'The source still matches.' : count === 2 ? 'Both sources still match.' : `All ${count} sources still match.`;

  actions.setWatch(slug, { state: 'checking', reason: 'B3 is checking this article against its sources.' });
  simulate(context, 'reading', viewerMaySee);
  await wait(1600);
  simulate(context, 'verifying', viewerMaySee);
  await wait(1800);

  if (outcome === 'match') {
    actions.recordCheck(slug, sources);
    simulate(context, 'idle', viewerMaySee);
    return;
  }

  if (outcome === 'update') {
    simulate(context, 'revising', viewerMaySee);
    await wait(1800);
    // B3 read one version and wrote against it. If a person or another check published a newer
    // one in the meantime, this result is about text nobody is reading any more. It is thrown
    // away, never merged, and the article is checked again from what readers see now.
    const done = actions.autoUpdate(slug, withUpdate(article.blocks), 'A source changed. Updated to match it and published.', article.version);
    if (!done) {
      actions.setWatch(slug, null);
      simulate(context, 'idle', viewerMaySee);
      return 'stale';
    }
    // Published is earned: it is sent only after the new version is really in front of readers.
    if (viewerMaySee) publish(context, 'published', { ttl: 4500 });
    return 'published';
  }

  simulate(context, 'uncertain', viewerMaySee);
  await wait(900);
  actions.escalate({
    slug,
    topic: article.topic,
    visibility: article.visibility,
    reason: 'conflict',
    summary: `Update “${article.title}” after a source changed.`,
    why: 'Two sources B3 treats as authoritative now disagree. B3 does not choose between them.',
    evidence: article.sources.slice(0, 2).map((src, i) => ({
      source: src.title,
      kind: src.kind,
      says: i === 0 ? 'Says the new thing. (simulated)' : 'Still says the old thing. (simulated)',
    })),
    proposal: {
      title: article.title,
      summary: article.summary,
      blocks: withUpdate(article.blocks),
      sources: article.sources,
      writtenBy: 'b3',
      from: article.version,
    },
  });
  stop(context);
}

/**
 * B3 checks a writer's correction. The writer confirmed sending it, knowing that a pass means it
 * is published without anyone else reading it first. What happens next is set in the prototype
 * controls, so each ending can be shown.
 */
export async function checkContribution(id: string) {
  const s = getState();
  const c = s.contributions.find((x) => x.id === id);
  if (!c || c.status === 'checking') return;
  const context = contextOf(c.slug);
  actions.patchContribution(id, { status: 'checking', outcome: undefined });
  publish(context, 'reading', { ttl: 6000 * PACE });
  await wait(1400);
  publish(context, 'verifying', { ttl: 6000 * PACE });
  await wait(1800);

  const next = getState().nextCheck;
  if (next === 'return') {
    actions.patchContribution(id, {
      status: 'returned',
      outcome: 'B3 could not find this in a source. Say where it is written, and send it again.',
    });
    stop(context);
    return;
  }
  if (next === 'escalate') {
    actions.patchContribution(id, {
      status: 'escalated',
      outcome: 'Your correction and a source B3 trusts say different things. B3 does not pick between them, so the owner of the section decides.',
    });
    actions.escalate({
      slug: c.slug,
      topic: c.topic,
      visibility: c.visibility,
      reason: 'conflict',
      summary: `Publish a correction to “${c.title}”.`,
      why: 'The correction says one thing and a source B3 treats as authoritative says another. B3 does not choose between them.',
      evidence: c.sources.map((src) => ({ source: src.title, kind: src.kind, says: 'Says something different from the correction. (simulated)' })),
      proposal: { title: c.title, summary: c.summary, blocks: c.blocks, sources: c.sources, writtenBy: c.by, from: c.from },
      contributionId: c.id,
      isNew: c.isNew,
    });
    stop(context);
    return;
  }
  // "Published" is said only when something was. A correction that went back to its writer is not.
  if (actions.publishContribution(id)) publish(context, 'published', { ttl: 4500 });
  else stop(context);
}
