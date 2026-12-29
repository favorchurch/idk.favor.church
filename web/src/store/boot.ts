// Starting the page: who is this, and what may they see. Until /v1/me answers, nothing is shown.
// A 401 shows the sign-in screen, which names no article, no title and no count. Then the reads a
// first page needs run together, each already filtered by the service.
import * as api from '../api/client';
import { ApiError, onSignedOut } from '../api/http';
import type { ArticleSummary, BasecampConnection, Capability, MeResponse, TreeResponse } from '../api/types';
import { remember, setViewer } from '../data/people';
import { setPaths, setTree } from '../data/taxonomy';
import type { Person, Tier } from '../data/types';
import { resetActivity } from '../services/activity';
import { forgetDeleted, getState, readPrivacy, setConversations, setIndex, setPersonal, signedOut, update } from './store';

/**
 * What /v1/me says, as the person the pages already know how to read. `owns` is the sections the
 * tree marks as the reader's own, which only matters to someone who may decide there.
 */
export function personFrom(me: MeResponse, owned: string[] = []): Person {
  const caps = new Set<Capability>(me.capabilities);
  const tier: Tier = me.audiences.includes('staff')
    ? 'staff'
    : me.audiences.includes('leaders')
      ? 'leader'
      : me.audiences.includes('signed-in')
        ? 'member'
        : // Signed in, but may read no knowledge: still signed in, never anonymous.
          'member';
  return {
    id: me.person.id,
    name: me.person.name,
    first: me.person.first,
    role: me.person.role,
    tier,
    idkRock: caps.has('request'),
    canWrite: caps.has('contribute'),
    owns: caps.has('decide-escalation') ? owned : [],
  };
}

/** Campuses, as the readable articles name them. Central standards name none. */
const campusesOf = (articles: ArticleSummary[]) => [...new Set(articles.flatMap((a) => (a.campus ? [a.campus] : [])))].sort();

/** The names of the places (categories, sections, subtopics) the tree marked as the reader's own. */
const namesOf = (tree: TreeResponse, ids: string[]) =>
  tree.categories.flatMap((c) => [
    ...(ids.includes(c.id) ? [c.name] : []),
    ...c.sections.flatMap((s) => [
      ...(ids.includes(s.slug) ? [s.name] : []),
      ...s.subs.filter((x) => ids.includes(x.id)).map((x) => x.name),
    ]),
  ]);

let started = false;

export async function boot(): Promise<void> {
  forgetDeleted();
  if (!started) {
    started = true;
    onSignedOut(() => {
      resetActivity();
      signedOut();
    });
  }
  let me: MeResponse;
  try {
    me = await api.me();
  } catch (error) {
    if (error instanceof ApiError && error.signedOut) return; // signedOut() already ran
    // Signed in, but Rock does not hold this person as active: idk has nothing for them.
    if (error instanceof ApiError && error.status === 403 && error.code === 'no_access') {
      update((s) => ({ ...s, phase: 'no-access' }));
      return;
    }
    update((s) => ({ ...s, phase: 'unavailable' }));
    return;
  }
  const caps = new Set(me.capabilities);
  const first = personFrom(me);
  setViewer(first);
  try {
    const none: BasecampConnection = { connected: false };
    // Every read below is the person's own, or already filtered to what they may read. Asking is
    // a capability of its own: without it there are no conversations and no sent questions to read.
    const [tree, index, paths, mk, prefs, convs, gaps, bc, privacy] = await Promise.all([
      api.tree(),
      api.index(),
      api.paths(),
      api.myKnowledge(first.id),
      api.preferences(),
      caps.has('ask') ? api.conversations(first.id) : Promise.resolve({ conversations: [] }),
      // Questions already sent stay the person's to read and take back, even without Ask now.
      api.myGaps(),
      (first.idkRock || me.basecampAvailable === true) ? api.basecamp().catch((error: unknown) => {
        // Signed out meanwhile: boot stops, as for every other read. Anything else: no connection shown.
        if (error instanceof ApiError && error.signedOut) throw error;
        return none;
      }) : Promise.resolve(none),
      // Device protection and the access log. Absent where the service does not offer them.
      caps.has('ask') ? readPrivacy() : Promise.resolve({ privacy: null, known: true }),
    ]);
    const viewer = personFrom(me, namesOf(tree, tree.owned ?? []));
    setViewer(viewer);
    setTree({ ...tree, campuses: campusesOf(index.articles) });
    setPaths(paths);
    remember(index.people);
    update((s) => ({
      ...s,
      viewerId: viewer.id,
      viewer,
      capabilities: [...me.capabilities],
      basecampAvailable: me.basecampAvailable,
      basecampFiling: me.basecampFiling,
      viewRoles: me.viewRoles,
      favorSkillsUrl: me.favorSkillsUrl,
      connectAi: me.connectAi,
      basecampConnected: bc.connected,
      basecampReconnect: bc.reconnect === true,
      basecampUnavailable: bc.unavailable ?? null,
      privacy: privacy.privacy,
      privacyUnknown: !privacy.known,
      treeAt: s.treeAt + 1,
    }));
    setIndex(index.articles);
    setPersonal(mk, prefs);
    setConversations(convs.conversations);
    update((s) => ({ ...s, gaps: gaps.gaps, phase: 'ready' }));
  } catch (error) {
    if (error instanceof ApiError && error.signedOut) return;
    update((s) => ({ ...s, phase: 'unavailable' }));
  }
}

/** Reads the tree, the index and the paths again: after a publication, or when the tab comes back. */
export async function refreshKnowledge() {
  if (getState().phase !== 'ready') return;
  const [tree, index, paths] = await Promise.all([api.tree(), api.index(), api.paths()]);
  setTree({ ...tree, campuses: campusesOf(index.articles) });
  setPaths(paths);
  remember(index.people);
  setIndex(index.articles);
  update((s) => ({ ...s, treeAt: s.treeAt + 1 }));
}
