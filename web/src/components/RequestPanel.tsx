// The Basecamp request: what the existing Ask Rock page calls the artifact. It opens beside the
// conversation when idk recognises a request, and keeps every guarantee that page holds
// (an internal Rock repository #1233):
//   - "Submit to Basecamp" only asks; filing takes a second, explicit yes that names where it
//     goes, as whom, and with which files.
//   - Any edit voids the confirmation; an open edit disables it.
//   - "Submitted" appears only with a receipt.
// The request is filed under the person's own Basecamp connection. B3 and Bananabot have no part
// in it: their knowledge work never files anything for anyone.
//
// What the second yes names (destination, acting-as, files) is the service's answer to "what would
// be filed", for the revision on screen, never this page's own idea of it.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { Confirmation } from '../api/types';
import { Link } from '../app/router';
import type { ArtifactField, ArtifactState, Conversation } from '../data/types';
import { fmtSize } from '../services/attachments';
import { checkStatus, confirm, editField, recover, submit } from '../services/request';
import { readable } from '../store/access';
import { getState, useStore, useViewer } from '../store/store';
import { BasecampConnect, BasecampOutcome } from './BasecampConnect';
import { BasecampMark, Dots, Icon } from './ui';

/** Names in a sentence: "a", "a and b", "a, b, and c". */
function listed(names: string[]) {
  if (names.length <= 2) return names.join(' and ');
  return `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`;
}

/** Keeps Tab and Shift+Tab inside the element, and Escape closes it. */
export function trapFocus(e: KeyboardEvent<HTMLElement>, onEscape: () => void) {
  if (e.key === 'Escape') {
    e.preventDefault();
    onEscape();
    return;
  }
  if (e.key !== 'Tab') return;
  const focusable = [...e.currentTarget.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(
    (el) => !el.hasAttribute('disabled'),
  );
  if (!focusable.length) return;
  const first = focusable[0]!;
  const last = focusable.at(-1)!;
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

const STATE_LABEL: Record<ArtifactState, string> = {
  drafting: 'Drafting',
  needs_information: 'Needs information',
  ready_for_review: 'Ready for review',
  submitting: 'Submitting',
  submitted: 'Submitted',
  action_required: 'Action required',
};

export function requestStatus(artifact: NonNullable<Conversation['artifact']>) {
  const unrouted = artifact.state === 'needs_information' && !artifact.destination.verified &&
    artifact.fields.every((field) => !field.required || Boolean(field.value));
  return { unrouted, label: unrouted ? 'Routing unavailable' : STATE_LABEL[artifact.state] };
}

export const STATE_TONE: Record<ArtifactState, 'plain' | 'warn' | 'good' | 'bad'> = {
  drafting: 'plain',
  needs_information: 'warn',
  ready_for_review: 'good',
  submitting: 'plain',
  submitted: 'good',
  action_required: 'bad',
};

function Field({
  f,
  fresh,
  locked,
  onEditing,
  convId,
}: {
  f: ArtifactField;
  fresh: boolean;
  locked: boolean;
  onEditing: (open: boolean) => void;
  convId: string;
}) {
  const viewer = useViewer();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(f.value);
  const needed = f.required && !f.value;
  // A help link is offered only when the requester may read the article it points to.
  const help = f.help ? readable(getState(), viewer, f.help) : null;

  // What the field held when the edit opened. If idk changes the field while it is open and the
  // person saves without touching it, the older value is not written back over the newer one.
  const openedWith = useRef(f.value);
  const editingNow = useRef(false);
  editingNow.current = editing;
  const tell = useRef(onEditing);
  tell.current = onEditing;
  // A field that goes away while open (the request was rewritten) is no longer being edited, so
  // the panel's count must not stay up and hold "submit" disabled with nothing left to save.
  useEffect(
    () => () => {
      if (editingNow.current) tell.current(false);
    },
    [],
  );

  function open() {
    openedWith.current = f.value;
    setValue(f.value);
    setEditing(true);
    onEditing(true);
  }
  const pencil = useRef<HTMLButtonElement>(null);
  const backToPencil = useRef(false);
  useEffect(() => {
    if (editing || !backToPencil.current) return;
    backToPencil.current = false;
    pencil.current?.focus();
  }, [editing]);

  function close(save: boolean) {
    const untouched = value === openedWith.current;
    const changedUnderneath = f.value !== openedWith.current;
    if (save && !(untouched && changedUnderneath)) editField(convId, f.key, value.trim());
    // The field and its buttons go away: focus goes back to the field's edit button, not the page.
    backToPencil.current = true;
    setEditing(false);
    onEditing(false);
  }

  return (
    <div className="field" data-key={f.key} data-fresh={fresh || undefined} data-needed={needed || undefined}>
      <dt>
        {f.label}
        {f.provenance === 'model-suggested' && <span className="tag tag--idk">idk suggested</span>}
        {f.provenance === 'derived-by-rule' && <span className="tag">From Rock</span>}
        {needed && <span className="tag tag--warn">Needed</span>}
        {!f.required && !f.value && <span className="tag">Optional</span>}
      </dt>
      <dd>
        {editing ? (
          <div
            className="field__edit"
            onKeyDown={(e) => {
              // Escape cancels this edit, not the whole request sheet around it.
              if (e.key !== 'Escape' || e.defaultPrevented) return;
              e.preventDefault();
              close(false);
            }}
          >
            {f.kind === 'choice' ? (
              <select value={value} onChange={(e) => setValue(e.target.value)} aria-label={f.label} autoFocus>
                <option value="">Choose one</option>
                {f.choices?.map((c) => <option key={c}>{c}</option>)}
              </select>
            ) : f.kind === 'longtext' ? (
              <textarea value={value} rows={3} onChange={(e) => setValue(e.target.value)} aria-label={f.label} autoFocus />
            ) : (
              <input value={value} onChange={(e) => setValue(e.target.value)} aria-label={f.label} autoFocus />
            )}
            <div className="field__acts">
              <button className="btn btn--ink btn--s" onClick={() => close(true)}>
                save
              </button>
              <button className="btn btn--ghost btn--s" onClick={() => close(false)}>
                cancel
              </button>
            </div>
          </div>
        ) : f.value ? (
          f.value
        ) : (
          <span className="field__hint">{f.hint ?? 'Not filled in'}</span>
        )}
        {help && !editing && !locked && (needed || f.provenance === 'model-suggested') && (
          <Link className="field__help" to={`/${help.slug}`}>
            <Icon name="book" size={14} /> {help.title}
          </Link>
        )}
        {/* Inside the dd: a dl group holds only dt and dd (axe definition-list). Still positioned against .field. */}
        {!editing && f.editable && !locked && (
          <button ref={pencil} className="iconbtn field__pencil" onClick={open} aria-label={`Edit ${f.label}`}>
            <Icon name="edit" size={16} />
          </button>
        )}
      </dd>
    </div>
  );
}

interface Props {
  conv: Conversation;
  confirming: boolean;
  setConfirming: (v: boolean) => void;
  open: boolean;
  onClose: () => void;
  /** Shown as a sheet over the conversation (narrow screens), rather than beside it. */
  sheet?: boolean;
}

export function RequestPanel({ conv, confirming, setConfirming, open, onClose, sheet = false }: Props) {
  const a = conv.artifact!;
  const connected = useStore((s) => s.basecampConnected);
  const reconnect = useStore((s) => s.basecampReconnect);
  const connectionAvailable = useStore((s) => s.basecampAvailable !== false);
  const filingAvailable = useStore((s) => s.basecampFiling !== false);
  const [editingCount, setEditingCount] = useState(0);
  const [asked, setAsked] = useState<Confirmation | null>(null);
  const [asking, setAsking] = useState(false);
  const titleId = useId();
  const descId = useId();
  const submitBtn = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  // When the request moves on (filing starts, it is filed, or it needs something), the control that
  // had focus is often gone with the old state. Focus then goes to the request's title, so a
  // keyboard or screen reader user is still in the panel rather than back at the top of the page.
  const lastState = useRef(conv.artifact?.state);
  useEffect(() => {
    const now = conv.artifact?.state;
    if (lastState.current === now) return;
    lastState.current = now;
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const at = document.activeElement;
      if (!at || at === document.body) titleRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [conv.artifact?.state, open]);
  // The question is withdrawn whenever the confirmation is: what is confirmed must be what is shown.
  useEffect(() => {
    if (!confirming) setAsked(null);
  }, [confirming]);
  // Focus goes back to "submit" when the question closes without filing.
  const hadQuestion = useRef(false);
  useEffect(() => {
    if (hadQuestion.current && !confirming) submitBtn.current?.focus();
    hadQuestion.current = confirming;
  }, [confirming]);

  async function ask() {
    if (asking) return;
    setAsking(true);
    const c = await confirm(conv.id);
    setAsking(false);
    if (!c) return;
    setAsked(c);
    setConfirming(true);
  }
  const previous = useRef<Record<string, string> | null>(null);
  const [fresh, setFresh] = useState<string[]>([]);
  const body = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLElement>(null);
  const footHeight = useRef(0);
  // The final yes appears where "submit" was a moment ago. It is not armed straight away, so a
  // double click on the first button can never be the second yes.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    setArmed(false);
    if (!confirming) return;
    const t = setTimeout(() => setArmed(true), 700);
    return () => clearTimeout(t);
  }, [confirming]);

  // When the foot grows to ask its question, the fields above keep their place: what is being
  // confirmed must stay what is shown.
  useEffect(() => {
    const el = foot.current;
    if (!el) return;
    const grown = el.offsetHeight - footHeight.current;
    if (footHeight.current && grown > 0 && body.current) body.current.scrollTop += grown;
    footHeight.current = el.offsetHeight;
  });

  // Newly arrived facts get a highlighter wash, so the eye finds what changed. Not on first sight:
  // opening an old request should not light every field.
  useEffect(() => {
    const before = previous.current;
    previous.current = Object.fromEntries(a.fields.map((f) => [f.key, f.value]));
    if (!before) return;
    const changed = a.fields.filter((f) => f.value && before[f.key] !== f.value).map((f) => f.key);
    if (!changed.length) return;
    setFresh(changed);
    // A new fact that landed below the fold is brought into view, so it is seen arriving.
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(() =>
      body.current
        ?.querySelector(`[data-key="${changed.at(-1)}"]`)
        ?.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' }),
    );
    const t = setTimeout(() => setFresh([]), 1600);
    return () => clearTimeout(t);
  }, [a.fields]);

  // Any change to the draft voids a confirmation in progress.
  const seen = useRef(`${a.revision}:${a.state}`);
  useEffect(() => {
    const now = `${a.revision}:${a.state}`;
    if (seen.current !== now) setConfirming(false);
    seen.current = now;
  }, [a.revision, a.state, setConfirming]);

  const required = a.fields.filter((f) => f.required);
  const filled = required.filter((f) => f.value).length;
  const missing = required.length - filled;
  const { unrouted, label: statusLabel } = requestStatus(a);
  // Waiting on a status check, Basecamp may already have it as it reads: nothing changes until checked.
  const locked = a.state === 'submitting' || a.state === 'submitted' || a.problem?.action === 'check_status';
  const where = `${a.destination.project} › ${a.destination.list}`;
  const files = a.attachments.length;
  const withFiles = files ? `, with ${files} ${files === 1 ? 'file' : 'files'}` : '';
  const askedWhere = asked ? `${asked.destination.project} › ${asked.destination.list}` : where;

  return (
    <aside
      className="req"
      aria-label="Basecamp request"
      data-open={open || undefined}
      onKeyDown={(e) => {
        // As a sheet it covers the conversation, so Escape puts it away. A question inside it
        // handles its own Escape first.
        if (sheet && open && e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <header className="req__head">
        <span className="req__logo">
          <BasecampMark />
        </span>
        <span className="req__kind">{a.template.label}</span>
        <span className="pill" data-tone={STATE_TONE[a.state]}>
          {statusLabel}
        </span>
        <button className="iconbtn" onClick={onClose} aria-label="Close the request">
          <Icon name="x" size={18} />
        </button>
      </header>

      <div className="req__body" ref={body}>
        <h2 className="req__title" ref={titleRef} tabIndex={-1}>
          {a.title}
        </h2>
        <p className="req__count">
          {filled === required.length
            ? `All ${required.length} needed details are in`
            : `${filled} of ${required.length} needed details`}
        </p>
        <dl className="fields">
          <div className="field">
            <dt>Goes to</dt>
            <dd>{unrouted ? 'Destination unverified' : where}</dd>
          </div>
          <div className="field">
            <dt>Filed as</dt>
            <dd>{a.actingAs.displayName}</dd>
          </div>
          {a.fields.map((f) => (
            <Field
              key={f.key}
              f={f}
              convId={conv.id}
              fresh={fresh.includes(f.key)}
              locked={locked}
              onEditing={(o) => {
                // Opening an edit withdraws a confirmation in progress: what is confirmed must be what is shown.
                if (o) setConfirming(false);
                setEditingCount((n) => Math.max(0, n + (o ? 1 : -1)));
              }}
            />
          ))}
          {files > 0 && (
            <div className="field field--files">
              <dt>Files that go with it</dt>
              <dd>
                <ul className="req__files">
                  {a.attachments.map((file) => (
                    <li key={file.id}>
                      <Icon name={file.kind === 'image' ? 'image' : 'doc'} size={16} />
                      <span>{file.name}</span>
                      <small>{fmtSize(file.size)}</small>
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          )}
        </dl>
      </div>

      <footer className="req__foot" ref={foot}>
        <BasecampOutcome />
        {unrouted && (
          <p role="status">Review the details here and copy them into Basecamp to file this draft yourself.</p>
        )}
        {a.state === 'needs_information' && missing > 0 && (
          <p>
            {missing} needed {missing === 1 ? 'detail is' : 'details are'} still
            missing. Answer in the conversation or fill {missing === 1 ? 'it' : 'them'} in here.
          </p>
        )}

        {a.state === 'ready_for_review' && !(confirming && asked) && (
          <>
            {!connected && (connectionAvailable
              ? <BasecampConnect className="btn btn--ink" reconnect={reconnect} />
              : <p>Basecamp connections are unavailable here. You can file directly in Basecamp.</p>)}
            {connected && !filingAvailable && <p>Filing from idk is unavailable here. You can file directly in Basecamp.</p>}
            {connected && <button
              ref={submitBtn}
              className={filingAvailable ? 'btn btn--go' : 'btn btn--line'}
              disabled={editingCount > 0}
              aria-disabled={asking || undefined}
              aria-busy={asking || undefined}
              onClick={() => void ask()}
            >
              {filingAvailable ? 'submit to Basecamp' : 'review request'}
            </button>}
            {connected && editingCount > 0 && <p className="quiet">Save or cancel your edit first.</p>}
          </>
        )}

        {a.state === 'ready_for_review' && confirming && asked && (
          <div
            className="confirm"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descId}
            onKeyDown={(e) => trapFocus(e, () => setConfirming(false))}
          >
            <p className="sr" id={titleId}>
              {filingAvailable ? 'Confirm filing' : 'Review request'}
            </p>
            <p id={descId}>
              {filingAvailable ? 'File this in' : 'This request is for'} <strong>{askedWhere}</strong> as <strong>{asked.actingAs.displayName}</strong>
              {asked.files.length > 0 && (
                <>
                  , with {asked.files.length === 1 ? 'the file' : `${asked.files.length} files:`}{' '}
                  <strong>{listed(asked.files.map((f) => f.name))}</strong>
                </>
              )}
              ? It goes in exactly as this request reads. Nothing else is sent.
            </p>
            <div className="confirm__acts">
              {filingAvailable && <button
                className="btn btn--go"
                aria-disabled={!armed || editingCount > 0}
                onClick={() => armed && editingCount === 0 && void submit(conv.id, asked)}
              >
                yes, submit to Basecamp
              </button>}
              <button className="btn btn--line" autoFocus onClick={() => setConfirming(false)}>
                keep editing
              </button>
            </div>
          </div>
        )}

        {a.state === 'submitting' && (
          <p role="status" className="filing">
            Filing in Basecamp
            <Dots />
          </p>
        )}

        {a.state === 'submitted' && a.receipt && (
          <div className="receipt" role="status">
            <p>
              <strong>Submitted.</strong> Reference {a.receipt.reference}, filed as {a.actingAs.displayName}
              {withFiles}.
            </p>
            <Link className="btn btn--line" to="/">
              start another
            </Link>
          </div>
        )}

        {(a.problem?.action === 'none' || a.problem?.action === 'retry') && (a.state === 'needs_information' || a.state === 'ready_for_review') && (
          <p className="quiet" role="status">
            {a.problem.message}
          </p>
        )}

        {a.state === 'action_required' && a.problem && (
          <div className="problem" role="alert">
            <p>{a.problem.message}</p>
            {a.problem.action === 'reconnect' && connectionAvailable && <BasecampConnect className="btn btn--ink" reconnect />}
            {a.problem.action === 'check_status' && (
              <button className="btn btn--ink" onClick={() => void checkStatus(conv.id)}>
                check status
              </button>
            )}
            {a.problem.action === 'retry' && (
              <button className="btn btn--ink" onClick={() => void recover(conv.id)}>
                read it again
              </button>
            )}
            <p className="quiet">You can always file a request directly in Basecamp.</p>
          </div>
        )}
      </footer>
    </aside>
  );
}
