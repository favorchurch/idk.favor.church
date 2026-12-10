// Starting the page: who is this, and what may they see. Until /v1/me answers, nothing is shown.
// A 401 shows the sign-in screen, which names no article, no title and no count. Then the reads a
// first page needs run together, each already filtered by the service.
import * as api from '../api/client';
import { ApiError, onSignedOut } from '../api/http';
import type { Capability, MeResponse } from '../api/types';
import { remember, setViewer } from '../data/people';
import { setPaths, setTree } from '../data/taxonomy';
import type { Person, Tier } from '../data/types';
import { resetActivity } from '../services/activity';
import { getState, setConversations, setIndex, setPersonal, signedOut, update } from './store';

/** What /v1/me says, as the person the pages already know how to read. */
export function personFrom(me: MeResponse): Person {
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
    owns: caps.has('decide-escalation') || caps.has('endorse') ? (me.owns ?? []) : [],
  };
}

let started = false;

export async function boot(): Promise<void> {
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
    update((s) => ({ ...s, phase: 'unavailable' }));
    return;
  }
  const viewer = personFrom(me);
  setViewer(viewer);
  try {
    const [tree, index, paths, mk, prefs, convs, bc] = await Promise.all([
      api.tree(),
      api.index(),
      api.paths(),
      api.myKnowledge(),
      api.preferences(),
      api.conversations(),
      viewer.idkRock ? api.basecamp().catch(() => ({ connected: false })) : Promise.resolve({ connected: false }),
    ]);
    setTree(tree);
    setPaths(paths);
    remember(index.people);
    update((s) => ({ ...s, viewerId: viewer.id, viewer, basecampConnected: bc.connected, treeAt: s.treeAt + 1 }));
    setIndex(index.articles);
    setPersonal(mk, prefs);
    setConversations(convs.conversations);
    update((s) => ({ ...s, phase: 'ready' }));
  } catch (error) {
    if (error instanceof ApiError && error.signedOut) return;
    update((s) => ({ ...s, phase: 'unavailable' }));
  }
}

/** Reads the tree, the index and the paths again: after a publication, or when the tab comes back. */
export async function refreshKnowledge() {
  if (getState().phase !== 'ready') return;
  const [tree, index, paths] = await Promise.all([api.tree(), api.index(), api.paths()]);
  setTree(tree);
  setPaths(paths);
  remember(index.people);
  setIndex(index.articles);
  update((s) => ({ ...s, treeAt: s.treeAt + 1 }));
}
