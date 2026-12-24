// The operator's view of questions people chose to send to B3 (founder decision #58): for someone
// with `operate`, and nobody else. It shows only what each asker confirmed sending: never who they
// are, never the rest of their conversation, never a file they did not tick. A question that was
// taken back, or closed and deleted, shows nothing of what was shared. The operator may add an
// answer; B3 reads it, and the asker sees it only if B3 publishes or follows up with it.
//
// Anyone else gets the same page as an address that does not exist, and the service answers 404.
import { useEffect, useRef, useState } from 'react';
import * as api from '../api/client';
import { ApiError } from '../api/http';
import type { AdminAnswer, AdminGap } from '../api/types';
import { Link } from '../app/router';
import { ago, fmtDate, Icon, Title } from '../components/ui';
import { fmtSize } from '../services/attachments';
import { setCorner } from '../store/layout';
import { useStore } from '../store/store';
import { NotFound, NotLoaded } from './States';

const messagesWord = (n: number) => `${n} ${n === 1 ? 'message' : 'messages'}`;

const BASE = '/knowledge/b3-questions';

const STATUS: Record<AdminGap['status'], string> = {
  received: 'B3 has it',
  researching: 'B3 is looking into it',
  answered: 'Answered',
  working: 'With Tech, as B3’s own item',
  closed: 'Closed',
  withdrawn: 'Taken back',
};
const statusWord = (g: AdminGap) => (g.status === 'closed' && g.resolution === 'insufficient-evidence' ? 'Not enough to go on yet' : STATUS[g.status]);

/** What was shared, in a line. Never more than the asker sent. */
function gist(g: AdminGap): string {
  if (!g.shared) return g.status === 'withdrawn' ? 'The asker took this back. What they shared was deleted.' : 'Closed. What was shared was deleted.';
  if (g.shared.kind === 'summary') return g.shared.summary;
  const asked = [...g.shared.messages].reverse().find((m) => m.from === 'you')?.text ?? '';
  return asked || messagesWord(g.shared.messages.length);
}

export const useOperator = () => useStore((s) => s.capabilities.includes('operate'));

export function QuestionsPage() {
  const operator = useOperator();
  // The service sends the questions a page at a time, newest first; `next` is where the older ones start.
  const [got, setGot] = useState<{ gaps: AdminGap[]; next: string | null; failed: boolean; loaded: boolean }>({ gaps: [], next: null, failed: false, loaded: false });
  const [older, setOlder] = useState<'idle' | 'reading' | 'failed'>('idle');
  useEffect(() => setCorner({ context: 'knowledge', slot: null, inset: 0, pose: null }), []);
  useEffect(() => {
    if (!operator) return;
    let live = true;
    api
      .adminGaps()
      .then((r) => live && setGot({ gaps: r.gaps, next: r.next, failed: false, loaded: true }))
      .catch(() => live && setGot({ gaps: [], next: null, failed: true, loaded: true }));
    return () => {
      live = false;
    };
  }, [operator]);
  if (!operator) return <NotFound />;

  const readOlder = () => {
    const before = got.next;
    if (!before || older === 'reading') return;
    setOlder('reading');
    api
      .adminGaps(before)
      .then((r) => {
        // A question can appear on both pages if the list moved between reads: it is shown once.
        setGot((g) => (g.next === before ? { ...g, gaps: [...g.gaps, ...r.gaps.filter((x) => !g.gaps.some((y) => y.id === x.id))], next: r.next } : g));
        setOlder('idle');
      })
      .catch(() => setOlder('failed'));
  };

  const waiting = got.gaps.filter((g) => g.kept && g.status !== 'answered');
  const rest = got.gaps.filter((g) => !waiting.includes(g));
  const row = (g: AdminGap) => (
    <li key={g.id}>
      <Link to={`${BASE}/${g.id}`} className="row">
        <span className="row__main">
          <strong>{gist(g)}</strong>
          <span>
            {g.shared ? (g.shared.kind === 'summary' ? 'A summary the asker approved' : `The conversation as it stood, ${messagesWord(g.shared.messages.length)}`) : 'Nothing kept'}
            {g.answers > 0 ? `. ${g.answers} ${g.answers === 1 ? 'answer' : 'answers'} added.` : '.'}
          </span>
        </span>
        <span className="row__meta">
          <span className="pill">{statusWord(g)}</span>
          <span>sent {ago(g.sentAt)}</span>
        </span>
      </Link>
    </li>
  );

  return (
    <div className="page__in page">
      <Title className="title--l">questions sent to B3</Title>
      <p className="dek">
        What people chose to send B3 when idk had no answer, exactly as they confirmed it. Not who sent it, and nothing
        else from their conversations. Add what you know; B3 uses it, and the asker sees it only through B3.
      </p>
      {!got.loaded ? (
        <p className="quiet loading" aria-busy="true">
          Getting the questions…
        </p>
      ) : got.failed ? (
        <p className="quiet" role="alert">
          idk could not load the questions. Try again in a moment.
        </p>
      ) : (
        <>
          <section aria-labelledby="q-open">
            <Title as="h2" className="title--m" id="q-open">
              still open
            </Title>
            {waiting.length ? (
              <ul className="rows">{waiting.map(row)}</ul>
            ) : got.next ? (
              <p className="empty">Nothing is waiting among the newest questions. Older ones may still be open.</p>
            ) : (
              <p className="empty">Nothing is waiting. B3 has the rest.</p>
            )}
          </section>
          {rest.length > 0 && (
            <section aria-labelledby="q-rest">
              <Title as="h2" className="title--m" id="q-rest">
                answered, taken back or closed
              </Title>
              <ul className="rows rows--tight">{rest.map(row)}</ul>
            </section>
          )}
          {got.next && (
            <button className="btn btn--line more" onClick={readOlder} disabled={older === 'reading'} aria-busy={older === 'reading'}>
              show older questions
            </button>
          )}
          {older === 'failed' && (
            <p className="quiet" role="alert">
              idk could not read the older questions this time. Try again in a moment.
            </p>
          )}
        </>
      )}
    </div>
  );
}

export function QuestionPage({ id }: { id: string }) {
  const operator = useOperator();
  const [got, setGot] = useState<{ gap: AdminGap | null; answers: AdminAnswer[]; missing: boolean; failed?: boolean }>({ gap: null, answers: [], missing: false });
  const [body, setBody] = useState('');
  const [links, setLinks] = useState('');
  const [sending, setSending] = useState(false);
  const [said, setSaid] = useState('');
  const saidLine = useRef<HTMLParagraphElement>(null);
  useEffect(() => setCorner({ context: 'knowledge', slot: null, inset: 0, pose: null }), []);
  // The question this page shows now: a read for another one that answers late is dropped.
  const shown = useRef(id);
  shown.current = id;
  const load = () => {
    const asked = id;
    return api
      .adminGap(asked)
      .then((r) => {
        if (shown.current === asked) setGot({ gap: r.gap, answers: r.answers, missing: false });
      })
      // Only a 404 is "not there"; anything else is the service not answering this time.
      .catch((error: unknown) => {
        if (shown.current !== asked) return;
        const gone = error instanceof ApiError && error.notFound;
        setGot({ gap: null, answers: [], missing: gone, failed: !gone });
      });
  };
  useEffect(() => {
    if (operator) void load();
  }, [operator, id]);
  if (!operator || got.missing) return <NotFound />;
  if (got.failed) {
    return <NotLoaded onRetry={() => { setGot({ gap: null, answers: [], missing: false }); void load(); }} />;
  }
  const g = got.gap;
  if (!g) {
    return (
      <div className="page__in page page--narrow">
        <p className="quiet loading" aria-busy="true">
          Getting the question…
        </p>
      </div>
    );
  }

  const list = links
    .split(/\s+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const badLink = list.find((l) => !/^https:\/\/\S+$/.test(l));

  return (
    <div className="page__in page page--narrow">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link to={BASE}>questions sent to B3</Link>
        <Icon name="chev" size={14} />
        <span>{statusWord(g)}</span>
      </nav>
      <Title className="title--l">a question sent to B3</Title>

      <dl className="ledger">
        <div className="ledger__row">
          <dt>Sent</dt>
          <dd>
            <span>
              {fmtDate(g.sentAt)}. {statusWord(g)}.
              {g.expectedBy ? ` B3 expects to come back to it by ${fmtDate(g.expectedBy)}.` : ''}
            </span>
          </dd>
        </div>
        <div className="ledger__row">
          <dt>Shared</dt>
          <dd>
            {!g.shared ? (
              <span>{gist(g)}</span>
            ) : g.shared.kind === 'summary' ? (
              <span>{g.shared.summary}</span>
            ) : (
              <ol className="gapsheet__log">
                {g.shared.messages.map((m, i) => (
                  <li key={i}>
                    <strong>{m.from === 'you' ? 'The asker' : 'idk'}</strong>
                    <span>{m.text.replace(/\*\*/g, '')}</span>
                  </li>
                ))}
              </ol>
            )}
          </dd>
        </div>
        <div className="ledger__row">
          <dt>Files</dt>
          <dd>
            <span>
              {g.shared?.files.length
                ? g.shared.files.map((f) => `${f.name} (${fmtSize(f.size)})`).join(', ')
                : 'None. Only files the asker ticked are ever shared, and they are not opened here.'}
            </span>
          </dd>
        </div>
      </dl>

      <section aria-labelledby="q-answers">
        <Title as="h2" className="title--s" id="q-answers">
          answers added
        </Title>
        {got.answers.length ? (
          <ul className="rows rows--tight">
            {got.answers.map((a) => (
              <li key={a.id} className="row row--static">
                <span className="row__main">
                  <strong>{a.mine ? 'You' : 'Another operator'}</strong>
                  <span>{a.body}</span>
                  {a.links.length > 0 && <span>{a.links.join(' ')}</span>}
                </span>
                <span className="row__meta">
                  <span>{ago(a.createdAt)}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty">No answers yet.</p>
        )}
      </section>

      {g.kept ? (
        <form
          className="form"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (!body.trim() || badLink || sending) return;
            setSending(true);
            setSaid('');
            api
              .adminAnswer(g.id, { body: body.trim(), links: list })
              .then(() => {
                setBody('');
                setLinks('');
                setSaid('Added. B3 reads it next time it works on this question.');
                // A refresh that fails keeps the page as it is: the answer was added, so it must not
                // look as if it was not, or be sent twice.
                return api
                  .adminGap(g.id)
                  .then((r) => setGot({ gap: r.gap, answers: r.answers, missing: false }))
                  .catch(() =>
                    setSaid('Added. B3 reads it next time it works on this question. The list did not refresh; reload the page to see it.'),
                  );
              })
              .catch((error: unknown) => {
                // Taken back or closed meanwhile: read it again, so the page stops offering the form
                // and no longer shows words that were deleted.
                if (error instanceof ApiError && error.code === 'not_kept') void load();
                setSaid(
                  error instanceof ApiError && error.code === 'too_many'
                    ? 'You have added as many answers as idk takes in a day. Try again tomorrow.'
                    : error instanceof ApiError && error.detail.length
                      ? error.detail.join(' ')
                      : 'That answer was not added. Try again.',
                );
              })
              .finally(() => {
                setSending(false);
                // The button was disabled while it ran, which can drop focus: keep it at the result.
                requestAnimationFrame(() => {
                  const at = document.activeElement;
                  if (!at || at === document.body) saidLine.current?.focus();
                });
              });
          }}
        >
          <Title as="h2" className="title--s">
            add what you know
          </Title>
          <label htmlFor="q-body">Your answer</label>
          <textarea id="q-body" rows={5} value={body} onChange={(ev) => setBody(ev.target.value)} maxLength={8000} />
          <label htmlFor="q-links">Links to where it comes from (optional, https only, one per line)</label>
          <textarea id="q-links" rows={2} value={links} onChange={(ev) => setLinks(ev.target.value)} aria-invalid={Boolean(badLink) || undefined} />
          {badLink && <p className="help">Only https links. Check “{badLink.slice(0, 60)}”.</p>}
          <p className="help">The asker does not see this. B3 does, and decides what to write or tell them.</p>
          <div className="acts">
            <button className="btn btn--ink" disabled={!body.trim() || Boolean(badLink) || sending}>
              add the answer
            </button>
          </div>
          <p className="quiet" role="status" ref={saidLine} tabIndex={-1}>
            {said}
          </p>
        </form>
      ) : (
        <p className="quiet">Nothing is kept for this question any more, so there is nothing to answer.</p>
      )}
    </div>
  );
}
