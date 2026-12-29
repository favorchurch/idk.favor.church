// The composer: one place to say what you need, with files beside the words. It has no modes.
// Whether this is a request or a question is idk's job to work out, not the person's to declare.
import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import type { Attachment } from '../data/types';
import { STARTERS } from '../services/ask';
import { ACCEPT, ACCEPT_IMAGES, again, fmtSize, forget, fromFile, MAX_FILES, play, release } from '../services/attachments';
import { fmtDate, Icon, Menu, type MenuItem } from './ui';

export function AttachmentChip({
  a,
  onRemove,
  onRetry,
}: {
  a: Attachment;
  onRemove?: () => void;
  onRetry?: () => void;
}) {
  const status =
    a.status === 'uploading'
      ? `Uploading, ${Math.round(a.progress * 100)}%`
      : a.status === 'processing'
        ? 'Checking the file'
        : a.status === 'error'
          ? (a.error ?? 'That did not attach.')
          : a.status === 'expired'
            ? `Expired${a.keptUntil ? ` ${fmtDate(a.keptUntil)}` : ''}. idk keeps files for 30 days.`
            : a.keptUntil
              ? `${fmtSize(a.size)}, kept until ${fmtDate(a.keptUntil)}`
              : fmtSize(a.size);
  return (
    <li className="att" data-status={a.status}>
      <span className="att__thumb">
        {a.status === 'expired' ? (
          <Icon name="clock" size={20} />
        ) : a.preview ? (
          <img src={a.preview} alt="" />
        ) : (
          <Icon name={a.kind === 'image' ? 'image' : 'doc'} size={20} />
        )}
      </span>
      <span className="att__text">
        <span className="att__name">{a.name}</span>
        <span className="att__meta" role={a.status === 'error' ? 'alert' : undefined}>
          {status}
        </span>
      </span>
      {a.status === 'error' && onRetry && a.error?.includes('Try again') && (
        <button type="button" className="iconbtn" onClick={onRetry} aria-label={`Try ${a.name} again`}>
          <Icon name="retry" size={16} />
        </button>
      )}
      {onRemove && (
        <button type="button" className="iconbtn" onClick={onRemove} aria-label={`Remove ${a.name}`}>
          <Icon name="x" size={16} />
        </button>
      )}
      {a.status === 'uploading' && <span className="att__bar" style={{ scale: `${a.progress} 1` }} aria-hidden="true" />}
    </li>
  );
}

interface Props {
  value: string;
  onChange: (v: string) => void;
  onSend: (text: string, files: Attachment[]) => void;
  onStop?: () => void;
  hint: string;
  placeholder: string;
  busy?: boolean;
  autoFocus?: boolean;
  /** Offer request templates in the add menu. Only for people who may file requests. */
  templates?: boolean;
  /** The conversation files are attached to. A new conversation is started for the first file. */
  conversationFor: () => Promise<string>;
  /** Why files cannot be added here (a device-protected conversation), said when someone tries. */
  noFiles?: string;
}

/** A stop this soon after a send is the second half of a double-click on send. */
const STOP_AFTER_SEND_MS = 600;

export function Composer({ value, onChange, onSend, onStop, hint, placeholder, busy, autoFocus, templates, conversationFor, noFiles }: Props) {
  const text = useRef<HTMLTextAreaElement>(null);
  const filePick = useRef<HTMLInputElement>(null);
  const photoPick = useRef<HTMLInputElement>(null);
  const cancels = useRef(new Map<string, () => void>());
  const sentAt = useRef(0);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [nudge, setNudge] = useState('');
  const [over, setOver] = useState(false);

  useLayoutEffect(() => {
    const el = text.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [value]);

  useEffect(() => {
    const running = cancels.current;
    return () => running.forEach((cancel) => cancel());
  }, []);
  const owner = useRef(conversationFor);
  owner.current = conversationFor;
  const start = (a: Attachment) => play(a, change, () => owner.current());

  const change = (id: string, patch: Partial<Attachment>) =>
    setFiles((list) => list.map((a) => (a.id === id ? { ...a, ...patch } : a)));

  const held = useRef(files);
  held.current = files;
  // Leaving with files still in the composer: they were never sent, so their previews go too, and
  // the service's copy of each is deleted now rather than at the end of its 30 days.
  useEffect(
    () => () =>
      held.current.forEach((a) => {
        release(a);
        forget(a.id, { deleteOnServer: true });
      }),
    [],
  );

  const refusal = useRef(noFiles);
  refusal.current = noFiles;

  function add(incoming: Attachment[]) {
    if (refusal.current) {
      if (incoming.length) setNudge(refusal.current);
      return;
    }
    const room = Math.max(MAX_FILES - held.current.length, 0);
    const taken = incoming.slice(0, room);
    setNudge(incoming.length > room ? `Up to ${MAX_FILES} files a message. ${incoming.length - room} did not fit.` : '');
    taken.forEach((a) => cancels.current.set(a.id, start(a)));
    held.current = [...held.current, ...taken];
    setFiles(held.current);
    text.current?.focus();
  }

  function remove(id: string) {
    cancels.current.get(id)?.();
    cancels.current.delete(id);
    // Taken off before it was sent, so nothing else holds its preview, and the service deletes its copy.
    held.current.filter((a) => a.id === id).forEach(release);
    forget(id, { deleteOnServer: true });
    held.current = held.current.filter((a) => a.id !== id);
    setFiles((list) => list.filter((a) => a.id !== id));
    setNudge('');
  }

  function tryAgain(a: Attachment) {
    const next = again(a);
    setFiles((list) => list.map((x) => (x.id === a.id ? next : x)));
    cancels.current.set(a.id, start(next));
    setNudge('');
  }

  // Dropping a file anywhere on the page attaches it. The page says so while a file is held over it.
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes('Files'));
    const enter = (e: DragEvent) => {
      // Where files cannot go, the page does not offer to take one. A drop is refused in words.
      if (!hasFiles(e) || refusal.current) return;
      depth++;
      setOver(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setOver(false);
    };
    const hold = (e: DragEvent) => hasFiles(e) && e.preventDefault();
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      add([...(e.dataTransfer?.files ?? [])].map(fromFile));
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', hold);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', hold);
      window.removeEventListener('drop', drop);
    };
    // `add` only touches refs and setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function paste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const pasted = [...e.clipboardData.files];
    if (!pasted.length) return;
    e.preventDefault();
    add(pasted.map(fromFile));
  }

  const waiting = files.some((a) => a.status === 'uploading' || a.status === 'processing');
  const broken = files.filter((a) => a.status === 'error');

  function send() {
    const message = value.trim();
    if (busy) return;
    // Files go with words: the service takes no message without them, so a send of files alone
    // would only be refused.
    if (!message) {
      // An empty send is not an error. Put the cursor where the words go and say so.
      text.current?.focus();
      setNudge('Say what you need first.');
      return;
    }
    if (waiting) return setNudge('Your files are still attaching. One moment.');
    if (broken.length) {
      return setNudge(
        broken.length === 1
          ? `${broken[0]!.name} did not attach. Remove it, or try it again.`
          : `${broken.length} files did not attach. Remove them, or try them again.`,
      );
    }
    setNudge('');
    // What is sent belongs to the conversation from here. A file that was not ready does not go, so its preview is let go.
    files.filter((a) => a.status !== 'ready').forEach((a) => {
      release(a);
      forget(a.id, { deleteOnServer: true });
    });
    held.current = [];
    sentAt.current = Date.now();
    onSend(message, files);
    onChange('');
    setFiles([]);
    cancels.current.clear();
  }

  function key(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  }

  const fill = (starter: string) => {
    onChange(starter);
    text.current?.focus();
  };

  const items: MenuItem[] = [
    ...(noFiles
      ? []
      : [
          { label: 'Add files', icon: 'clip' as const, onSelect: () => filePick.current?.click() },
          { label: 'Add photos', icon: 'image' as const, onSelect: () => photoPick.current?.click() },
        ]),
    ...(templates
      ? STARTERS.map((t) => ({
          label: `${t.label[0]!.toUpperCase()}${t.label.slice(1)}`,
          icon: 'doc' as const,
          group: 'Start a request',
          onSelect: () => fill(t.text),
        }))
      : []),
  ];

  const empty = !value.trim() && !files.length;

  return (
    <div className="composer" role="group" aria-label="Message to idk" data-over={over || undefined}>
      {over && (
        <div className="dropzone" aria-hidden="true">
          <Icon name="clip" size={22} /> drop to attach
        </div>
      )}
      {files.length > 0 && (
        <ul className="atts" aria-label="Attached files">
          {files.map((a) => (
            <AttachmentChip key={a.id} a={a} onRemove={() => remove(a.id)} onRetry={() => tryAgain(a)} />
          ))}
        </ul>
      )}
      <label className="sr" htmlFor="ask-input">
        Your message
      </label>
      <textarea
        id="ask-input"
        ref={text}
        rows={1}
        value={value}
        autoFocus={autoFocus && !matchMedia('(hover: none)').matches}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={key}
        onPaste={paste}
        placeholder={placeholder}
        aria-describedby="ask-hint"
      />
      <div className="composer__foot">
        {items.length > 0 && (
          <Menu label={noFiles ? 'Start from a request template' : 'Add files, photos, or a template'} items={items} className="iconbtn composer__add" side="above">
            <Icon name="plus" size={20} />
          </Menu>
        )}
        <span id="ask-hint" className="composer__hint" role={nudge ? 'status' : undefined} data-nudge={nudge ? '' : undefined}>
          {nudge || hint}
        </span>
        {busy && onStop ? (
          <button
            className="send send--stop"
            // Send and Stop share one place: the second click of a double-click on send is not a stop.
            onClick={() => { if (Date.now() - sentAt.current > STOP_AFTER_SEND_MS) onStop(); }}
            aria-label="Stop the reply"
          >
            <Icon name="stop" size={22} />
          </button>
        ) : (
          <button className="send" onClick={send} aria-disabled={empty || waiting} aria-label="Send">
            <Icon name="up" size={22} />
          </button>
        )}
      </div>
      <input
        ref={filePick}
        type="file"
        hidden
        multiple
        accept={ACCEPT}
        onChange={(e) => {
          add([...(e.target.files ?? [])].map(fromFile));
          e.target.value = '';
        }}
      />
      <input
        ref={photoPick}
        type="file"
        hidden
        multiple
        accept={ACCEPT_IMAGES}
        onChange={(e) => {
          add([...(e.target.files ?? [])].map(fromFile));
          e.target.value = '';
        }}
      />
    </div>
  );
}
