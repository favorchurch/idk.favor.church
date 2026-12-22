// What idk tells a person about their privacy in Ask, in one place, so every screen says the same
// thing. Founder decision 2026-12-10. Each line must stay true for both protection modes: check
// internal design notes before changing a word, and never claim more than is true.
import type { AccessLogEntry } from './types';

/** Anthropic's API keeps inputs and outputs up to 30 days (privacy page, updated 2026-07-01). */
export const CLAUDE_LINE = 'To answer, idk sends your message to Anthropic’s Claude, which may keep it for up to 30 days.';

export const PRIVACY = {
  composer: {
    standard: `Encrypted. ${CLAUDE_LINE}`,
    device: `Locked to your devices. ${CLAUDE_LINE}`,
  },
  intro: 'How idk keeps your conversations, who could ever read one, and where your words go to get an answer.',
  standard:
    'The default. Your conversations are encrypted when idk stores them, and Favor staff don’t read them. idk opens one for Favor only through a traced access with a written reason, and every one shows up in your access log below. Someone holding both idk’s key and direct access to its database could get around that trace, which is why device protection exists.',
  device:
    'Recommended. Your conversations are locked with a key only your devices hold, made from a passkey that syncs through iCloud Keychain or Google Password Manager. Favor can’t read them, and can’t recover them if you lose your passkeys.',
  claude:
    'Either way, to answer you, idk sends your message and the conversation so far to Anthropic’s Claude. Anthropic may keep it for up to 30 days, and longer only if it’s flagged for a safety review or the law requires it. Requests you file and questions you send to B3 are shared on purpose: the people who handle them can read them.',
  noLog: 'Nobody at Favor has opened any of your conversations.',
  turnOn: [
    'New conversations will be locked with a passkey. Favor can’t read them, and nobody can recover them: there’s no reset, no backup, and no copy at Favor. If you lose every device that holds the passkey, those conversations are gone for good.',
    'Keep the passkey in iCloud Keychain or Google Password Manager so your other devices can open them too. Files can’t be added to a protected conversation, and a request you start from one is kept with standard protection so it can be filed.',
  ],
  turnOff:
    'Do this if you lost your passkey. Conversations it locked can’t be opened again, by you or by Favor: you can only delete them. New conversations use standard protection.',
  locked:
    'This conversation is locked with your passkey, and this browser can’t use it right now. idk can’t open it, and neither can Favor. If the passkey is gone, so is the conversation: all that’s left is to delete it.',
  offer: (label: string) =>
    `Want to start this as a ${label} request? A request has to be read to be filed, so idk keeps it with standard protection: encrypted, and opened by Favor only through a traced access. This conversation stays locked to your devices.`,
  toB3: 'This conversation is locked to your devices. What you send to B3 leaves that lock: B3 and Marco can read it.',
  noFiles: 'Files can’t be added to a conversation locked to your devices.',
  unsaved:
    'Part of this conversation isn’t saved yet: idk couldn’t store the copy this browser locked. Keep this tab open. It tries again with your next message.',
  unknown: 'Nothing was sent. idk couldn’t check your privacy settings, so it didn’t start a conversation. Try again in a moment.',
  notSent: 'Nothing was sent. idk couldn’t use your passkey. Try again, or turn device protection off under your privacy if the passkey is lost.',
} as const;

/** What went wrong with a passkey, in words. */
export const PASSKEY_TROUBLE: Record<string, string> = {
  unsupported: 'This browser can’t use passkeys for idk. Device protection stays off.',
  no_prf: 'This passkey can’t make a key for idk, so device protection stays off. Try a passkey saved in iCloud Keychain or Google Password Manager, on an up-to-date browser.',
  cancelled: 'Nothing changed. The passkey prompt was closed.',
  refused: 'idk couldn’t check that passkey. Nothing changed.',
  challenge_expired: 'The passkey prompt was open too long. Nothing changed. Try again.',
  too_many_keys: 'idk already keeps as many passkeys as it can for you. Nothing changed.',
  unavailable: 'idk didn’t answer just now. Nothing changed. Try again in a moment.',
  no_key: 'There’s no passkey turned on for idk.',
  unopenable: 'That passkey doesn’t open this conversation.',
  not_unlocked: 'Device protection is on. This tab will ask for your passkey when a protected conversation opens.',
  not_turned_off: 'idk couldn’t turn device protection off just now, so it stays on. Try again in a moment.',
};

const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** One line of the access log, as the person reads it. Never who at Favor, only that it was Favor. */
export function accessLine(entry: AccessLogEntry, title: string | null): string {
  const which = title ? `“${title}”` : 'a conversation you deleted';
  if (entry.outcome === 'device-locked') {
    return `Favor tried to open ${which} on ${day(entry.at)}: ${entry.reason}. It’s locked to your devices, so nothing could be read.`;
  }
  if (entry.outcome === 'not-found') return `Favor tried to open a conversation that wasn’t there on ${day(entry.at)}: ${entry.reason}.`;
  return `Favor accessed ${which} on ${day(entry.at)}: ${entry.reason}`;
}
