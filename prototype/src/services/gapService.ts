// A stand-in for what Bananabot does with a question it is sent. NOTHING HERE IS REAL: nothing
// leaves the browser, Bananabot is not contacted, no Basecamp item is opened, and no Google Chat
// message is sent. It plays each way a question can end, on a timer, so the design of consent,
// receipt, status and follow-up can be judged. The outcome is picked in the prototype controls.
//
// The rules it acts out are PROPOSED in docs/design/knowledge-gaps.md:
//   - A question reaches B3 only after its asker read exactly what would go, and confirmed.
//   - B3 decides what it is: a gap in the knowledge base, work for a person, both, or neither.
//   - An article B3 writes from it never quotes the asker and never names them.
//   - A work item B3 opens is B3's own, under bananabot@favor.church. It is not a request from
//     the asker, and it is never filed in the asker's name.
import type { Attachment, Conversation, Gap, GapTriage, Message } from '../data/types';
import { readable } from '../store/access';
import { person } from '../data/people';
import { actions, getState, uid, viewerOf } from '../store/store';
import { publish, stop } from './activity';
import { contextOf, shorten } from './askService';

const PACE = typeof location !== 'undefined' && new URLSearchParams(location.search).has('slow') ? 4 : 1;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms * PACE));

export interface Offer {
  question: string;
  /** The summary the person may edit before sending. */
  summary: string;
  /** Every message in the conversation, as it would be shared. */
  messages: Pick<Message, 'from' | 'text'>[];
  /** Files that still exist, and so could be included. */
  files: Pick<Attachment, 'id' | 'name' | 'size' | 'kind'>[];
  /** Files that have expired. They cannot be sent, because they no longer exist. */
  gone: string[];
}

/** What could be shared from this conversation. Building it shares nothing. */
export function offerFor(conv: Conversation): Offer {
  const asked = conv.messages.findLast((m) => m.from === 'you');
  const question = asked?.text || conv.title;
  const files = conv.messages.flatMap((m) => m.attachments ?? []);
  return {
    question,
    summary: `I asked: “${shorten(question, 200)}” idk had no article that answers it.`,
    messages: conv.messages.filter((m) => m.text && !m.gap && !m.followUp).map(({ from, text }) => ({ from, text })),
    files: files.filter((a) => a.status === 'ready').map(({ id, name, size, kind }) => ({ id, name, size, kind })),
    gone: files.filter((a) => a.status === 'expired').map((a) => a.name),
  };
}

export interface Choice {
  shared: Gap['shared'];
  summary: string;
  /** Ids of the files the person ticked. Nothing is included unless it is here. */
  files: string[];
}

/**
 * Sends a question to B3. Called only from the confirm button of the consent sheet, with exactly
 * what the sheet showed. Returns the receipt's id.
 */
export function sendToB3(conversationId: string, choice: Choice): string | null {
  const s = getState();
  const viewer = viewerOf(s);
  const conv = s.conversations.find((c) => c.id === conversationId && c.owner === viewer.id);
  if (!conv) return null;
  const offer = offerFor(conv);
  const id = uid('gap');
  const now = new Date().toISOString();
  actions.sendGap({
    id,
    owner: viewer.id,
    conversationId,
    sentAt: now,
    // B3's record holds only what the sheet showed and the person confirmed. With a summary, that
    // is the summary as they left it: the question as first typed may say more than they chose to share.
    question: choice.shared === 'summary' ? shorten(choice.summary.trim(), 140) : offer.question,
    shared: choice.shared,
    summary: choice.shared === 'summary' ? choice.summary.trim() : '',
    messages: choice.shared === 'conversation' ? offer.messages.length : 0,
    // Only files that exist, and only the ones ticked.
    files: offer.files.filter((f) => choice.files.includes(f.id)).map((f) => f.name),
    status: 'received',
    triage: null,
    updatedAt: now,
  });
  actions.patchConversation(conversationId, (c) => ({
    ...c,
    updatedAt: now,
    messages: [...c.messages, { id: uid('m'), from: 'idk', text: 'Sent to B3.', gap: id }],
  }));
  void work(id);
  return id;
}

const stillOpen = (id: string) => {
  const g = getState().gaps.find((x) => x.id === id);
  return g && g.status !== 'withdrawn' ? g : null;
};

const TRIAGE_WORDS: Record<GapTriage, string> = {
  knowledge: 'This is a gap in the knowledge base. B3 is looking for a source that answers it.',
  operational: 'This is work for a person, not a missing article. B3 is writing it up for Tech.',
  both: 'This is two things: a missing article, and work for a person. B3 is doing both.',
  neither: 'B3 is checking whether this is something Favor’s knowledge or Tech covers.',
};

/** Questions B3 is working on right now, so one is never worked twice at once. */
const working = new Set<string>();

/**
 * Picks up questions that were with B3 when the page closed. Their timers went with the page, so
 * without this a question sent just before a reload would wait for ever. One B3 passed to a
 * person is left alone: it is waiting for that person, not for a timer.
 */
export function resumeGaps() {
  for (const g of getState().gaps) {
    if ((g.status === 'received' || g.status === 'researching') && !g.toldFounder) void work(g.id, true);
  }
}

/** Plays B3's side: received, triaged, then one of the endings. */
async function work(id: string, resumed = false) {
  if (working.has(id)) return;
  working.add(id);
  try {
    await play(id, resumed);
  } finally {
    working.delete(id);
  }
}

async function play(id: string, resumed: boolean) {
  const first = stillOpen(id);
  if (!first) return;
  const context = contextOf(first.conversationId);
  // A question picked up again keeps the kind of answer it was already heading for.
  const next = resumed && first.triage ? first.triage : getState().nextGap;
  const triage: GapTriage = next === 'founder' ? 'knowledge' : next;

  publish(context, 'reading', { ttl: 9000 * PACE });
  await wait(2200);
  if (!stillOpen(id)) return stop(context);
  actions.patchGap(id, { status: 'researching', triage, outcome: TRIAGE_WORDS[triage] });
  publish(context, 'researching', { ttl: 9000 * PACE });
  await wait(3200);
  const gap = stillOpen(id);
  if (!gap) return stop(context);

  const s = getState();
  // The person who asked, whoever is signed in by the time B3 finishes. What B3 may point them
  // to, and what it may offer them, is decided by their access and nobody else's.
  const viewer = person(gap.owner);
  const say = (text: string, extra: Partial<Message> = {}) =>
    actions.patchConversation(gap.conversationId, (c) => ({
      ...c,
      updatedAt: new Date().toISOString(),
      messages: [...c.messages, { id: uid('m'), from: 'idk', text, followUp: id, ...extra }],
    }));

  if (next === 'founder') {
    // B3 has no source it may read, so it asks the one person who can say. Exceptional, and said so.
    actions.patchGap(id, {
      status: 'researching',
      toldFounder: true,
      outcome: 'No source B3 can read answers this, so B3 asked Marco in Google Chat. B3 put the question in its own words. It did not pass on your conversation.',
    });
    publish(context, 'uncertain', { ttl: 5000 });
    return;
  }

  // An article this person may read, so the answer never lands somewhere they cannot open.
  const home = ['who-to-ask', 'where-things-live'].map((slug) => readable(s, viewer, slug)).find((a) => a !== null);
  const item = { reference: `SYNTHETIC-B3-${String(8 + s.gaps.length).padStart(4, '0')}`, title: shorten(gap.question, 60), openedAt: new Date().toISOString() };

  let article: string | undefined;
  if ((triage === 'knowledge' || triage === 'both') && home) {
    publish(context, 'drafting', { ttl: 6000 * PACE });
    await wait(1600);
    if (!stillOpen(id)) return stop(context);
    // What B3 adds is its own writing, from its sources. It never quotes the asker or names them.
    // Written against the article as it is now. If it changed while B3 was drafting, B3 reads it
    // again and tries once more, and never says it published when it did not.
    for (let tries = 0; tries < 2 && !article; tries += 1) {
      const now = readable(getState(), viewer, home.slug);
      if (!now) break;
      const published = actions.autoUpdate(
        now.slug,
        [
          ...now.blocks,
          { t: 'h2', text: 'added after a reader asked' },
          { t: 'p', text: 'This section was added in a simulated answer to a question a reader sent to B3. A real one would hold the answer, from a source.' },
        ],
        'A reader’s question showed something was missing. Added a section that answers it.',
        now.version,
      );
      if (published) article = now.slug;
    }
  }

  if ((triage === 'knowledge' || triage === 'both') && !article) {
    // Nothing reached readers, so this is not answered. It stays with B3, and the asker is told the truth.
    const item_ = triage === 'both' ? item : undefined;
    actions.patchGap(id, {
      status: 'researching',
      workItem: item_,
      outcome: item_
        ? 'B3 has the answer and could not publish it yet. It will try again. B3 opened a work item for the rest under its own name.'
        : 'B3 has the answer and could not publish it yet. It will try again.',
    });
    say(
      `B3 found the answer and could not publish it yet, so there is no article to show you. It is still with B3, and you will hear here when it is out.${
        item_ ? '\n\nPart of this needs a person, so B3 opened a work item for Tech **under its own name**. That is B3’s to-do, not a request from you.' : ''
      }`,
    );
    stop(context);
  } else if (triage === 'knowledge') {
    actions.patchGap(id, { status: 'answered', article, outcome: 'B3 found the answer and wrote it into an article, so the next person finds it.' });
    say('B3 found the answer, and wrote it down so the next person who asks gets it straight away.\n\nIt is in the article below. B3 checked it against its sources and published it. No person has stamped it.', {
      sources: article ? [article] : undefined,
    });
    publish(context, 'published', { ttl: 4500 });
  } else if (triage === 'operational') {
    actions.patchGap(id, { status: 'working', workItem: item, outcome: 'This needed a person, so B3 opened a work item for Tech under its own name.' });
    say('B3 looked into this. It is not a missing article: it is work for a person.\n\nSo B3 opened a work item for Tech, **under its own name**. That is B3’s to-do, not a request from you, and nothing was filed as you.\n\nIf you want your own request about it, start one here. You confirm it before it is filed.', {
      offerRequest: viewer.idkRock ? 'issue' : undefined,
    });
    stop(context);
  } else if (triage === 'both') {
    actions.patchGap(id, { status: 'answered', article, workItem: item, outcome: 'B3 wrote the answer into an article, and opened a work item for the rest under its own name.' });
    say('B3 looked into this, and it was two things.\n\nThe answer was missing from the knowledge base, so B3 wrote it into the article below.\n\nPart of it needs a person, so B3 also opened a work item for Tech **under its own name**. That is B3’s to-do, not a request from you.', {
      sources: article ? [article] : undefined,
    });
    publish(context, 'published', { ttl: 4500 });
  } else {
    // "Deleted from B3's side" has to be true of the record: the words and file names go with it.
    actions.patchGap(id, { status: 'closed', question: '', summary: '', files: [], messages: 0, outcome: 'B3 looked, and this is not something Favor’s knowledge base or Tech covers. Nothing was written or opened.' });
    say('B3 looked into this, and it is not something Favor’s knowledge base or Tech covers. B3 did not write anything or open anything.\n\nWhat you shared has been deleted from B3’s side. Your conversation is still here.');
    stop(context);
  }
}

/** Takes a question back. B3 stops, and what was shared is deleted from its side. */
export function withdraw(id: string) {
  const s = getState();
  const gap = s.gaps.find((g) => g.id === id);
  if (!gap) return;
  actions.withdrawGap(viewerOf(s).id, id);
  stop(contextOf(gap.conversationId));
}
