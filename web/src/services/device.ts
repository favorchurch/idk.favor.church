// Device protection: conversations sealed in this browser with a key from the person's passkey.
//
// The key comes from the passkey's PRF extension (WebAuthn level 3): the passkey turns a fixed
// salt into 32 secret bytes, the same on every device the passkey syncs to (iCloud Keychain,
// Google Password Manager), and never the same for another passkey or another site. Those bytes go
// through HKDF-SHA-256 into an AES-256-GCM key that cannot be exported, and live only in this
// tab's memory. Nothing that could rebuild the key is ever sent to idk: the service gets the
// passkey's signed answer to its challenge, and the ciphertext. Lose every device holding the
// passkey, and what it sealed is gone. There is no escrow and no reset.
//
// Each sealed value is bound to its owner, conversation and record (as additional data), so a
// value moved to another place does not open. Envelope: one version byte (1), a 12-byte nonce,
// then the ciphertext with its 16-byte tag, as base64.
import * as api from '../api/client';
import type { DeviceChallenge } from '../api/client';
import type { Conversation, DeviceKey, Message, RequestOffer, Step } from '../data/types';

const enc = new TextEncoder();
const dec = new TextDecoder();

/** What the passkey's PRF is asked to evaluate. Fixed: a different salt would be a different key. */
export const PRF_SALT = enc.encode('idk.favor.church device protection: prf salt v1');
const HKDF_SALT = enc.encode('idk.favor.church/device/v1');
const HKDF_INFO = enc.encode('idk Ask conversations, AES-256-GCM, v1');
const VERSION = 1;

export class DeviceError extends Error {
  constructor(readonly code: 'unsupported' | 'no_prf' | 'cancelled' | 'refused' | 'no_key' | 'unopenable') {
    super(`Device protection: ${code}`);
    this.name = 'DeviceError';
  }
}

// ----- bytes -----

const toB64 = (bytes: Uint8Array) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
const fromB64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
export const toB64url = (bytes: ArrayBuffer | Uint8Array) => toB64(new Uint8Array(bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const fromB64url = (text: string) => fromB64(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4));

// ----- the key and the envelope -----

/** The AES-256-GCM key from a PRF result. Not extractable: script on this page cannot read it out. */
export async function keyFromPrf(prf: BufferSource): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', prf, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: HKDF_SALT, info: HKDF_INFO },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Where a sealed value belongs. `record` is a message id, or `title`. */
export interface Binding {
  owner: string;
  conversation: string;
  record: string;
}
const additional = (b: Binding) => enc.encode(`idk-device/v1|${b.owner}|${b.conversation}|${b.record}`);

export async function seal(key: CryptoKey, binding: Binding, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: additional(binding) }, key, enc.encode(JSON.stringify(value))),
  );
  const out = new Uint8Array(1 + iv.length + body.length);
  out[0] = VERSION;
  out.set(iv, 1);
  out.set(body, 1 + iv.length);
  return toB64(out);
}

/** Opens a sealed value. Throws `unopenable` for anything tampered, moved, or sealed with another key. */
export async function open<T>(key: CryptoKey, binding: Binding, sealed: string): Promise<T> {
  try {
    const bytes = fromB64(sealed);
    if (bytes[0] !== VERSION || bytes.length < 29) throw new Error('shape');
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.subarray(1, 13), additionalData: additional(binding) },
      key,
      bytes.subarray(13),
    );
    return JSON.parse(dec.decode(plain)) as T;
  } catch {
    throw new DeviceError('unopenable');
  }
}

// ----- keys held in this tab -----

const keys = new Map<string, CryptoKey>();
export const keyFor = (deviceKeyId: string | undefined) => (deviceKeyId ? keys.get(deviceKeyId) : undefined);
export const unlockedIds = () => [...keys.keys()];
/** Signing out, or a key turned off: the tab forgets it. */
export function forget(deviceKeyId?: string) {
  if (deviceKeyId) keys.delete(deviceKeyId);
  else keys.clear();
}

// ----- the passkey ceremonies -----

/** What the ceremonies need. The browser's own by default; tests pass a fake authenticator. */
export interface Env {
  credentials: Pick<CredentialsContainer, 'create' | 'get'>;
  api: Pick<typeof api, 'deviceChallenge' | 'registerDeviceKey' | 'assertDeviceKey'>;
}
const browser = (): Env => ({ credentials: navigator.credentials, api });

interface PrfOutput {
  enabled?: boolean;
  results?: { first?: BufferSource };
}
const prfOf = (credential: PublicKeyCredential) =>
  (credential.getClientExtensionResults() as { prf?: PrfOutput }).prf;

/** Whether this browser can try: WebAuthn is there. Whether the passkey gives a PRF is known only after. */
export const deviceSupported = () => typeof window !== 'undefined' && 'PublicKeyCredential' in window && Boolean(navigator.credentials);

async function ceremony<T>(run: () => Promise<T | null>): Promise<T> {
  let out: T | null;
  try {
    out = await run();
  } catch (error) {
    if (error instanceof DeviceError) throw error;
    // NotAllowedError: cancelled, timed out, or no passkey for this site on this device.
    throw new DeviceError((error as Error)?.name === 'NotAllowedError' ? 'cancelled' : 'refused');
  }
  if (!out) throw new DeviceError('cancelled');
  return out;
}

/**
 * Turns device protection on: makes a passkey for idk on this device (or the person's synced
 * keychain), checks it gives a PRF result, registers it, and unlocks it in this tab.
 */
export async function enable(env: Env = browser()): Promise<DeviceKey & { readonly unlocked: boolean }> {
  if (env === undefined || !env.credentials) throw new DeviceError('unsupported');
  const ch = await env.api.deviceChallenge('register');
  const credential = await ceremony(async () =>
    (await env.credentials.create({
      publicKey: {
        challenge: fromB64url(ch.challenge),
        rp: { id: ch.rpId, name: 'idk' },
        user: { id: fromB64url(ch.user.id), name: ch.user.name, displayName: ch.user.displayName },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -8 },
        ],
        authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
        attestation: 'none',
        excludeCredentials: ch.credentials.map((c) => ({ type: 'public-key' as const, id: fromB64url(c.id) })),
        timeout: 120_000,
        extensions: { prf: { eval: { first: PRF_SALT } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null,
  );
  const prf = prfOf(credential);
  // Without a PRF there is no key, so there is nothing to turn on. Nothing is registered.
  if (!prf?.enabled && !prf?.results?.first) throw new DeviceError('no_prf');
  const response = credential.response as AuthenticatorAttestationResponse;
  const deviceKey = await env.api.registerDeviceKey({
    challengeId: ch.challengeId,
    credentialId: toB64url(credential.rawId),
    clientDataJSON: toB64url(response.clientDataJSON),
    attestationObject: toB64url(response.attestationObject),
    prf: true,
  });
  if (prf.results?.first) {
    keys.set(deviceKey.id, await keyFromPrf(prf.results.first));
    return { ...deviceKey, unlocked: true };
  }
  // The passkey is registered, so protection is on whatever happens next. If the second prompt is
  // closed, the key is simply not unlocked in this tab yet; a protected conversation asks for it.
  try {
    await unlock(deviceKey.id, env);
    return { ...deviceKey, unlocked: true };
  } catch {
    return { ...deviceKey, unlocked: false };
  }
}

/**
 * Unlocks a passkey in this tab: asks it for its PRF result (the person confirms with their
 * fingerprint, face or PIN), and has idk check its signature. `deviceKeyId` limits the prompt to
 * the passkey a conversation needs; without it, any of the person's passkeys will do.
 */
export async function unlock(deviceKeyId?: string, env: Env = browser()): Promise<string> {
  const ch: DeviceChallenge = await env.api.deviceChallenge('assert');
  const allowed = ch.credentials.filter((c) => !deviceKeyId || c.deviceKeyId === deviceKeyId);
  if (allowed.length === 0) throw new DeviceError('no_key');
  const credential = await ceremony(async () =>
    (await env.credentials.get({
      publicKey: {
        challenge: fromB64url(ch.challenge),
        rpId: ch.rpId,
        allowCredentials: allowed.map((c) => ({ type: 'public-key' as const, id: fromB64url(c.id) })),
        userVerification: 'required',
        timeout: 120_000,
        extensions: {
          prf: { evalByCredential: Object.fromEntries(allowed.map((c) => [c.id, { first: PRF_SALT }])) },
        } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null,
  );
  const first = prfOf(credential)?.results?.first;
  if (!first) throw new DeviceError('no_prf');
  const response = credential.response as AuthenticatorAssertionResponse;
  const credentialId = toB64url(credential.rawId);
  const checked = await env.api
    .assertDeviceKey({
      challengeId: ch.challengeId,
      credentialId,
      clientDataJSON: toB64url(response.clientDataJSON),
      authenticatorData: toB64url(response.authenticatorData),
      signature: toB64url(response.signature),
    })
    .catch(() => null);
  if (!checked) throw new DeviceError('refused');
  keys.set(checked.deviceKeyId, await keyFromPrf(first));
  return checked.deviceKeyId;
}

// ----- conversations -----

/** What one message's sealed copy holds: its words and everything shown with them. */
export type SealedMessage = Pick<Message, 'text' | 'sources' | 'help' | 'steps' | 'scope' | 'uncertain' | 'card' | 'offer' | 'failed' | 'failureCode' | 'stopped'>;

export function sealable(m: Message): SealedMessage {
  const steps: Step[] | undefined = m.steps?.filter((s) => s.status !== 'running');
  const offer: RequestOffer | undefined = m.offer;
  return {
    text: m.text,
    ...(m.sources?.length ? { sources: m.sources } : {}),
    ...(m.help?.length ? { help: m.help } : {}),
    ...(steps?.length ? { steps } : {}),
    ...(m.scope ? { scope: m.scope } : {}),
    ...(m.uncertain ? { uncertain: true } : {}),
    ...(m.card ? { card: true } : {}),
    ...(offer ? { offer } : {}),
    ...(m.failed ? { failed: true } : {}),
    ...(m.failureCode ? { failureCode: m.failureCode } : {}),
    ...(m.stopped ? { stopped: true } : {}),
  };
}

/**
 * A device-protected conversation as the service sent it, opened with the key in this tab.
 * Without the key it comes back `locked`, as it was. A message that will not open is left out,
 * never shown in part. Standard conversations pass through untouched.
 */
export async function openConversation(c: Conversation): Promise<{ conversation: Conversation; locked: boolean }> {
  if (c.protection !== 'device') return { conversation: c, locked: false };
  const key = keyFor(c.deviceKeyId);
  if (!key) return { conversation: { ...c, title: '' }, locked: true };
  const at = (record: string): Binding => ({ owner: c.owner, conversation: c.id, record });
  const title = c.sealedTitle ? await open<{ title: string }>(key, at('title'), c.sealedTitle).then((t) => t.title).catch(() => '') : '';
  const messages: Message[] = [];
  for (const m of c.messages) {
    if (!m.sealed) {
      messages.push(m);
      continue;
    }
    const opened = await open<SealedMessage>(key, at(m.id), m.sealed).catch(() => null);
    if (!opened) continue;
    // What the service says about the reply's state wins over what was sealed.
    messages.push({ ...m, ...opened, failed: m.failed || undefined, stopped: m.stopped || undefined, streaming: m.streaming });
  }
  return { conversation: { ...c, title, messages }, locked: false };
}

/** A list item's title, opened when its key is unlocked here; otherwise empty. */
export async function openTitle(item: { id: string; owner: string; protection?: string; deviceKeyId?: string; sealedTitle?: string | null; title: string }): Promise<string> {
  if (item.protection !== 'device') return item.title;
  const key = keyFor(item.deviceKeyId);
  if (!key || !item.sealedTitle) return '';
  return open<{ title: string }>(key, { owner: item.owner, conversation: item.id, record: 'title' }, item.sealedTitle)
    .then((t) => t.title)
    .catch(() => '');
}

/** Seals what a turn produced and the title, and hands them to the service. Returns what it stored, by id. */
/** The most messages the service takes in one hand-back (its `SealedBodySchema`). */
const SEALED_BATCH = 8;

export async function sealAndStore(c: Conversation, ids: string[], title?: string): Promise<Record<string, string>> {
  const key = keyFor(c.deviceKeyId);
  if (!key) throw new DeviceError('no_key');
  const at = (record: string): Binding => ({ owner: c.owner, conversation: c.id, record });
  const messages: { id: string; sealed: string }[] = [];
  for (const id of ids) {
    const m = c.messages.find((x) => x.id === id);
    if (m && !m.streaming && !m.gap && !m.followUp) messages.push({ id, sealed: await seal(key, at(id), sealable(m)) });
  }
  const sealedTitle = title === undefined ? undefined : await seal(key, at('title'), { title });
  if (!messages.length && sealedTitle === undefined) return {};
  // The service takes at most this many messages in one hand-back, so a longer backlog goes in turns.
  const batches: (typeof messages)[] = [];
  for (let i = 0; i < messages.length; i += SEALED_BATCH) batches.push(messages.slice(i, i + SEALED_BATCH));
  if (!batches.length) batches.push([]);
  for (const [i, batch] of batches.entries()) {
    await api.putSealed(c.id, { ...(i === 0 && sealedTitle ? { title: sealedTitle } : {}), ...(batch.length ? { messages: batch } : {}) });
  }
  return Object.fromEntries(messages.map((m) => [m.id, m.sealed]));
}

/**
 * A message this tab made up while a turn was starting (`you-…`, `reply-…`). The service never named
 * it, so it has no row to seal into: handing it back would only make the service refuse the batch.
 */
const localOnly = (id: string) => id.startsWith('you-') || id.startsWith('reply-');

/**
 * Messages this tab holds in words that the service has no sealed copy of yet: settled, not one of
 * idk's notices, named by the service, and with something to keep. They are handed back at the next
 * chance.
 */
export const unsealedIds = (c: Conversation) =>
  c.messages.filter((m) => !m.sealed && !m.streaming && !m.gap && !m.followUp && !m.withheld && !localOnly(m.id) && m.text.trim())
    .map((m) => m.id);

/** How many earlier messages go with a turn. Oldest go first. */
const CONTEXT_MESSAGES = 24;
/**
 * The service refuses a turn body over 64 KiB, measured as the JSON text. The history, the new
 * message and the rest of the body must fit with room to spare, escapes included.
 */
const BODY_BUDGET = 60_000;

/** The conversation so far, opened here, for the model: words only, never a withheld answer, and small enough to send with `text`. */
export function contextOf(messages: Message[], text = ''): api.TurnContext {
  const usable = messages
    .filter((m) => m.text.trim() && !m.withheld && !m.gap && !m.followUp && !m.streaming)
    .slice(-CONTEXT_MESSAGES)
    .map((m) => ({ from: m.from, text: m.text.slice(0, 8000) }));
  while (usable.length && JSON.stringify({ clientKey: 'x'.repeat(120), text, attachmentIds: [], context: usable }).length > BODY_BUDGET) usable.shift();
  return usable;
}
