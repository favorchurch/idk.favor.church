// A stand-in for uploading. NOTHING IS UPLOADED OR READ. A chosen file gives the prototype its
// name, size and type, and an image gets a preview address that lives in this tab only. The
// states a real upload passes through are played on a timer so they can be designed and judged.
//
// PROPOSED limits, for Opus to settle: 5 files a message, 10 MB each, these types.
import type { Attachment } from '../data/types';

export const MAX_FILES = 5;
export const MAX_BYTES = 10 * 1024 * 1024;
const IMAGES = ['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/gif'];
const FILES = [
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];
export const ACCEPT = [...IMAGES, ...FILES].join(',');
export const ACCEPT_IMAGES = IMAGES.join(',');

const PACE = typeof location !== 'undefined' && new URLSearchParams(location.search).has('slow') ? 4 : 1;
let n = 0;

export function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} MB`;
}

const ext = (name: string) => (name.includes('.') ? name.slice(name.lastIndexOf('.')).toLowerCase() : 'this kind of');

/** Why a file cannot be attached, in words that say what to do. Null when it can. */
function refusal(a: Pick<Attachment, 'name' | 'size' | 'type'>): string | null {
  if (![...IMAGES, ...FILES].includes(a.type)) return `idk can't read ${ext(a.name)} files. Try a PDF, an image, or a document.`;
  if (a.size > MAX_BYTES) return `Too big at ${fmtSize(a.size)}. The limit is 10 MB.`;
  return null;
}

/** How long idk keeps a file a person sent. After that it is really deleted. */
export const KEEP_DAYS = 30;

/** The last day a file sent now is kept, as a local date. */
export function keptUntil(now = Date.now()): string {
  const d = new Date(now);
  d.setDate(d.getDate() + KEEP_DAYS);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/**
 * Lets go of a picture's preview. The address keeps the file alive in the tab for as long as it
 * exists, so a file that was removed, deleted, or expired is only really gone once this is done.
 */
export function release(a: Pick<Attachment, 'preview'>) {
  if (a.preview?.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(a.preview);
}

export function fromFile(file: File): Attachment {
  const image = IMAGES.includes(file.type);
  return {
    id: `att-${Date.now().toString(36)}-${n++}`,
    name: file.name,
    size: file.size,
    type: file.type,
    kind: image ? 'image' : 'file',
    status: 'uploading',
    progress: 0,
    preview: image && file.type !== 'image/heic' ? URL.createObjectURL(file) : undefined,
  };
}

/** Sample files for whoever is reviewing the design, so no real file ever has to be chosen. */
export const SAMPLES: { label: string; make: () => Attachment }[] = [
  { label: 'a screenshot', make: () => sample('schedule-page.png', 482_000, 'image/png') },
  { label: 'a PDF', make: () => sample('orientation-night-brief.pdf', 1_240_000, 'application/pdf') },
  { label: 'a file that is too big', make: () => sample('sunday-recording.pdf', 48_000_000, 'application/pdf') },
  { label: 'a file idk cannot read', make: () => sample('assets.zip', 2_100_000, 'application/zip') },
  { label: 'an upload that fails', make: () => sample('flaky-upload.png', 310_000, 'image/png') },
];

function sample(name: string, size: number, type: string): Attachment {
  const image = IMAGES.includes(type);
  return {
    id: `att-${Date.now().toString(36)}-${n++}`,
    name,
    size,
    type,
    kind: image ? 'image' : 'file',
    status: 'uploading',
    progress: 0,
    preview: image ? SAMPLE_IMAGE : undefined,
  };
}

/** A drawn stand-in for a screenshot: a page with a table on it. Made here, so no real image ships. */
const SAMPLE_IMAGE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120"><rect width="160" height="120" fill="#fff"/><rect width="160" height="18" fill="#121411"/><rect x="10" y="28" width="70" height="8" rx="2" fill="#121411"/><g fill="#ded8d1"><rect x="10" y="46" width="140" height="6"/><rect x="10" y="58" width="140" height="6"/><rect x="10" y="70" width="140" height="6"/><rect x="10" y="82" width="140" height="6"/><rect x="10" y="94" width="96" height="6"/></g><rect x="10" y="56" width="140" height="10" fill="#ffe3ae"/></svg>',
)}`;

type Change = (id: string, patch: Partial<Attachment>) => void;

/**
 * Plays one attachment through its states: uploading with progress, processing, then ready, or
 * an error that names the problem. Returns a function that cancels it.
 */
export function play(a: Attachment, change: Change): () => void {
  const timers: ReturnType<typeof setTimeout>[] = [];
  const later = (fn: () => void, ms: number) => timers.push(setTimeout(fn, ms * PACE));
  const problem = refusal(a);
  if (problem) {
    later(() => change(a.id, { status: 'error', error: problem }), 250);
  } else {
    const flaky = a.name.startsWith('flaky');
    [0.18, 0.42, 0.63, 0.87, 1].forEach((p, i) => {
      if (flaky && p > 0.5) return;
      later(() => change(a.id, { progress: p }), 220 * (i + 1));
    });
    if (flaky) later(() => change(a.id, { status: 'error', error: 'The upload stopped part-way. Try again.' }), 900);
    else {
      later(() => change(a.id, { status: 'processing', progress: 1 }), 1250);
      later(() => change(a.id, { status: 'ready' }), 2100);
    }
  }
  return () => timers.forEach(clearTimeout);
}

/** A second try at a failed upload. The prototype lets the flaky sample succeed the second time. */
export function again(a: Attachment): Attachment {
  return { ...a, name: a.name.replace(/^flaky-/, ''), status: 'uploading', progress: 0, error: undefined };
}
