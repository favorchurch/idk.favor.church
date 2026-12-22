// Files a person adds to a message. A chosen file is reserved with the service (POST
// /v1/attachments), its bytes are sent, and the service scans it before it is ready. An image gets
// a preview address that lives in this tab only; it is let go when the file is removed, deleted or
// expires, and when the page that holds it goes away.
//
// The limits below are what the composer says before anything is sent. The service decides.
import * as api from '../api/client';
import { ApiError } from '../api/http';
import type { Attachment } from '../data/types';

export const MAX_FILES = 5;
export const MAX_BYTES = 10 * 1024 * 1024;
// The service's own list (src/domain/idk/attachments.ts). Anything else it refuses, so the composer says so first.
const IMAGES = ['image/png', 'image/jpeg', 'image/webp'];
const FILES = ['application/pdf', 'text/plain'];
export const ACCEPT = [...IMAGES, ...FILES].join(',');
export const ACCEPT_IMAGES = IMAGES.join(',');

let n = 0;

export function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} MB`;
}

const ext = (name: string) => (name.includes('.') ? name.slice(name.lastIndexOf('.')).toLowerCase() : 'this kind of');

/** Why a file cannot be attached, in words that say what to do. Null when it can. */
export function refusal(a: Pick<Attachment, 'name' | 'size' | 'type'>): string | null {
  if (![...IMAGES, ...FILES].includes(a.type)) return `idk can't read ${ext(a.name)} files. Try a PDF, a picture, or a plain text file.`;
  if (a.size > MAX_BYTES) return `Too big at ${fmtSize(a.size)}. The limit is 10 MB.`;
  // The service refuses these too, and no second try would change that.
  if (a.size <= 0) return 'This file is empty.';
  if (a.name.trim() === '' || a.name.trim().length > 255) return 'idk can’t use a file with that name.';
  return null;
}

/** How long idk keeps a file a person sent. After that it is really deleted. */
export const KEEP_DAYS = 30;

/** Addresses this module made, so it never revokes one it did not create. */
const made = new Set<string>();

/**
 * Lets go of a picture's preview. The address keeps the file alive in the tab for as long as it
 * exists, so a file that was removed, deleted, or expired is only really gone once this is done.
 */
export function release(a: Pick<Attachment, 'preview'>) {
  if (a.preview?.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(a.preview);
    made.delete(a.preview);
  }
}

/** Every preview this tab still holds. On the way out of the page. */
export function releaseAll() {
  for (const url of [...made]) release({ preview: url });
}

/** A chosen file, before the service has it. Its id is this tab's own until it is reserved. */
interface Held {
  file: File;
  serverId?: string;
}
const held = new Map<string, Held>();

/** The id the service gave a file this tab attached. */
export const serverIdOf = (id: string) => held.get(id)?.serverId ?? id;

export function fromFile(file: File): Attachment {
  const image = IMAGES.includes(file.type);
  const id = `local-${Date.now().toString(36)}-${n++}`;
  held.set(id, { file });
  let preview: string | undefined;
  if (image && file.type !== 'image/heic' && typeof URL.createObjectURL === 'function') {
    preview = URL.createObjectURL(file);
    made.add(preview);
  }
  return { id, name: file.name, size: file.size, type: file.type, kind: image ? 'image' : 'file', status: 'uploading', progress: 0, preview };
}

/** Forgets a file this tab was holding, and deletes the service's copy if it had one and it was never sent. */
export function forget(id: string, opts: { deleteOnServer: boolean }) {
  const h = held.get(id);
  held.delete(id);
  if (opts.deleteOnServer && h?.serverId) void api.removeAttachment(h.serverId).catch(() => {});
}

type Change = (id: string, patch: Partial<Attachment>) => void;

/**
 * Sends one file: reserve, upload, then the service's verdict. `conversationFor` names the
 * conversation it belongs to, starting one if the person has not sent anything yet. Returns a
 * function that cancels it.
 */
export function play(a: Attachment, change: Change, conversationFor: () => Promise<string>): () => void {
  const controller = new AbortController();
  const problem = refusal(a);
  if (problem) {
    queueMicrotask(() => change(a.id, { status: 'error', error: problem }));
    return () => controller.abort();
  }
  void (async () => {
    const h = held.get(a.id);
    if (!h) return;
    try {
      const conversationId = await conversationFor();
      if (controller.signal.aborted) return;
      const r = await api.reserve({ conversationId, name: a.name, type: a.type, size: a.size });
      // Taken off while the reservation was on its way: nothing in this tab knows its id any more,
      // so it is deleted here rather than kept on the service for 30 days.
      if (controller.signal.aborted) {
        void api.removeAttachment(r.id).catch(() => {});
        return;
      }
      h.serverId = r.id;
      change(a.id, { progress: 0.18, keptUntil: r.keptUntil });
      const done = await api.upload(r, h.file, controller.signal);
      if (controller.signal.aborted) return;
      if (done.status === 'ready') change(a.id, { status: 'processing', progress: 1 });
      change(a.id, {
        status: done.status === 'ready' ? 'ready' : done.status === 'error' ? 'error' : done.status,
        progress: 1,
        ...(done.keptUntil ? { keptUntil: done.keptUntil } : {}),
        ...(done.error ? { error: done.error } : {}),
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      const code = error instanceof ApiError ? error.code : '';
      const why =
        error instanceof ApiError && error.detail.length
          ? error.detail.join(' ')
          : (error instanceof ApiError && error.status === 413) || code === 'too_large'
            ? `Too big at ${fmtSize(a.size)}. The limit is 10 MB.`
            : (REFUSED[code] ?? 'The upload stopped part-way. Try again.');
      change(a.id, { status: 'error', error: why });
    }
  })();
  return () => controller.abort();
}

/** The service's reasons for refusing a file, in words. */
const REFUSED: Record<string, string> = {
  type_not_allowed: 'idk can’t read this kind of file. Pictures, PDFs and plain text work.',
  rejected: 'idk can’t use this file. It may not be what its name says, or file storage may not be set up here yet.',
  size_mismatch: 'The file changed while it was uploading. Try again.',
  expired: 'This file passed its 30 days before it finished uploading.',
  invalid: 'idk can’t use a file with that name.',
  // These would be refused the same way on every try, so none of them says to try again.
  device_protected: 'Files can’t be added to a conversation locked to your devices.',
  not_found: 'This conversation is gone, so the file wasn’t added.',
  invalid_request: 'idk can’t use this file. Check that it isn’t empty and its name isn’t too long.',
};

/**
 * A second try at a failed upload, from the start. The first try's copy is deleted: if its upload
 * did finish and only the answer was lost, it would otherwise stay on the service, never sent.
 */
export function again(a: Attachment): Attachment {
  const h = held.get(a.id);
  if (h?.serverId) void api.removeAttachment(h.serverId).catch(() => {});
  if (h) h.serverId = undefined;
  return { ...a, status: 'uploading', progress: 0, error: undefined };
}
