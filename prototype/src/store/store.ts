// The prototype's whole "backend": one in-browser store, kept in localStorage so
// flagging, editing and reviewing survive a reload. It calls no service.
//
// In the real application every read here is a server decision. `access.ts`
// holds the visibility rule so the UI never lists what the viewer may not see,
// but hiding in the browser is not the boundary. See the engineering handover.
import { useSyncExternalStore } from 'react';
import { ARTICLES, SEED_CHANGES, SEED_FLAGS } from '../data/articles';
import { person, VISITOR } from '../data/people';
import type { Article, Block, Change, Conversation, Flag, Person, Source } from '../data/types';

const KEY = 'idk-prototype-v1';

export interface State {
  viewerId: string;
  articles: Record<string, Article>;
  flags: Flag[];
  changes: Change[];
  conversations: Conversation[];
  basecampConnected: boolean;
  helpful: Record<string, true>;
  b3: { minimized: boolean; paused: boolean; hatched: boolean };
}

function seed(): State {
  return {
    viewerId: 'staff',
    articles: Object.fromEntries(ARTICLES.map((a) => [a.slug, structuredClone(a)])),
    flags: structuredClone(SEED_FLAGS),
    changes: structuredClone(SEED_CHANGES),
    conversations: [],
    basecampConnected: true,
    helpful: {},
    b3: { minimized: false, paused: false, hatched: false },
  };
}

/**
 * What a saved conversation looks like after a reload. A turn in progress is over, its reply is
 * marked stopped so it can be tried again, and a
 * submission that was in flight goes back to "ready for review": its timer is gone, nothing was
 * filed, and the requester has to confirm again.
 */
export function restore(conversations: Conversation[]): Conversation[] {
  return conversations
    .filter((c) => c.owner)
    .map((c) => ({
      ...c,
      busy: false,
      // A reply cut off by the reload is stopped, not left looking like work in progress.
      messages: c.messages.map((m) =>
        m.streaming || m.steps?.some((s) => s.status === 'running')
          ? {
              ...m,
              streaming: false,
              failed: true,
              text: m.text || 'The reply stopped before it finished.',
              steps: m.steps?.map((s) => (s.status === 'running' ? { ...s, status: 'failed' as const } : s)),
            }
          : m,
      ),
      artifact:
        c.artifact?.state === 'submitting' ? { ...c.artifact, state: 'ready_for_review' as const } : c.artifact,
    }));
}

/**
 * The short answer B3 gives from an article, taken from what was published: the first paragraph
 * that states a fact in bold, else the first paragraph, else the summary. A corrected article can
 * never keep answering with its old text.
 */
export function answerFrom(summary: string, blocks: Block[]): string {
  const paragraphs = blocks.filter((b) => b.t === 'p').map((b) => b.text);
  const pick = paragraphs.find((t) => t.includes('**')) ?? paragraphs[0] ?? summary;
  return pick.replace(/\*\*/g, '');
}

const wordsOf = (text: string) => [...new Set(text.toLowerCase().split(/\W+/).filter((w) => w.length > 2))];

function load(): State {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as State;
      saved.conversations = restore(saved.conversations);
      return { ...seed(), ...saved };
    }
  } catch {
    // Private mode or a corrupt record: start clean.
  }
  return seed();
}

let state = load();
const listeners = new Set<() => void>();

function commit(next: State) {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Storage is a convenience here, never a requirement.
  }
  listeners.forEach((l) => l());
}

export const getState = () => state;
export const update = (fn: (s: State) => State) => commit(fn(state));

export function useStore<T>(select: (s: State) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => select(state),
  );
}

/** `?as=` pins a viewer for one window, so the stage can show several at once. */
function pinnedViewer(): string | null {
  return typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('as');
}

export function viewerOf(s: State): Person {
  return person(pinnedViewer() ?? s.viewerId);
}

export const useViewer = () => person(useStore((s) => pinnedViewer() ?? s.viewerId));

export const today = () => new Date().toISOString().slice(0, 10);
const uid = (p: string) => `${p}-${Math.random().toString(36).slice(2, 8)}`;

export const actions = {
  signIn(id: string) {
    update((s) => ({ ...s, viewerId: id }));
  },
  signOut() {
    update((s) => ({ ...s, viewerId: VISITOR.id }));
  },
  reset() {
    commit({ ...seed(), viewerId: state.viewerId });
  },
  setB3(patch: Partial<State['b3']>) {
    update((s) => ({ ...s, b3: { ...s.b3, ...patch } }));
  },
  setBasecamp(connected: boolean) {
    update((s) => ({ ...s, basecampConnected: connected }));
  },
  markHelpful(slug: string, who: string) {
    update((s) => ({ ...s, helpful: { ...s.helpful, [`${who}:${slug}`]: true } }));
  },
  flag(slug: string, by: string, note: string) {
    update((s) => {
      const article = s.articles[slug];
      if (!article) return s;
      return {
        ...s,
        flags: [...s.flags, { id: uid('flag'), slug, by, at: today(), note, status: 'open' }],
        articles: {
          ...s.articles,
          [slug]: { ...article, history: [...article.history, { at: today(), by, action: 'flagged', note }] },
        },
      };
    });
  },
  /** A question nobody has written the answer to yet. It goes to the editors, attached to no article. */
  reportMissing(by: string, question: string) {
    update((s) => ({
      ...s,
      flags: [...s.flags, { id: uid('flag'), slug: '', by, at: today(), note: question, status: 'open' }],
    }));
  },
  /** An editor's correction. Readers keep the published version until a reviewer publishes. */
  proposeChange(
    slug: string,
    by: string,
    draft: { title: string; summary: string; blocks: Block[]; sources: Source[]; note: string },
  ) {
    update((s) => {
      const article = s.articles[slug];
      if (!article) return s;
      const change: Change = {
        id: uid('change'),
        slug,
        by,
        at: today(),
        status: 'waiting',
        visibility: article.visibility,
        topic: article.topic,
        ...draft,
      };
      return { ...s, changes: [...s.changes.filter((c) => !(c.slug === slug && c.status === 'waiting')), change] };
    });
  },
  /** Publishing is a person's act. The caller has already checked `canPublish`. */
  publish(changeId: string, reviewer: string, note: string) {
    update((s) => {
      const change = s.changes.find((c) => c.id === changeId);
      if (!change) return s;
      const previous = s.articles[change.slug];
      const article: Article = {
        ...(previous ?? {
          slug: change.slug,
          topic: change.topic,
          visibility: change.visibility,
          draftedBy: change.by,
          related: ['basecamp-101'],
          quickLinks: [],
          keywords: [],
          answer: '',
          history: [{ at: change.at, by: change.by, action: 'drafted' as const, note: change.note }],
        }),
        title: change.title,
        summary: change.summary,
        blocks: change.blocks,
        // What B3 says, and what search matches, follow the published text.
        answer: answerFrom(change.summary, change.blocks),
        keywords: [...new Set([...(previous?.keywords ?? []), ...wordsOf(`${change.title} ${change.summary}`)])],
        sources: change.sources.map((src) => ({ ...src, checked: today() })),
        reviewedBy: reviewer,
        reviewedAt: today(),
        updatedAt: today(),
      } as Article;
      article.history = [
        ...article.history,
        ...(previous ? [{ at: change.at, by: change.by, action: 'corrected' as const, note: change.note }] : []),
        { at: today(), by: reviewer, action: 'published' as const, note: note || 'Checked against its sources.' },
      ];
      return {
        ...s,
        articles: { ...s.articles, [change.slug]: article },
        changes: s.changes.map((c) => (c.id === changeId ? { ...c, status: 'published' } : c)),
        flags: s.flags.map((f) => (f.slug === change.slug ? { ...f, status: 'resolved' } : f)),
      };
    });
  },
  sendBack(changeId: string, note: string) {
    update((s) => ({
      ...s,
      changes: s.changes.map((c) => (c.id === changeId ? { ...c, status: 'sent-back', reviewNote: note } : c)),
    }));
  },
  dismissFlag(flagId: string) {
    update((s) => ({ ...s, flags: s.flags.map((f) => (f.id === flagId ? { ...f, status: 'resolved' } : f)) }));
  },
  putConversation(conv: Conversation) {
    update((s) => {
      const exists = s.conversations.some((c) => c.id === conv.id);
      return {
        ...s,
        conversations: exists ? s.conversations.map((c) => (c.id === conv.id ? conv : c)) : [conv, ...s.conversations],
      };
    });
  },
  patchConversation(id: string, fn: (c: Conversation) => Conversation) {
    update((s) => ({ ...s, conversations: s.conversations.map((c) => (c.id === id ? fn(c) : c)) }));
  },
};

export { uid };
