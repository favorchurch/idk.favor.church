import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link, navigate } from '../app/router';
import { QUICK_LINKS } from '../data/articles';
import type { Conversation, Message } from '../data/types';
import { B3 } from '../components/B3';
import { RequestPanel } from '../components/RequestPanel';
import { ago, Byline, Icon, Prose, Stripe, Title } from '../components/ui';
import { DEMO_ISSUE, runTurn, startConversation } from '../services/askService';
import { visibleArticles } from '../store/access';
import { actions, useStore, useViewer } from '../store/store';
import { NotFound } from './States';

const STATE_WORDS = {
  drafting: 'Drafting',
  needs_information: 'Needs information',
  ready_for_review: 'Ready for review',
  submitting: 'Submitting',
  submitted: 'Submitted',
  action_required: 'Action required',
} as const;

interface ComposerProps {
  value: string;
  onChange: (v: string) => void;
  onSend: (text: string) => void;
  hint: string;
  busy?: boolean;
  autoFocus?: boolean;
}

export function Composer({ value, onChange, onSend, hint, busy, autoFocus }: ComposerProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [nudge, setNudge] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [value]);

  function send() {
    const text = value.trim();
    if (busy) return;
    if (!text) {
      // An empty send is not an error. Put the cursor where the question goes and say so.
      ref.current?.focus();
      setNudge(true);
      return;
    }
    setNudge(false);
    onSend(text);
    onChange('');
  }

  function key(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  }

  return (
    <div className="composer" role="group" aria-label="Message to B3">
      <label className="sr" htmlFor="ask-input">
        Your question
      </label>
      <textarea
        id="ask-input"
        ref={ref}
        rows={1}
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={key}
        placeholder="Ask a question, or say what you need from Tech"
        aria-describedby="ask-hint"
      />
      <div className="composer__foot">
        <span id="ask-hint" className="composer__hint" role={nudge ? 'status' : undefined}>
          {nudge && !value.trim() ? 'Type your question first.' : hint}
        </span>
        <button className="send" onClick={send} disabled={busy} aria-label="Send">
          <Icon name="up" size={22} />
        </button>
      </div>
    </div>
  );
}

export function AskPage() {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const fresh = visibleArticles(state, viewer).slice(0, 4);
  // Only this viewer's own conversations. Somebody else's never reach this page.
  const conversations = state.conversations.filter((c) => c.owner === viewer.id);
  const [text, setText] = useState('');

  const starters = viewer.idkRock
    ? [
        { label: 'report an issue', text: DEMO_ISSUE },
        { label: 'request a form', text: 'I need a sign-up form for our volunteer orientation night.' },
        { label: 'which template do I use?', text: 'Which template do I use for an email?' },
        { label: 'what is Awaiting Reply?', text: 'What does Awaiting Reply mean?' },
      ]
    : [
        { label: 'how do requests work?', text: 'How do requests work at Favor?' },
        { label: 'who is B3?', text: 'Who is B3, and how does idk work?' },
        ...(viewer.tier === 'leader' ? [{ label: 'where is my roster?', text: 'Where do I find my team roster?' }] : []),
      ];

  function send(message: string) {
    const id = startConversation(message);
    navigate(`/ask/${id}`);
    void runTurn(id, message);
  }

  return (
    <>
      <section className="band band--ask">
        <div className="wrap band__grid">
          <div className="band__main">
            <h1 className="hero">
              <span>don’t know?</span> <span>ask.</span>
            </h1>
            <p className="hero__sub">
              {viewer.idkRock
                ? 'Ask B3 how something works at Favor. If it needs Tech, B3 helps you file the request.'
                : 'Ask B3 how something works at Favor. It answers from the articles you can see.'}
            </p>
            <Composer
              value={text}
              onChange={setText}
              onSend={send}
              hint={viewer.idkRock ? 'Nothing is filed until you confirm it.' : 'B3 says so when it does not know.'}
            />
            <div className="chips" role="group" aria-label="Things to ask">
              {starters.map((s) => (
                <button
                  key={s.label}
                  className="chip"
                  onClick={() => {
                    setText(s.text);
                    document.getElementById('ask-input')?.focus();
                  }}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          <div className="band__b3">
            <B3 scale={3} context="ask" hatch />
            <Link to="/how-idk-works" className="band__who">
              <Stripe>B3, knowledge worker</Stripe>
            </Link>
          </div>
        </div>
      </section>

      <div className="wrap below">
        <section aria-labelledby="fresh">
          <Title as="h2" className="title--m">
            fresh from B3
          </Title>
          <ul className="rows" id="fresh">
            {fresh.map((a) => (
              <li key={a.slug}>
                <Link to={`/${a.slug}`} className="row">
                  <span className="row__main">
                    <strong>{a.title}</strong>
                    <span>{a.summary}</span>
                  </span>
                  <span className="row__meta">
                    <span>updated {ago(a.updatedAt)}</span>
                    <span>
                      reviewed by <Byline id={a.reviewedBy} />
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <Link to="/knowledge" className="more">
            all knowledge <Icon name="chev" size={16} />
          </Link>
        </section>

        <aside aria-labelledby="quick">
          <Title as="h2" className="title--m">
            quick links
          </Title>
          <QuickLinks id="quick" />
          {conversations.length > 0 && (
            <>
              <h2 className="label">Pick up where you left off</h2>
              <ul className="plain">
                {conversations.slice(0, 4).map((c) => (
                  <li key={c.id}>
                    <Link to={`/ask/${c.id}`}>{c.title}</Link>
                    <span>
                      {c.artifact ? STATE_WORDS[c.artifact.state] : 'A question'}, {ago(c.startedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </aside>
      </div>
    </>
  );
}

export function QuickLinks({ id, links = QUICK_LINKS }: { id?: string; links?: typeof QUICK_LINKS }) {
  const viewer = useViewer();
  const state = useStore((s) => s);
  // An internal quick link is shown only when its article is readable by this viewer.
  const allowed = links.filter((l) => l.external || visibleArticles(state, viewer).some((a) => `/${a.slug}` === l.href));
  return (
    <ul className="quick" id={id}>
      {allowed.map((l) => (
        <li key={l.href}>
          {l.external ? (
            <a href={l.href} target="_blank" rel="noopener noreferrer">
              <span>
                {l.label}
                {l.note && <small>{l.note}</small>}
              </span>
              <Icon name="out" size={16} />
              <span className="sr">(opens in a new tab)</span>
            </a>
          ) : (
            <Link to={l.href}>
              <span>
                {l.label}
                {l.note && <small>{l.note}</small>}
              </span>
              <Icon name="chev" size={16} />
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}

function Reply({ m, conv, onFill }: { m: Message; conv: Conversation; onFill: (t: string) => void }) {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const [missingSent, setMissingSent] = useState(false);
  const running = m.steps?.find((s) => s.status === 'running');
  const question = conv.messages[conv.messages.indexOf(m) - 1]?.text ?? '';
  const sources = (m.sources ?? []).map((slug) => state.articles[slug]).filter((a) => a !== undefined);

  return (
    <li className="msg msg--b3">
      <span className="msg__who">
        <Stripe live={Boolean(running) || Boolean(m.streaming)}>B3</Stripe>
      </span>
      {m.steps && m.steps.length > 0 && (
        <details className="steps">
          <summary>
            <Icon name="chev" size={14} />
            {running ? running.label : `Worked through ${m.steps.length} ${m.steps.length === 1 ? 'step' : 'steps'}`}
          </summary>
          <ol>
            {m.steps.map((s) => (
              <li key={s.id} data-status={s.status}>
                {s.label}
              </li>
            ))}
          </ol>
        </details>
      )}
      <div className="msg__text" aria-busy={m.streaming || undefined}>
        <Prose text={m.text} />
      </div>

      {sources.length > 0 && (
        <p className="from">
          From{' '}
          {sources.map((a) => (
            <Link key={a.slug} to={`/${a.slug}`}>
              {a.title}
            </Link>
          ))}
          <span>reviewed {ago(sources[0]!.reviewedAt)}</span>
        </p>
      )}

      {m.offerRequest && !conv.busy && (
        <div className="msg__acts">
          <button className="btn btn--line" onClick={() => onFill('I need ')}>
            start a request
          </button>
        </div>
      )}

      {m.uncertain && !m.streaming && (
        <div className="msg__acts">
          <Link className="btn btn--line" to={`/knowledge?q=${encodeURIComponent(question)}`}>
            search knowledge
          </Link>
          {viewer.idkRock && (
            <button className="btn btn--line" onClick={() => onFill('I need ')}>
              start a request to Tech
            </button>
          )}
          {missingSent ? (
            <span className="quiet" role="status">
              Sent to the editors. (simulated)
            </span>
          ) : (
            <button
              className="btn btn--ghost"
              onClick={() => {
                actions.reportMissing(viewer.id, question);
                setMissingSent(true);
              }}
            >
              tell the editors it’s missing
            </button>
          )}
        </div>
      )}

      {m.scope && (
        <p className="notice">
          {m.scope === 'unrelated' ? (
            <>
              For anything else, your own AI is the place.{' '}
              <a href="https://ai-usage.favor.church" target="_blank" rel="noopener noreferrer">
                Favor AI Guidelines
              </a>
              <span className="sr"> (opens in a new tab)</span>
            </>
          ) : (
            'Nothing was drafted.'
          )}
        </p>
      )}

      {m.failed && (
        <div className="msg__acts">
          <button className="btn btn--line" onClick={() => void runTurn(conv.id, question)}>
            try again
          </button>
        </div>
      )}

      {m.suggestedReply && !conv.busy && (
        <div className="msg__acts">
          <button className="chip chip--paper" onClick={() => onFill(m.suggestedReply!)}>
            use a sample answer
          </button>
        </div>
      )}
    </li>
  );
}

export function ConversationPage({ id }: { id: string }) {
  const viewer = useViewer();
  // Someone else's conversation answers like one that does not exist.
  const conv = useStore((s) => s.conversations.find((c) => c.id === id && c.owner === viewer.id));
  const [text, setText] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [sheet, setSheet] = useState(false);
  const logEnd = useRef<HTMLDivElement>(null);
  const count = conv?.messages.length ?? 0;
  const tail = conv?.messages.at(-1)?.text.length ?? 0;

  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: 'end' });
  }, [count, tail]);

  // A draft arriving for the first time opens its sheet on narrow screens.
  const hasArtifact = Boolean(conv?.artifact);
  useEffect(() => {
    if (hasArtifact) setSheet(true);
  }, [hasArtifact]);

  if (!conv) return <NotFound />;

  // Everything else steps back only while the request is being confirmed or filed.
  const state = conv.artifact?.state;
  const stepBack = (confirming && state === 'ready_for_review') || state === 'submitting';

  function fill(t: string) {
    setText(t);
    document.getElementById('ask-input')?.focus();
  }

  return (
    <div className="work" data-artifact={hasArtifact || undefined} data-confirming={stepBack || undefined}>
      <section className="talk" aria-label="Conversation" inert={stepBack || undefined}>
        <div className="talk__head">
          <h1 className="talk__title">{conv.title}</h1>
          <span className="sim">scripted demo</span>
          {conv.artifact && (
            <button className="btn btn--line talk__req" onClick={() => setSheet(true)}>
              <Icon name="doc" size={16} /> request
            </button>
          )}
          <Link className="btn btn--ghost" to="/">
            new
          </Link>
        </div>
        <ol className="log">
          {conv.messages.map((m) =>
            m.from === 'you' ? (
              <li key={m.id} className="msg msg--you">
                <p>{m.text}</p>
              </li>
            ) : (
              <Reply key={m.id} m={m} conv={conv} onFill={fill} />
            ),
          )}
        </ol>
        <div ref={logEnd} className="log-end" />
        <div className="talk__dock">
          <div className="perch">
            <B3 context="ask" scale={2} />
          </div>
          <Composer
            value={text}
            onChange={setText}
            onSend={(t) => void runTurn(conv.id, t)}
            busy={conv.busy}
            autoFocus
            hint={
              conv.busy
                ? 'B3 is working on it.'
                : viewer.idkRock
                  ? 'Nothing is filed until you confirm it.'
                  : 'B3 says so when it does not know.'
            }
          />
        </div>
      </section>
      {conv.artifact && (
        <RequestPanel
          conv={conv}
          confirming={confirming}
          setConfirming={setConfirming}
          open={sheet}
          onClose={() => setSheet(false)}
        />
      )}
    </div>
  );
}
