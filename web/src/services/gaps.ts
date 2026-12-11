// Sending B3 a question idk could not answer (docs/design/knowledge-gaps.md). The person chooses
// what to share; the service builds exactly what would go and returns it with a digest; the sheet
// shows that payload, word for word; sending names the digest, and the service sends only if the
// payload it rebuilds now still matches. Nothing is shared by opening the sheet or by previewing.
import * as api from '../api/client';
import type { GapPreview } from '../api/types';
import type { Attachment, Conversation, Gap, Message } from '../data/types';
import { actions, loadConversation } from '../store/store';
import { serverIdOf } from './attachments';
import { shorten } from './ask';

export interface Offer {
  question: string;
  /** The summary the person may edit before sending. A starting point; the service's preview is what goes. */
  summary: string;
  /** Every message in the conversation, for counting the choice. */
  messages: Pick<Message, 'from' | 'text'>[];
  /** Files that still exist, and so could be included. */
  files: Pick<Attachment, 'id' | 'name' | 'size' | 'kind'>[];
  /** Files that have expired. They cannot be sent, because they no longer exist. */
  gone: string[];
}

/** The choices this conversation offers. Building them shares nothing. */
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
  /**
   * Device protection: the messages as this tab opened them. The service cannot read a
   * device-protected conversation, so sending "the conversation" sends these, by the person's choice.
   */
  messages?: Pick<Message, 'from' | 'text'>[];
}

const body = (choice: Choice) => ({
  shared: choice.shared,
  ...(choice.shared === 'summary' ? { summary: choice.summary.trim() } : {}),
  attachmentIds: choice.files.map(serverIdOf),
  ...(choice.shared === 'conversation' && choice.messages ? { messages: choice.messages } : {}),
});

/** What would be sent for this choice, as the service builds it. Stores nothing. */
export const preview = (conversationId: string, choice: Choice, signal?: AbortSignal): Promise<GapPreview> =>
  api.previewGap(conversationId, body(choice), signal);

/**
 * Sends the question, naming the digest of the preview the person read. If the service's payload no
 * longer matches it (the conversation changed, a file expired), nothing is sent and this throws.
 */
export async function sendToB3(conversationId: string, choice: Choice, digest: string): Promise<Gap> {
  const gap = await api.sendGap(conversationId, { digest, ...body(choice) });
  actions.putGap(gap);
  // The receipt is a message in the conversation, written by the service.
  await loadConversation(conversationId, true).catch(() => {});
  return gap;
}

/** Takes a question back. B3 stops, and what was shared is deleted from its side. The receipt stays. */
export async function withdraw(id: string) {
  const gap = await api.withdrawGap(id);
  actions.putGap(gap);
}
