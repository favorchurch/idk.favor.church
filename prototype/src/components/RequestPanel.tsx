// The Basecamp request: what the existing Ask Rock page calls the artifact.
// It keeps every guarantee that page holds (an internal Rock repository #1233):
//   - "Submit to Basecamp" only asks; filing takes a second, explicit yes that
//     names where it goes and as whom.
//   - Any edit voids the confirmation; an open edit disables it.
//   - "Submitted" appears only with a receipt.
import { useEffect, useRef, useState } from 'react';
import { Link } from '../app/router';
import type { ArtifactField, Conversation } from '../data/types';
import { editField, recover, submit } from '../services/askService';
import { actions, useStore } from '../store/store';
import { BasecampMark, Icon, Stripe } from './ui';

const STATE_LABEL = {
  drafting: 'Drafting',
  needs_information: 'Needs information',
  ready_for_review: 'Ready for review',
  submitting: 'Submitting',
  submitted: 'Submitted',
  action_required: 'Action required',
} as const;

const STATE_TONE = {
  drafting: 'plain',
  needs_information: 'warn',
  ready_for_review: 'good',
  submitting: 'plain',
  submitted: 'good',
  action_required: 'bad',
} as const;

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
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(f.value);
  const needed = f.required && !f.value;

  function open() {
    setValue(f.value);
    setEditing(true);
    onEditing(true);
  }
  function close(save: boolean) {
    if (save) editField(convId, f.key, value.trim());
    setEditing(false);
    onEditing(false);
  }

  return (
    <div className="field" data-fresh={fresh || undefined} data-needed={needed || undefined}>
      <dt>
        {f.label}
        {f.provenance === 'model-suggested' && <Stripe>B3 suggested</Stripe>}
        {f.provenance === 'derived-by-rule' && <span className="tag">From Rock</span>}
        {needed && <span className="tag tag--warn">Needed</span>}
        {!f.required && !f.value && <span className="tag">Optional</span>}
      </dt>
      <dd>
        {editing ? (
          <div className="field__edit">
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
      </dd>
      {!editing && f.editable && !locked && (
        <button className="iconbtn field__pencil" onClick={open} aria-label={`Edit ${f.label}`}>
          <Icon name="edit" size={16} />
        </button>
      )}
    </div>
  );
}

interface Props {
  conv: Conversation;
  confirming: boolean;
  setConfirming: (v: boolean) => void;
  open: boolean;
  onClose: () => void;
}

export function RequestPanel({ conv, confirming, setConfirming, open, onClose }: Props) {
  const a = conv.artifact!;
  const connected = useStore((s) => s.basecampConnected);
  const [editingCount, setEditingCount] = useState(0);
  const previous = useRef<Record<string, string>>({});
  const [fresh, setFresh] = useState<string[]>([]);

  // Newly arrived facts get a highlighter wash, so the eye finds what changed.
  useEffect(() => {
    const changed = a.fields.filter((f) => f.value && previous.current[f.key] !== f.value).map((f) => f.key);
    previous.current = Object.fromEntries(a.fields.map((f) => [f.key, f.value]));
    if (!changed.length) return;
    setFresh(changed);
    const t = setTimeout(() => setFresh([]), 1600);
    return () => clearTimeout(t);
  }, [a.fields]);

  // Any change to the draft voids a confirmation in progress.
  useEffect(() => {
    setConfirming(false);
  }, [a.revision, a.state, setConfirming]);

  const required = a.fields.filter((f) => f.required);
  const filled = required.filter((f) => f.value).length;
  const locked = a.state === 'submitting' || a.state === 'submitted';
  const where = `${a.destination.project} › ${a.destination.list}`;

  return (
    <aside className="req" aria-label="Basecamp request" data-open={open || undefined}>
      <header className="req__head">
        <span className="req__logo">
          <BasecampMark />
        </span>
        <span className="req__kind">{a.template.label}</span>
        <span className="pill" data-tone={STATE_TONE[a.state]}>
          {STATE_LABEL[a.state]}
        </span>
        <button className="iconbtn req__close" onClick={onClose} aria-label="Close the request">
          <Icon name="x" size={18} />
        </button>
      </header>

      <div className="req__body">
        <h2 className="req__title">{a.title}</h2>
        <p className="req__count">
          {filled === required.length
            ? `All ${required.length} needed details are in`
            : `${filled} of ${required.length} needed details`}
        </p>
        <dl className="fields">
          <div className="field">
            <dt>Goes to</dt>
            <dd>{where}</dd>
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
        </dl>
      </div>

      <footer className="req__foot">
        {a.state === 'needs_information' && (
          <p>
            {required.length - filled} needed {required.length - filled === 1 ? 'detail is' : 'details are'} still
            missing. Answer in the chat or fill {required.length - filled === 1 ? 'it' : 'them'} in here.
          </p>
        )}

        {a.state === 'ready_for_review' && !confirming && (
          <>
            {!connected && <p>Connect Basecamp to file this as you.</p>}
            <button className="btn btn--go" disabled={editingCount > 0} onClick={() => setConfirming(true)}>
              submit to Basecamp
            </button>
            {editingCount > 0 && <p className="quiet">Save or cancel your edit first.</p>}
          </>
        )}

        {a.state === 'ready_for_review' && confirming && (
          <div className="confirm" role="alertdialog" aria-label="Confirm filing">
            <p>
              File this in <strong>{where}</strong> as <strong>{a.actingAs.displayName}</strong>? It goes in exactly as
              shown above. Nothing else is sent.
            </p>
            <div className="confirm__acts">
              <button
                className="btn btn--go"
                autoFocus
                disabled={editingCount > 0}
                onClick={() => void submit(conv.id)}
              >
                yes, submit to Basecamp
              </button>
              <button className="btn btn--line" onClick={() => setConfirming(false)}>
                keep editing
              </button>
            </div>
          </div>
        )}

        {a.state === 'submitting' && (
          <p role="status">
            <Stripe live>Filing in Basecamp</Stripe>
          </p>
        )}

        {a.state === 'submitted' && a.receipt && (
          <div className="receipt" role="status">
            <p>
              <strong>Submitted.</strong> Reference {a.receipt.reference}, filed as {a.actingAs.displayName}.
            </p>
            <p className="sim sim--block">Simulated. Nothing was filed in Basecamp.</p>
            <Link className="btn btn--line" to="/">
              start another
            </Link>
          </div>
        )}

        {a.state === 'action_required' && a.problem && (
          <div className="problem" role="alert">
            <p>{a.problem.message}</p>
            {a.problem.action === 'reconnect' && (
              <button
                className="btn btn--ink"
                onClick={() => {
                  actions.setBasecamp(true);
                  recover(conv.id);
                }}
              >
                connect Basecamp
              </button>
            )}
            <p className="quiet">You can always file a request directly in Basecamp.</p>
          </div>
        )}
      </footer>
    </aside>
  );
}
