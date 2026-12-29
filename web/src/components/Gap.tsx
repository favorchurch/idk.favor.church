// A question idk could not answer, and what its asker chose to do about it. Three parts:
//   the SHEET, where the person sees exactly what would go to B3 before any of it does;
//   the RECEIPT, which stays in the conversation and says where B3 has got to;
//   the ROW, the same question in the person's own list.
// Nothing is shared by opening the sheet. The only thing that sends is its last button.
import { useEffect, useId, useRef, useState } from 'react';
import { ApiError } from '../api/http';
import type { GapPreview } from '../api/types';
import { Link } from '../app/router';
import { person } from '../data/people';
import type { Conversation, Gap, GapStatus } from '../data/types';
import { fmtSize } from '../services/attachments';
import { offerFor, preview, sendToB3, withdraw, type Choice } from '../services/gaps';
import { readable } from '../store/access';
import { refreshGaps, useStore, useViewer } from '../store/store';

/**
 * The service's own preview of a choice. Asked again a moment after the choice changes, and only the
 * preview for the choice now on screen counts: a late answer for an older choice is dropped.
 */
function usePreview(conversationId: string, choice: Choice) {
  // The choice, and how many times the person asked to try again: either reads the preview anew.
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([choice, attempt]);
  const [got, setGot] = useState<{ key: string; preview: GapPreview | null; failed: string }>({ key: '', preview: null, failed: '' });
  useEffect(() => {
    const controller = new AbortController();
    const t = setTimeout(() => {
      preview(conversationId, (JSON.parse(key) as [Choice, number])[0], controller.signal)
        .then((p) => !controller.signal.aborted && setGot({ key, preview: p, failed: '' }))
        .catch((e: unknown) => !controller.signal.aborted && setGot({ key, preview: null, failed: previewFailure(e) }));
    }, 250);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [conversationId, key]);
  const retry = () => setAttempt((n) => n + 1);
  return got.key === key ? { ...got, retry } : { key, preview: null, failed: '', retry };
}

/**
 * Why the preview did not come back, in words the person can act on. The service says when a
 * conversation is too long to send whole; anything else is it not answering this time.
 */
/**
 * Refusals the service sends as a code alone. Each says what to change: asking again would only be
 * refused again.
 */
/** The most files one question carries. The service refuses more. */
export const FILES_MAX = 10;

const REFUSED: Record<string, string> = {
  summary_required: 'Write a summary to send, or send the conversation instead.',
  summary_too_long: 'The summary is too long. Keep it to 2,000 characters.',
  payload_too_large: 'This is more than B3 takes in one question. Send a shorter summary instead.',
  nothing_to_send: 'There is nothing you wrote in this conversation to send yet.',
  not_found: 'This conversation is no longer here, so there is nothing to send from it.',
  forbidden: 'Your account can’t send questions to B3.',
  invalid_files: `Tick up to ${FILES_MAX} files to send with one question.`,
};

/** Why a question was not taken back. Only an outage is worth trying again. */
export function takeBackFailure(e: unknown): string {
  if (e instanceof ApiError && (e.code === 'not_open' || e.status === 404)) {
    return 'B3 has already closed this question, so there is nothing to take back.';
  }
  return 'Your question wasn’t taken back. B3 still has it, so you can try again.';
}

export function previewFailure(e: unknown): string {
  const refused = e instanceof ApiError ? REFUSED[e.code] : undefined;
  if (refused) return refused;
  if (e instanceof ApiError && e.status === 413) return 'This conversation is too long to send whole. Send a summary instead.';
  if (e instanceof ApiError && e.status === 400 && e.detail.length) return e.detail.join(' ');
  return 'idk could not put together what would go. Nothing was sent.';
}

/** Why a send was refused. Only a changed preview is fixed by reading it again. */
export function sendFailure(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 409 && e.code === 'already_sent') {
      return ['Nothing was sent. You have already sent this to B3.', ...e.detail].join(' ');
    }
    if (e.status === 409) return 'Nothing was sent. What would go changed while you were reading. Read it again, then send.';
    if (e.status === 429) return 'Nothing was sent. You have sent B3 as many questions as idk takes in a day. Try again tomorrow.';
    const refused = REFUSED[e.code];
    if (refused) return `Nothing was sent. ${refused}`;
    if (e.status === 413) return 'Nothing was sent. This conversation is too long to send whole. Send a summary instead.';
    if (e.status === 400 && e.detail.length) return ['Nothing was sent.', ...e.detail].join(' ');
  }
  return 'Nothing was sent. idk did not answer this time. Try again in a moment.';
}
import { ago, Confirm, fmtDate, Icon, Stripe } from './ui';
import { PRIVACY } from '../data/privacy';

const STATUS: Record<GapStatus, { label: string; tone: 'good' | 'warn' | undefined }> = {
  received: { label: 'B3 has it', tone: undefined },
  researching: { label: 'B3 is looking into it', tone: 'warn' },
  answered: { label: 'Answered', tone: 'good' },
  working: { label: 'With Tech, as B3’s own item', tone: 'warn' },
  closed: { label: 'Closed', tone: undefined },
  withdrawn: { label: 'You took it back', tone: undefined },
};

/** The service's own rule: a question can be taken back until it is withdrawn, or closed and deleted. */
const open = (g: Gap) => g.status !== 'withdrawn' && !(g.status === 'closed' && g.resolution !== 'insufficient-evidence');

/** Its label: "not enough evidence yet" is a closing that keeps the question, so it says so. */
const statusOf = (g: Gap) =>
  g.status === 'closed' && g.resolution === 'insufficient-evidence' ? { label: 'Not enough to go on yet', tone: undefined } : STATUS[g.status];

/** What deleting the conversation does to a sent question: nothing. Every receipt says so. */
const KEPT_NOTE = 'Deleting the conversation does not take this back. Only “take it back” does.';

/** What went, in words. Never more than what was really shared. */
export function sharedWords(g: Gap): string {
  if (g.status === 'withdrawn') return 'You took this back, and what you shared was deleted from B3’s side.';
  const what = g.shared === 'summary' ? 'a summary you approved' : `the conversation as it stood, ${g.messages} ${g.messages === 1 ? 'message' : 'messages'}`;
  const files = g.files.length ? `, with ${g.files.length} ${g.files.length === 1 ? 'file' : 'files'}` : ', and no files';
  return `You shared ${what}${files}.`;
}

export function GapSheet({ conv, onClose }: { conv: Conversation; onClose: () => void }) {
  const viewer = useViewer();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const offer = offerFor(conv);
  const [shared, setShared] = useState<Gap['shared']>('summary');
  const [summary, setSummary] = useState(offer.summary);
  const [files, setFiles] = useState<string[]>([]);

  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
  }, []);

  const device = conv.protection === 'device';
  // A ticked file that has since expired is no longer offered, and has no box left to untick: it
  // stops being part of the choice, rather than having every preview and send refused for it.
  const chosen = files.filter((fid) => offer.files.some((f) => f.id === fid));
  const choice: Choice = { shared, summary, files: chosen, ...(device ? { messages: offer.messages } : {}) };
  const got = usePreview(conv.id, choice);
  const shown = got.preview;
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState('');
  const ready = (shared === 'conversation' || summary.trim().length > 0) && Boolean(shown) && !sending;

  return (
    <dialog
      ref={ref}
      className="ask gapsheet"
      aria-labelledby={id}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) ref.current?.close();
      }}
    >
      <form
        className="ask__in"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready || !shown) return;
          setSending(true);
          setRefused('');
          // Sent with the digest of exactly what the sheet shows. If the service's payload has
          // changed since, nothing is sent and the sheet says so.
          sendToB3(conv.id, choice, shown.digest)
            .then(() => ref.current?.close())
            .catch((e: unknown) => {
              setRefused(sendFailure(e));
              // What would go changed: the sheet reads it again, so what the person sends next is current.
              if (e instanceof ApiError && e.code === 'preview_changed') got.retry();
            })
            .finally(() => setSending(false));
        }}
      >
        <h2 id={id} className="title title--s">
          send this to B3?
        </h2>
        <div className="ask__body">
          <p>
            <Stripe>B3</Stripe> keeps the knowledge base. If you send this, B3 looks for the answer and writes it down for
            the next person. Nothing has been shared yet.
          </p>

          <fieldset className="gapsheet__pick">
            <legend>What to send</legend>
            <label>
              <input type="radio" name="shared" checked={shared === 'summary'} onChange={() => setShared('summary')} />
              <span>
                <strong>A summary</strong>
                <small>Only these words. Change them however you like.</small>
              </span>
            </label>
            <label>
              <input type="radio" name="shared" checked={shared === 'conversation'} onChange={() => setShared('conversation')} />
              <span>
                <strong>This conversation</strong>
                <small>
                  All {offer.messages.length} {offer.messages.length === 1 ? 'message' : 'messages'}, exactly as written.
                </small>
              </span>
            </label>
          </fieldset>

          {(offer.files.length > 0 || offer.gone.length > 0) && (
            <fieldset className="gapsheet__pick">
              <legend>Files</legend>
              {offer.files.length > FILES_MAX && <p className="quiet">Tick up to {FILES_MAX}.</p>}
              {offer.files.map((f) => (
                <label key={f.id}>
                  <input
                    type="checkbox"
                    checked={files.includes(f.id)}
                    disabled={!files.includes(f.id) && chosen.length >= FILES_MAX}
                    onChange={() => setFiles(files.includes(f.id) ? files.filter((x) => x !== f.id) : [...files, f.id])}
                  />
                  <span>
                    <strong>{f.name}</strong>
                    <small>{fmtSize(f.size)}. Not included unless you tick it.</small>
                  </span>
                </label>
              ))}
              {offer.gone.map((name) => (
                <p key={name} className="gapsheet__gone">
                  <Icon name="clock" size={16} /> {name} expired and no longer exists, so it cannot be sent.
                </p>
              ))}
            </fieldset>
          )}

          <div className="gapsheet__preview" aria-live="polite" aria-busy={!shown || undefined}>
            <p className="label">Exactly what B3 will receive</p>
            <dl>
              <div>
                <dt>From</dt>
                <dd>{shown?.from ?? viewer.name}, so B3 can come back to you here</dd>
              </div>
              <div>
                <dt>{shared === 'summary' ? 'Summary' : 'Conversation'}</dt>
                <dd>
                  {shared === 'summary' ? (
                    <>
                      <label className="sr" htmlFor={`${id}-sum`}>
                        Your summary
                      </label>
                      <textarea id={`${id}-sum`} rows={3} maxLength={2000} value={summary} onChange={(e) => setSummary(e.target.value)} />
                    </>
                  ) : (
                    <ol className="gapsheet__log">
                      {(shown?.messages ?? []).map((m, i) => (
                        <li key={i}>
                          <strong>{m.from === 'you' ? 'You' : 'idk'}</strong>
                          <span>{m.text.replace(/\*\*/g, '')}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                </dd>
              </div>
              <div>
                <dt>Files</dt>
                <dd>{shown ? (shown.files.length ? shown.files.map((f) => f.name).join(', ') : 'None') : '…'}</dd>
              </div>
            </dl>
            {got.failed && (
              <p className="quiet">
                {got.failed}{' '}
                <button type="button" className="textbtn" onClick={got.retry}>
                  try again
                </button>
              </p>
            )}
          </div>

          <ul className="gapsheet__terms">
            <li>B3 may write an article from this. It never quotes you or names you in one.</li>
            <li>
              If it turns out to be work for a person, B3 may open a work item under its own name,{' '}
              <span className="nb">bananabot@favor.church</span>. It never files a request as you.
            </li>
            <li>You can take this back from your knowledge page, and B3 deletes what you shared.</li>
            <li>Marco, who looks after idk, can read what you send here and add to B3’s answer. Your other conversations aren’t part of it.</li>
            {device && <li>{PRIVACY.toB3}</li>}
          </ul>
          {refused && (
            <p className="quiet" role="alert">
              {refused}
            </p>
          )}
        </div>
        <div className="ask__acts">
          <button type="button" className="btn btn--line" autoFocus onClick={() => ref.current?.close()}>
            never mind
          </button>
          <button className="btn btn--ink" disabled={!ready}>
            <Icon name="send" size={16} /> send to B3
          </button>
        </div>
      </form>
    </dialog>
  );
}

function Shared({ gap }: { gap: Gap }) {
  if (gap.status === 'withdrawn') return null;
  return (
    <details className="why gap__shared">
      <summary>
        <Icon name="chev" size={14} />
        See what you shared
      </summary>
      <div className="why__body">
        <dl className="gap__dl">
          <div>
            <dt>Sent</dt>
            <dd>{fmtDate(gap.sentAt)}</dd>
          </div>
          <div>
            <dt>{gap.shared === 'summary' ? 'Summary' : 'Conversation'}</dt>
            <dd>{gap.shared === 'summary' ? gap.summary : `${gap.messages} messages, as they stood when you sent them.`}</dd>
          </div>
          <div>
            <dt>Files</dt>
            <dd>{gap.files.length ? gap.files.join(', ') : 'None'}</dd>
          </div>
        </dl>
      </div>
    </details>
  );
}

function Outcome({ gap }: { gap: Gap }) {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const article = gap.article ? readable(state, viewer, gap.article) : null;
  return (
    <>
      {gap.outcome && <p className="gap__outcome">{gap.outcome}</p>}
      {gap.resolution === 'insufficient-evidence' && gap.status === 'closed' && (
        <p className="gap__line">
          <Icon name="info" size={18} />
          <span>
            <Stripe>B3</Stripe> could not find enough evidence to write an answer yet, so it wrote nothing. Your question
            stays with B3 until you take it back.
          </span>
        </p>
      )}
      {gap.expectedBy && open(gap) && (
        <p className="gap__line">
          <Icon name="clock" size={18} />
          <span>
            <Stripe>B3</Stripe> expects to come back to you by <span className="nb">{fmtDate(gap.expectedBy)}</span>.
          </span>
        </p>
      )}
      {article && (
        <p className="gap__line">
          <Icon name="book" size={18} />
          <span>
            Written into <Link to={`/${article.slug}`}>{article.title}</Link>
          </span>
        </p>
      )}
      {gap.workItem && (
        <p className="gap__line">
          <Icon name="doc" size={18} />
          <span>
            <strong>{gap.workItem.title}</strong>, opened in Basecamp by <Stripe>B3</Stripe> as{' '}
            <span className="nb">{person('b3').account}</span>, {gap.workItem.reference}. B3’s own item, not a request from
            you.
          </span>
        </p>
      )}
      {gap.toldFounder && (
        <p className="gap__line">
          <Icon name="hand" size={18} />
          <span>
            B3 asked Marco in Google Chat.
          </span>
        </p>
      )}
    </>
  );
}

function TakeBack({ gap }: { gap: Gap }) {
  const [asking, setAsking] = useState(false);
  const [trouble, setTrouble] = useState('');
  if (!open(gap)) return null;
  return (
    <>
      <button className="textbtn" onClick={() => setAsking(true)}>
        take it back
      </button>
      {/* The dialog closes at once, so a refusal is said here, never left looking like it worked. */}
      {trouble && <p role="alert">{trouble}</p>}
      {asking && (
        <Confirm
          title="take this question back?"
          yes="take it back"
          no="leave it with B3"
          onClose={() => setAsking(false)}
          onYes={() => {
            setTrouble('');
            void withdraw(gap.id).catch((e: unknown) => {
              setTrouble(takeBackFailure(e));
              // Closed by B3 meanwhile: read the questions again, so the receipt says how it ended.
              if (e instanceof ApiError && (e.code === 'not_open' || e.status === 404)) void refreshGaps().catch(() => {});
            });
          }}
        >
          <p>B3 stops working on it and deletes what you shared. Your conversation stays here.</p>
          {gap.workItem && <p>The work item B3 opened is B3’s own, so it stays open in Basecamp.</p>}
        </Confirm>
      )}
    </>
  );
}

/** Questions this tab has already read the list again for, so many receipts cost one read each. */
const lookedFor = new Map<string, Promise<void>>();
function lookFor(id: string): Promise<void> {
  let read = lookedFor.get(id);
  if (!read) {
    read = refreshGaps().catch(() => {});
    lookedFor.set(id, read);
  }
  return read;
}

/** The receipt, in the conversation the question came from. It updates as B3 works. */
export function GapReceipt({ id }: { id: string }) {
  const viewer = useViewer();
  const gap = useStore((s) => s.gaps.find((g) => g.id === id));
  void viewer;
  // Sent from another tab or device: this tab has not read it yet, so it reads the questions again
  // once before saying the question is gone.
  const [looked, setLooked] = useState(false);
  const missing = !gap;
  useEffect(() => {
    if (!missing || looked) return;
    let live = true;
    void lookFor(id).finally(() => {
      if (live) setLooked(true);
    });
    return () => {
      live = false;
    };
  }, [id, missing, looked]);
  if (!gap) return looked ? <p className="quiet">This question is no longer with B3.</p> : null;
  return (
    <div className="gap" role="status" aria-label="Your question to B3">
      <div className="gap__head">
        <Stripe live={gap.status === 'received' || gap.status === 'researching'}>Sent to B3</Stripe>
        <span className="pill" data-tone={statusOf(gap).tone}>
          {statusOf(gap).label}
        </span>
      </div>
      <p className="gap__what">{sharedWords(gap)}</p>
      <Outcome gap={gap} />
      {open(gap) && <p className="gap__what">{gap.retention?.kept ? gap.retention.note : KEPT_NOTE}</p>}
      <div className="gap__foot">
        <Shared gap={gap} />
        <TakeBack gap={gap} />
      </div>
    </div>
  );
}

/** The same question, in the person's own list. */
/**
 * One line on where a sent question stands. A question taken back keeps whatever B3 last said, so
 * that is not shown as if B3 were still on it.
 */
export function whereItStands(gap: Gap): string {
  if (gap.status === 'withdrawn') return 'B3 will not work on it now.';
  return gap.outcome ?? (gap.status === 'received' ? 'B3 has it, and has not started yet.' : '');
}

export function GapRow({ gap, full }: { gap: Gap; full?: boolean }) {
  return (
    <li className="gaprow">
      <div className="row row--static">
        <span className="row__main">
          <strong>
            {/* Once B3's copy is deleted the words are gone from here too. They are still in the person's own conversation. */}
            <Link to={`/ask/${gap.conversationId}`}>
              {gap.question || (gap.status === 'withdrawn' ? 'A question you took back' : 'A question B3 closed')}
            </Link>
          </strong>
          <span>{whereItStands(gap)}</span>
        </span>
        <span className="row__meta">
          <span className="pill" data-tone={statusOf(gap).tone}>
            {statusOf(gap).label}
          </span>
          <span>sent {ago(gap.sentAt)}</span>
        </span>
      </div>
      {full && (
        <div className="gaprow__more">
          <p className="gap__what">{sharedWords(gap)}</p>
          <Outcome gap={{ ...gap, outcome: undefined }} />
          {open(gap) && <p className="gap__what">{gap.retention?.kept ? gap.retention.note : KEPT_NOTE}</p>}
          <div className="gap__foot">
            <Shared gap={gap} />
            <TakeBack gap={gap} />
          </div>
        </div>
      )}
    </li>
  );
}
