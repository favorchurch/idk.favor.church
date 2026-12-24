// A turn, as the service streams it. The person's message and idk's reply get their ids from the
// service's first event, and from then on every event names the reply it belongs to. A reply is
// only ever changed by its own id, never as "the last message from idk": B3 can come back about an
// earlier question while a turn is running, and that message is B3's, not this reply.
//
// NO MODEL IS CALLED FROM HERE. The service decides what idk says, through its model gateway.
import * as api from '../api/client';
import { ApiError } from '../api/http';
import type { TurnEvent } from '../api/types';
import type { Artifact, Attachment, Conversation, Message, RequestKind, RequestOffer } from '../data/types';
import { actions, devicePreferred, getState, loadConversation, loadPrivacy, onSignedOut, pastKeep, uid } from '../store/store';
import { kindOfStep, publish, stop } from './activity';
import { serverIdOf } from './attachments';
import * as device from './device';

export const contextOf = (id: string) => `conversation:${id}`;

/** What the composer is filled with when someone moves from a question to a request. */
export const REQUEST_OPENER: Record<RequestKind, { label: string; text: string }> = {
  issue: { label: 'report an issue', text: "Something isn't working: " },
  feature: { label: 'request a feature', text: "I'd like a new feature or a change: " },
  form: { label: 'start a form request', text: 'I need a form for ' },
  email: { label: 'start an email request', text: 'I need an email sent to ' },
  app: { label: 'request an app', text: "I'd like to request an app that " },
};

/** The five request starters, in the order of the original Ask Rock page. They open the sentence. */
export const STARTERS: { kind: RequestKind; label: string; text: string }[] = [
  { kind: 'issue', label: 'report an issue', text: REQUEST_OPENER.issue.text },
  { kind: 'feature', label: 'request a feature', text: REQUEST_OPENER.feature.text },
  { kind: 'form', label: 'request a form', text: REQUEST_OPENER.form.text },
  { kind: 'email', label: 'request an email', text: REQUEST_OPENER.email.text },
  { kind: 'app', label: 'request an app', text: REQUEST_OPENER.app.text },
];

/** Being filed, or filed. From here the request lives in Basecamp, and idk changes nothing about it. */
export const locked = (artifact: Pick<Artifact, 'state'> | null | undefined) =>
  artifact?.state === 'submitting' || artifact?.state === 'submitted';

/** Cut at a word, and say so with an ellipsis. */
export function shorten(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max).replace(/\s+\S*$/, '')}…`;
}

/**
 * Starts a conversation on the service. Its title is the person's first words, cut at a word. With
 * nothing said yet (a file added first), the service titles it from the first message instead.
 */
export async function startConversation(text: string, files: Pick<Attachment, 'name'>[] = []): Promise<string> {
  // Read whether this must be device-protected now, not as it was when the tab opened: protection
  // may have been turned on or off in another tab or on another device since. A failed read keeps
  // what the tab knew, and after one with nothing known, nothing starts rather than guess "standard".
  await loadPrivacy();
  if (getState().privacyUnknown) throw new PrivacyUnknownError();
  const conv = devicePreferred(getState())
    ? await api.startDeviceConversation(await deviceKeyForNew())
    : await api.startConversation(shorten(text || files[0]?.name || '', 64));
  actions.putConversation({ ...conv, messages: conv.messages ?? [], busy: false });
  return conv.id;
}

/** Starting refused: whether the conversation must be device-protected could not be read. */
export class PrivacyUnknownError extends Error {
  constructor() {
    super('privacy_unknown');
  }
}

/**
 * Device protection is on: a new conversation is sealed with a passkey unlocked in this tab, and
 * the person is asked for one if none is. If that fails nothing is started, and the caller says so:
 * it never quietly falls back to standard protection.
 */
async function deviceKeyForNew(): Promise<string> {
  const active = (getState().privacy?.deviceKeys ?? []).filter((k) => !k.disabled).map((k) => k.id);
  const unlocked = device.unlockedIds().find((id) => active.includes(id));
  return unlocked ?? device.unlock();
}

interface Running {
  /** The reply's id, once the service has given it. */
  replyId: string | null;
  controller: AbortController;
  stopped: boolean;
}
const running = new Map<string, Running>();
// A sign-out stops every reply still being read here, so nothing of it reaches the signed-out page.
onSignedOut(() => {
  for (const token of running.values()) {
    token.stopped = true;
    token.controller.abort();
  }
  running.clear();
});

const touch = (c: Conversation): Conversation => ({ ...c, updatedAt: new Date().toISOString() });

/** Changes one message, found by its own id, and nothing else in the conversation. */
export function patchMessage(convId: string, messageId: string, fn: (m: Message) => Message) {
  actions.patchConversation(convId, (c) => touch({ ...c, messages: c.messages.map((m) => (m.id === messageId ? fn(m) : m)) }));
}

/** A request that is being filed, or is filed, is never changed by a reply that was still being written. */
function settleArtifact(c: Conversation, next: Artifact | null | undefined): Conversation {
  if (next === undefined) return c;
  if (locked(c.artifact) && next && !locked(next) && c.artifact?.draftId === next.draftId) return c;
  // An edit's answer may have landed with a newer revision of the same draft first.
  if (next && c.artifact && c.artifact.draftId === next.draftId && c.artifact.revision > next.revision) return c;
  return { ...c, artifact: next };
}

/**
 * Applies one event of a turn. Exported for tests: it is the whole of how a stream changes the page.
 * `pending` is the reply's placeholder id until the service names it.
 */
export function applyTurnEvent(convId: string, e: TurnEvent, turn: { pending: string; youPending?: string; replyId: string | null }) {
  const at = (replyId: string | undefined) => replyId ?? turn.replyId ?? turn.pending;
  switch (e.event) {
    case 'message': {
      const { youId, replyId, attachments } = e.data;
      turn.replyId = replyId;
      actions.patchConversation(convId, (c) =>
        touch({
          ...c,
          messages: c.messages.map((m) => {
            if (m.id === turn.pending) return { ...m, id: replyId };
            if (turn.youPending && m.id === turn.youPending) {
              // The service's copy of the files, with this tab's previews carried across.
              const merged = attachments?.map((a) => ({ ...a, preview: m.attachments?.find((x) => serverIdOf(x.id) === a.id)?.preview ?? a.preview }));
              return { ...m, id: youId, ...(merged ? { attachments: merged } : {}) };
            }
            return m;
          }),
        }),
      );
      return;
    }
    case 'delta':
      patchMessage(convId, at(e.data.replyId), (m) => ({ ...m, text: m.text + e.data.text, streaming: true }));
      return;
    case 'step': {
      const { step, kind } = e.data;
      publish(contextOf(convId), kind ?? kindOfStep(step.label), { ttl: 20000 });
      patchMessage(convId, at(e.data.replyId), (m) => {
        const steps = m.steps ?? [];
        return { ...m, steps: steps.some((s) => s.id === step.id) ? steps.map((s) => (s.id === step.id ? step : s)) : [...steps, step] };
      });
      return;
    }
    case 'artifact':
      actions.patchConversation(convId, (c) => touch(settleArtifact(c, e.data.artifact)));
      patchMessage(convId, at(e.data.replyId), (m) => ({ ...m, card: true }));
      return;
    case 'offer':
      // Device protection: idk offers to start a request. Nothing is written unless the person takes it.
      patchMessage(convId, at(e.data.replyId), (m) => ({ ...m, offer: e.data.offer }));
      return;
    case 'sources':
      patchMessage(convId, at(e.data.replyId), (m) => ({ ...m, sources: e.data.sources, ...(e.data.help ? { help: e.data.help } : {}) }));
      return;
    case 'done': {
      // The service says how the reply ended. What it saved is read back once the stream closes.
      const { status, uncertain } = e.data;
      patchMessage(convId, at(e.data.replyId), (m) => ({
        ...m,
        // A resend that found its turn still being written: the reply is not finished yet.
        streaming: status === 'streaming',
        ...(status === 'stopped' ? { stopped: true } : {}),
        ...(status === 'failed' ? { failed: true } : {}),
        ...(uncertain ? { uncertain: true } : {}),
        steps: m.steps?.filter((s) => s.status !== 'running'),
      }));
      if (uncertain) publish(contextOf(convId), 'uncertain', { ttl: 6000 });
      return;
    }
    case 'error':
      if (e.data.error === 'usage_exhausted') window.dispatchEvent(new Event('idk:usage-changed'));
      patchMessage(convId, at(e.data.replyId), (m) => ({
        ...m,
        text: m.text || e.data.message || '',
        failureCode: e.data.error,
        streaming: false,
        failed: true,
        steps: m.steps?.filter((s) => s.status !== 'running'),
      }));
      return;
  }
}

async function stream(convId: string, turn: { pending: string; youPending?: string; replyId: string | null }, open: (onEvent: (e: TurnEvent) => void, signal: AbortSignal) => Promise<void>) {
  const token: Running = { replyId: turn.replyId, controller: new AbortController(), stopped: false };
  running.set(convId, token);
  let ended = false;
  let unsent = false;
  let stillWriting = false;
  try {
    await open((e) => {
      if (e.event === 'message') {
        token.replyId = e.data.replyId;
        // Stop was pressed before the service named the reply: stop it there now, so the model call
        // ends too and the page hears "stopped" from the service as usual.
        if (token.stopped) void stopNamed(convId, token);
      }
      if (e.event === 'done' && e.data.status === 'streaming') stillWriting = true;
      if (e.event === 'done' || e.event === 'error') ended = true;
      applyTurnEvent(convId, e, turn);
      // Device protection: the person's words are sealed and handed back as soon as they have an id,
      // so closing the tab mid-reply does not lose them.
      if (e.event === 'message' && turn.youPending) void sealAsked(convId, e.data.youId);
    }, token.controller.signal);
    if (!ended) throw new Error('The stream ended early.');
  } catch (error) {
    const stopped = token.stopped;
    const id = turn.replyId ?? turn.pending;
    if (error instanceof ApiError && error.signedOut) return;
    // The service answered and refused a new turn before naming its reply: it kept nothing of it.
    // What the person wrote stays on screen, with why, and trying again sends it again.
    unsent = !stopped && turn.youPending !== undefined && turn.replyId === null && error instanceof ApiError;
    // Device protection: the service may hold the person's message with no words yet, and this tab
    // is the only place they are. Stopped or cut off before the service named it, the turn stays as
    // not sent: what they wrote stays here, and trying again sends it with the same key, so the
    // service names it and it is sealed. Reading the service's copy now would blank it for good.
    const unnamedHere = turn.youPending !== undefined && turn.replyId === null &&
      getState().conversations.find((c) => c.id === convId)?.protection === 'device';
    const why = unsent && error instanceof ApiError ? notSent(error)
      : unnamedHere && !unsent ? 'That may not have reached idk. Try it again to send it.' : '';
    if (unnamedHere) unsent = true;
    patchMessage(convId, id, (m) => ({
      ...m,
      ...(why ? { text: why } : {}),
      ...(why && error instanceof ApiError ? { failureCode: error.code } : {}),
      streaming: false,
      failed: !stopped || unnamedHere,
      stopped: stopped && !unnamedHere,
      steps: m.steps?.filter((s) => s.status !== 'running'),
    }));
  } finally {
    if (running.get(convId) === token) running.delete(convId);
    stop(contextOf(convId));
    actions.patchConversation(convId, (c) => ({ ...c, busy: false }));
  }
  // Signed out, or the conversation deleted, while it ran: nothing to seal or read back.
  if (!getState().conversations.some((c) => c.id === convId)) return;
  // Nothing reached the service, so there is nothing to read back: reading now would blank what they wrote.
  if (unsent) return;
  if (stillWriting) {
    // The first send is still being answered, by the service (or, with device protection, by the tab
    // that sent it, which seals and hands it back itself: nothing to seal or read back here).
    if (getState().conversations.find((c) => c.id === convId)?.protection === 'device') return;
    await settle(convId, turn.replyId);
    return;
  }
  // Device protection: the service kept nothing of this turn it can read. Seal it here and hand it back.
  // If that fails, what this tab holds stays on screen: reading the service's copy now would blank it.
  if (!(await sealTurn(convId, turn))) return;
  // The reply as the service saved it (its sources, the request card, a decline) replaces what streamed.
  if (running.has(convId)) return;
  await loadConversation(convId, true).catch(() => {});
  // Cut off mid-reply, the service carries on writing it: read it back until it settles, so the page
  // does not stay on a half-written answer that blocks the next message.
  const saved = getState().conversations.find((c) => c.id === convId)?.messages.find((m) => m.id === turn.replyId);
  if (saved?.streaming) await settle(convId, turn.replyId);
}

/** Reads the saved reply until it is no longer being written, so the page does not stay on a half-written answer. */
async function settle(convId: string, replyId: string | null) {
  for (let i = 0; i < SETTLE_READS && !running.has(convId); i += 1) {
    await pause(SETTLE_EVERY_MS);
    if (running.has(convId)) return;
    await loadConversation(convId, true).catch(() => {});
    const reply = getState().conversations.find((c) => c.id === convId)?.messages.find((m) => m.id === replyId);
    if (!reply?.streaming) return;
  }
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/**
 * How often, and how many times, a reply still being written elsewhere is read back: about six
 * minutes, past the five after which the service calls a reply nobody is writing failed (and so
 * offers to try it again).
 */
const SETTLE_EVERY_MS = 2_000;
const SETTLE_READS = 180;

/** Why a new message did not send, in the service's own words where it gave some. */
function notSent(error: ApiError): string {
  if (error.code === 'busy' && error.detail.length === 0) return 'That did not send. idk is still writing the reply before it, here or in another tab. Send it again once that reply has finished.';
  if (error.notFound) return 'That did not send. This conversation is no longer here, perhaps deleted in another tab.';
  const detail = error.detail.join(' ').trim();
  return `That did not send. ${detail || 'Try it again.'}`;
}

/** A reply this tab made for a message the service refused: it never got a reply id of its own. */
const isUnsent = (m: Message) => m.from === 'idk' && m.failed === true && m.id.startsWith('reply-');

/**
 * Seals messages of a device-protected conversation and hands them to the service, trying a few
 * times. True once the service has them (or there is nothing to hand back). On failure the
 * conversation is marked unsaved, the page says so, and the next turn tries again.
 */
async function handBack(convId: string, ids: string[], title?: string): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const c = getState().conversations.find((x) => x.id === convId);
    if (c?.protection !== 'device') return true;
    try {
      const stored = await device.sealAndStore(c, ids, title);
      actions.patchConversation(convId, (x) => ({
        ...x,
        ...(title && !x.title ? { title } : {}),
        messages: x.messages.map((m) => (stored[m.id] ? { ...m, sealed: stored[m.id] } : m)),
      }));
      if (!device.unsealedIds(getState().conversations.find((x) => x.id === convId) ?? c).length) actions.setUnsealed(convId, false);
      return true;
    } catch {
      await pause(400 * 2 ** attempt);
    }
  }
  actions.setUnsealed(convId, true);
  return false;
}

/** The person's message (and, the first time, the title), the moment the service names it. */
async function sealAsked(convId: string, youId: string) {
  const c = getState().conversations.find((x) => x.id === convId);
  if (c?.protection !== 'device') return;
  const asked = c.messages.find((m) => m.id === youId);
  await handBack(convId, [youId], c.title ? undefined : shorten(asked?.text ?? '', 64) || undefined);
}

/** The reply, and anything earlier this tab still holds unsealed. True when the service has it all. */
async function sealTurn(convId: string, turn: { replyId: string | null }): Promise<boolean> {
  const c = getState().conversations.find((x) => x.id === convId);
  if (c?.protection !== 'device' || !turn.replyId) return true;
  const ids = [...new Set([...device.unsealedIds(c), turn.replyId])];
  const asked = c.messages.find((m) => m.from === 'you' && ids.includes(m.id));
  return handBack(convId, ids, c.title ? undefined : shorten(asked?.text ?? '', 64) || undefined);
}

/**
 * Sends what the person said, and streams idk's reply. Files past their 30 days are not sent,
 * even from a tab that was open when they passed them.
 */
/**
 * The key each message in this tab was sent with, by the message's id here. A message that did not
 * send because the connection dropped may still have reached the service; sending it again with the
 * same key gets the turn the service already has, never a second one.
 */
const sentKeys = new Map<string, string>();

export async function runTurn(id: string, text: string, files: Attachment[] = [], clientKey = uid('turn')) {
  actions.sweepFiles();
  const conv = getState().conversations.find((c) => c.id === id);
  if (!conv || conv.busy) return;
  const protectedHere = conv.protection === 'device';
  // A device-protected conversation takes no files: the service would have to seal them itself.
  const sent = protectedHere ? [] : files.filter((a) => a.status === 'ready' && !pastKeep(a.keptUntil));
  // The model gets the conversation so far from this tab, which is the only place it can be read.
  const context = protectedHere ? device.contextOf(conv.messages, text) : undefined;
  const youPending = uid('you');
  sentKeys.set(youPending, clientKey);
  const pending = uid('reply');
  const turn = { pending, youPending, replyId: null as string | null };
  actions.patchConversation(id, (c) =>
    touch({
      ...c,
      busy: true,
      messages: [
        ...c.messages.map((m) => ({ ...m, suggestedReply: undefined })),
        { id: youPending, from: 'you' as const, text, ...(sent.length ? { attachments: sent } : {}) },
        { id: pending, from: 'idk' as const, text: '', steps: [], streaming: true },
      ],
    }),
  );
  await stream(id, turn, (onEvent, signal) =>
    api.turn(id, { clientKey, text, attachmentIds: sent.map((a) => serverIdOf(a.id)), ...(context ? { context } : {}) }, onEvent, signal),
  );
}

/**
 * Stops the reply being written, by its id. What has arrived stays, and is marked stopped. Before
 * the service has named the reply, the stop waits for the name: cutting the read alone would leave
 * the service writing (and the model running) with the page showing nothing of it.
 */
export async function stopTurn(id: string) {
  const token = running.get(id);
  if (!token || token.stopped) return;
  token.stopped = true;
  if (token.replyId) return stopNamed(id, token);
  // A service that never names it: stop reading after a while, as before.
  setTimeout(() => { if (token.replyId === null) token.controller.abort(); }, STOP_UNNAMED_MS);
}

/** How long a stop waits for the service to name the reply before it stops reading instead. */
const STOP_UNNAMED_MS = 3_000;

async function stopNamed(convId: string, token: Running) {
  try {
    await api.stopTurn(convId, token.replyId!);
  } catch {
    // The service did not hear it. Stop reading here, so the page stops changing.
    token.controller.abort();
  }
}

/** The reply to the last thing the person said. Anything B3 sent since is not it. */
export function replyToRetry(c: Conversation): Message | undefined {
  const said = c.messages.findLastIndex((m) => m.from === 'you');
  return c.messages.slice(said + 1).findLast((m) => m.from === 'idk' && !m.followUp && !m.gap);
}

/** Tries the reply again, into the same reply id. The service replays the turn; nothing is re-classified here. */
export async function retry(id: string) {
  const conv = getState().conversations.find((c) => c.id === id);
  if (!conv || conv.busy) return;
  const reply = replyToRetry(conv);
  if (!reply) return;
  if (isUnsent(reply)) {
    // The service never took this message: send it again as a new one, in place of the two kept here.
    const asked = conv.messages.slice(0, conv.messages.indexOf(reply)).findLast((m) => m.from === 'you');
    if (!asked) return;
    actions.patchConversation(id, (c) => ({ ...c, messages: c.messages.filter((m) => m.id !== reply.id && m.id !== asked.id) }));
    // The same key as before: if the first try did reach the service, this gets that turn back.
    const key = sentKeys.get(asked.id);
    sentKeys.delete(asked.id);
    await runTurn(id, asked.text, asked.attachments ?? [], key);
    return;
  }
  // Device protection: the service has neither the question nor the history, so they go again from here.
  const at = conv.messages.indexOf(reply);
  const asked = conv.messages.slice(0, at).findLast((m) => m.from === 'you');
  const again = conv.protection === 'device' && asked
    ? { text: asked.text, context: device.contextOf(conv.messages.slice(0, conv.messages.indexOf(asked)), asked.text) }
    : undefined;
  if (conv.protection === 'device' && !again?.text) return;
  const turn = { pending: reply.id, replyId: reply.id };
  actions.patchConversation(id, (c) =>
    touch({
      ...c,
      busy: true,
      messages: c.messages.map((m) =>
        m.id === reply.id ? { id: m.id, from: 'idk' as const, text: '', steps: [], streaming: true, ...(m.opened ? { opened: m.opened } : {}) } : m,
      ),
    }),
  );
  await stream(id, turn, (onEvent, signal) => api.retryTurn(id, reply.id, onEvent, signal, again));
}

/**
 * Opened while a reply is still being written by the service (the page was reloaded, or left mid-reply):
 * reads it back until it settles. Not while this tab runs a turn, and not for device protection, whose
 * replies are written and sealed by the tab that sent them.
 */
export async function followWriting(id: string) {
  if (running.has(id)) return;
  const c = getState().conversations.find((x) => x.id === id);
  if (!c || c.protection === 'device') return;
  const writing = c.messages.find((m) => m.from === 'idk' && m.streaming);
  if (writing) await settle(id, writing.id);
}

/** Reads the conversation again, for what B3 sent while the page was elsewhere. Never during a turn. */
export async function refresh(id: string) {
  if (running.has(id)) return;
  await loadConversation(id, true).catch(() => {});
}

/**
 * Device protection: the person takes idk's offer to start a request. The request is kept with
 * standard protection from here (it has to be read to be filed); the conversation stays locked.
 */
export async function takeOffer(id: string, offer: RequestOffer) {
  const artifact = await api.takeOffer(id, offer);
  actions.patchConversation(id, (c) => touch(settleArtifact(c, artifact)));
  const reply = getState().conversations.find((c) => c.id === id)?.messages.findLast((m) => m.offer?.templateId === offer.templateId);
  if (reply) patchMessage(id, reply.id, (m) => ({ ...m, card: true }));
}
