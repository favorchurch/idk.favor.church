// The Basecamp request beside a conversation. Every guarantee of the existing Ask Rock page holds:
//   - "Submit to Basecamp" only asks the service what would be filed. Filing takes a second,
//     explicit yes, given to exactly what the service said: destination, acting-as, files.
//   - Any edit voids the confirmation. The service bumps the revision and clears it too.
//   - "Submitted" appears only with the service's verified receipt. If the service cannot tell
//     whether Basecamp has it, the request says "check status" and nothing can file it again.
import * as api from '../api/client';
import { ApiError } from '../api/http';
import type { Confirmation } from '../api/types';
import type { Artifact, Conversation } from '../data/types';
import { actions, getState, uid } from '../store/store';
import { contextOf, locked } from './ask';
import { publish } from './activity';

type WithFingerprint = Artifact & { fingerprint?: string };
const fingerprintOf = (a: Artifact) => (a as WithFingerprint).fingerprint ?? '';

const artifactOf = (id: string) => getState().conversations.find((c) => c.id === id)?.artifact ?? null;

function setArtifact(id: string, fn: (a: Artifact) => Artifact | null) {
  actions.patchConversation(id, (c: Conversation) => (c.artifact ? { ...c, artifact: fn(c.artifact), updatedAt: new Date().toISOString() } : c));
}

/**
 * Why the service would not file, by the short names it gives in a refusal's detail. Each says what
 * to do; a name not here is not shown as it is.
 */
const BLOCKERS: Record<string, string> = {
  'draft-invalid': 'Something in the request is not filled in the way its form needs. Check the fields.',
  'acting-person-is-not-requester': 'Only the person who asked can file this request.',
  'template-source-changed': 'The request form changed since you read it. Read the request again, then file it.',
  'unknowns-outstanding': 'idk still has questions about this request. Answer them in the conversation first.',
  'required-field-missing': 'A field the request needs is empty. Fill it in first.',
  'attestation-not-stated-by-requester': 'A confirmation only you can give is still missing. Say it in the conversation.',
  'not-confirmed': 'The request changed after you checked it. Read it again before you file it.',
  'confirmed-by-someone-else': 'The request changed after you checked it. Read it again before you file it.',
  'confirmation-stale': 'The request changed after you checked it. Read it again before you file it.',
};

/** Refusals the service sends as a code alone. Each says what to change: the same request would only be refused again. */
const CODES: Record<string, string> = {
  attachment_expired: 'A file in this request passed its 30 days, so it cannot go. Read the request again without it.',
  not_confirmed: BLOCKERS['not-confirmed']!,
  template_gone: 'This kind of request is no longer offered here. Copy it into Basecamp the usual way.',
};

/** Words for a refusal, safe to show. */
function said(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  if (error.detail.length) {
    const named = error.detail.filter((d) => /^[a-z]+(-[a-z]+)+$/.test(d));
    if (named.length === 0) return error.detail.join(' ');
    // Codes, not words: say each once, in words, and drop any this page does not know.
    const words = [...new Set(named.map((d) => BLOCKERS[d]).filter((w): w is string => w !== undefined))];
    return words.length ? words.join(' ') : fallback;
  }
  return CODES[error.code] ?? fallback;
}

/** Edits waiting for the one before them, per conversation, so each is sent with the revision it follows. */
const edits = new Map<string, Promise<void>>();

/** The requester typed this, so it becomes requester-stated. The service bumps the revision. */
export function editField(id: string, key: string, value: string): Promise<void> {
  const a = artifactOf(id);
  if (!a || locked(a)) return Promise.resolve();
  setArtifact(id, (x) => ({
    ...x,
    fields: x.fields.map((f) => (f.key === key ? { ...f, value, provenance: value ? 'requester-stated' : null } : f)),
  }));
  const queued = (edits.get(id) ?? Promise.resolve()).then(() => save(id, key, value, a));
  edits.set(id, queued);
  void queued.finally(() => {
    if (edits.get(id) === queued) edits.delete(id);
  });
  return queued;
}

async function save(id: string, key: string, value: string, before: Artifact) {
  // The revision now on screen: an edit or a reply that landed meanwhile has moved it on.
  const current = artifactOf(id) ?? before;
  if (locked(current)) return;
  try {
    const next = await api.editRequest(id, current.revision, { [key]: value });
    // A reply's newer draft may have landed while this answer was on its way: an older one does not replace it.
    setArtifact(id, (x) => (locked(x) || (x.draftId === next.draftId && x.revision > next.revision) ? x : next));
  } catch (error) {
    if (error instanceof ApiError && error.signedOut) {
      setArtifact(id, () => before);
      return;
    }
    // Read the request as the service holds it, so the next edit is sent with the right revision.
    const fresh = await api.conversation(id).then((c) => c.artifact).catch(() => null);
    setArtifact(id, () => fresh ?? before);
    // A step the service still asks for (a status check, connecting Basecamp) stays on the request:
    // the refused edit is not what the person has to deal with first.
    setArtifact(id, (x) => (x.problem && x.problem.action !== 'none' && x.problem.action !== 'retry'
      ? x
      : { ...x, problem: { message: said(error, 'That change did not save. Try it again.'), action: 'none' } }));
  }
}

/**
 * Asks the service what would be filed, for the revision on screen. Returns its answer, which the
 * confirmation shows word for word, or null if the request changed and must be read again.
 */
export async function confirm(id: string): Promise<Confirmation | null> {
  // An edit still on its way would move the revision on: confirm what it leaves, not what was before it.
  await edits.get(id)?.catch(() => {});
  // A file that passed its 30 days comes off first; that is a change, and voids this.
  actions.sweepFiles();
  const a = artifactOf(id);
  if (!a || a.state !== 'ready_for_review') return null;
  try {
    const c = await api.confirmRequest(id, a.revision, fingerprintOf(a));
    const now = artifactOf(id);
    return now && now.revision === a.revision && c.revision === a.revision ? c : null;
  } catch (error) {
    if (error instanceof ApiError && error.code === 'not_connected') {
      // Filed as the person or not at all: without their Basecamp connection there is nothing to confirm.
      setArtifact(id, (x) => ({ ...x, state: 'action_required', problem: { message: said(error, 'Connect your Basecamp account so the request is filed as you.'), action: 'reconnect' } }));
    } else if (error instanceof ApiError && error.code === 'not_ready') {
      setArtifact(id, (x) => ({ ...x, problem: { message: 'idk can’t file this kind of request from here yet. Copy it into Basecamp the usual way.', action: 'none' } }));
    } else if (error instanceof ApiError && error.status === 409) {
      // Show the request as the service now holds it, so the next confirmation is for that one, not the old.
      const fresh = await api.conversation(id).then((c) => c.artifact).catch(() => null);
      if (fresh) setArtifact(id, () => fresh);
      setArtifact(id, (x) => ({ ...x, problem: { message: 'The request changed. Read it again before you file it.', action: 'none' } }));
    } else if (!(error instanceof ApiError && error.signedOut)) {
      // Anything else is said too, so the button never just stops with nothing on the page.
      setArtifact(id, (x) => ({ ...x, problem: { message: said(error, 'idk couldn’t check this request just now. Nothing was filed, so you can try again.'), action: 'none' } }));
    }
    return null;
  }
}

/**
 * Files exactly what was confirmed. Checked again at the last moment: if a file expired since,
 * the request is not the one that was confirmed, so nothing is filed.
 */
export async function submit(id: string, confirmation: Confirmation) {
  actions.sweepFiles();
  const a = artifactOf(id);
  if (!a || a.state !== 'ready_for_review' || a.revision !== confirmation.revision) return;
  setArtifact(id, (x) => ({ ...x, state: 'submitting', problem: null }));
  publish(contextOf(id), 'verifying', { ttl: 8000 });
  try {
    const r = await api.submitRequest(id, { revision: confirmation.revision, fingerprint: confirmation.fingerprint, idempotencyKey: uid('file') }, a);
    applyFiling(id, r.outcome, r.artifact);
  } catch (error) {
    if (error instanceof ApiError && error.signedOut) return;
    if (error instanceof ApiError && error.code === 'filing_disabled') {
      // Filing is switched off in this deployment. Nothing was sent; the request is kept as it was.
      setArtifact(id, () => ({ ...a, state: 'action_required', problem: { message: said(error, 'Filing to Basecamp is not switched on here. Your request is kept; you can file it by hand.'), action: 'none' } }));
      return;
    }
    if (error instanceof ApiError && error.code === 'not_connected') {
      // Filed as the person or not at all: their Basecamp connection is gone, so they connect it first.
      setArtifact(id, (x) => ({ ...x, state: 'action_required', problem: { message: said(error, 'Connect your Basecamp account so the request is filed as you.'), action: 'reconnect' } }));
      return;
    }
    if (error instanceof ApiError && error.code === 'filing_unresolved') {
      // An earlier filing of this request has no answer yet: Basecamp may have it. Check before anything else.
      setArtifact(id, (x) => ({
        ...x,
        state: 'action_required',
        problem: { message: 'idk could not tell whether Basecamp got this. Check its status before doing anything else.', action: 'check_status' },
      }));
      return;
    }
    if (error instanceof ApiError && (error.code === 'already_filed' || error.code === 'locked')) {
      // Filed already, or being filed: the request is shown as the service holds it, never as not filed.
      await recover(id);
      return;
    }
    if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408) {
      // The service refused before sending anything: the request is as it was, and says why.
      setArtifact(id, (x) => ({ ...x, state: 'action_required', problem: { message: said(error, 'This was not filed.'), action: error.code === 'basecamp_disconnected' ? 'reconnect' : 'retry' } }));
      return;
    }
    // A timeout or a lost connection: Basecamp may or may not have it. Nothing files again until checked.
    setArtifact(id, (x) => ({
      ...x,
      state: 'action_required',
      problem: { message: 'idk could not tell whether Basecamp got this. Check its status before doing anything else.', action: 'check_status' },
    }));
  }
}

function applyFiling(id: string, outcome: 'filed' | 'uncertain' | 'refused', artifact: Artifact) {
  // Only a verified receipt counts as filed. Anything else is shown as the service says it is.
  if (outcome === 'filed' && artifact.state === 'submitted' && artifact.receipt) {
    setArtifact(id, () => artifact);
    publish(contextOf(id), 'published', { ttl: 4500 });
    return;
  }
  if (outcome === 'uncertain') {
    setArtifact(id, () => ({
      ...artifact,
      state: 'action_required',
      receipt: null,
      problem: artifact.problem ?? { message: 'idk could not tell whether Basecamp got this. Check its status before doing anything else.', action: 'check_status' },
    }));
    return;
  }
  setArtifact(id, () => ({ ...artifact, receipt: artifact.state === 'submitted' ? artifact.receipt : null }));
}

/** Reconciles an uncertain filing against Basecamp, and shows what the service found. */
export async function checkStatus(id: string) {
  const a = artifactOf(id);
  if (!a) return;
  try {
    const r = await api.requestStatus(id, a);
    applyFiling(id, r.outcome, r.artifact);
  } catch {
    // Still unknown. The "check status" action stays.
  }
}

/** After reconnecting Basecamp, the draft is read again from the service. */
export async function recover(id: string) {
  const c = await api.conversation(id).catch(() => null);
  if (c?.artifact) setArtifact(id, () => c.artifact);
}
