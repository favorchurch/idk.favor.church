// Ask: a new conversation, and a conversation. The main experience is a conversation, so this is
// all there is: a greeting, a composer, your own words and idk's, and a request that appears
// beside them when one is needed.
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ApiError } from '../api/http';
import { Link, navigate, parse, useRoute } from '../app/router';
import type { Attachment, Conversation, Message } from '../data/types';
import { AttachmentChip, Composer } from '../components/Composer';
import { RequestPanel, STATE_LABEL, STATE_TONE } from '../components/RequestPanel';
import { GapReceipt, GapSheet } from '../components/Gap';
import { OwnAIButton } from '../components/OwnAI';
import { OutOfUsage, UsageMeter } from '../components/Usage';
import { useUsage } from '../services/usage';
import { ago, BasecampMark, Dots, Icon, Prose, Stripe } from '../components/ui';
import { contextOf, followWriting, PrivacyUnknownError, replyToRetry, REQUEST_OPENER, retry, runTurn, startConversation, STARTERS, stopTurn, takeOffer } from '../services/ask';
import { conversationsOf, readable, stampState } from '../store/access';
import { setCorner, setSearching } from '../store/layout';
import { actions, devicePreferred, getState, isLocked, loadConversation, refreshConversations, shownTitle, useStore, useViewer } from '../store/store';
import { PASSKEY_TROUBLE, PRIVACY } from '../data/privacy';
import { DeviceError, unlock } from '../services/device';
import { Confirm } from '../components/ui';
import { person } from '../data/people';
import { NotFound, NotLoaded } from './States';

export function HomePage() {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const canAsk = state.capabilities.includes('ask');
  const { reading: usage, availability } = useUsage(canAsk);
  const nearLimit = usage?.percent !== null && usage?.percent !== undefined && usage.percent >= 90;
  // "Ask idk about this" on an article starts the message for you. Only for an article you may read.
  const query = useRoute().query;
  const about = readable(state, viewer, query.get('about') ?? '');
  // A request block in an article hands over the kind of request. It opens the sentence; the
  // person finishes it. Only for someone who may file requests.
  const start = viewer.idkRock ? STARTERS.find((s) => s.kind === query.get('start')) : undefined;
  const [text, setText] = useState(start ? start.text : about ? `About “${about.title}”: ` : '');
  const [trouble, setTrouble] = useState('');
  // Device protection is on: a new conversation is locked to the person's devices, and takes no files.
  const protectedNew = devicePreferred(state);

  useEffect(() => setCorner({ context: 'home', slot: null, inset: 0, pose: null }), []);

  // The one request of yours that is not filed yet, if there is one. Finishing it comes first.
  const waiting = conversationsOf(state, viewer).find(
    (c) => c.artifact && c.artifact.state !== 'submitted' && c.artifact.state !== 'submitting',
  );

  const questions = viewer.idkRock
    ? [
        { label: 'which template do I use?', text: 'Which template do I use for an email?' },
        { label: 'what is Awaiting Reply?', text: 'What does Awaiting Reply mean?' },
        { label: 'when do I ask for an email?', text: 'When do I need to ask for an email?' },
      ]
    : [
        { label: 'how do requests work?', text: 'How do requests work at Favor?' },
        { label: 'who is B3?', text: 'Who is B3, and how does idk work?' },
        ...(viewer.tier === 'leader'
          ? [
              { label: 'where is my roster?', text: 'Where do I find my team roster?' },
              { label: 'a label won’t print', text: 'What do I do when a check-in label will not print?' },
            ]
          : []),
      ];

  // A file added before anything is sent needs a conversation to belong to, so the first one
  // starts it. Sending then continues that same conversation.
  // A start that failed is forgotten, so the next file or send tries again rather than failing at
  // once on the same refusal.
  const started = useRef<Promise<string> | null>(null);
  const conversationFor = () => {
    if (started.current) return started.current;
    const starting = startConversation(text);
    started.current = starting;
    starting.catch(() => {
      if (started.current === starting) started.current = null;
    });
    return starting;
  };
  // Leaving the page without sending: a conversation started only to hold files has nothing in it,
  // and the files go with the composer, so it goes too rather than sitting empty in the list.
  // Leaving for that very conversation keeps it.
  useEffect(
    () => () => {
      const pending = started.current;
      if (!pending) return;
      void pending
        .then((cid) => {
          const there = parse(location.href);
          if (there.name === 'conversation' && there.id === cid) return;
          const c = getState().conversations.find((x) => x.id === cid);
          if (!c || c.messages.length || c.busy || c.artifact) return;
          return actions.deleteConversation(viewer.id, cid);
        })
        .catch(() => {});
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once, when the page goes
    [],
  );
  // While a send is starting its conversation, a second send would start another one.
  const [sending, setSending] = useState(false);

  function send(message: string, files: Attachment[]) {
    if (sending) return;
    setSending(true);
    const id = started.current ?? startConversation(message, files);
    started.current = null;
    setTrouble('');
    id.then(
      (cid) => {
        setSending(false);
        navigate(`/ask/${cid}`);
        void runTurn(cid, message, files);
      },
      // The passkey did not open: nothing was started, and it never falls back to standard quietly.
      (error: unknown) => {
        setSending(false);
        setText(message);
        setTrouble(error instanceof PrivacyUnknownError ? PRIVACY.unknown : PRIVACY.notSent);
      },
    );
  }

  function fill(starter: string) {
    setText(starter);
    document.getElementById('ask-input')?.focus();
  }

  function connectBasecamp() {
    setTrouble('');
    void actions.setBasecamp(true).catch(() => setTrouble('Basecamp didn’t open. Try connecting again.'));
  }

  // Ask comes with a Basecamp connection. Without one, Ask is still here, greyed out, and one button
  // connects it. Requests and answers go out as the person, so it is their Basecamp, not a shared one.
  const locked = !canAsk;
  // Connected, yet no Ask: the connection lapsed, or it is not the account the person uses at Favor.
  const lapsed = locked && state.basecampConnected;
  const lockedHint = trouble || (!state.basecampAvailable
    ? 'Ask opens once Basecamp is set up for idk.'
    : lapsed
      ? 'Ask needs the Basecamp account you use at Favor. Connect it again to carry on.'
      : 'Connect your Basecamp to start. idk files your requests as you.');

  return (
    <div className="home">
      <div className="home__in">
        <h1 className="title home__hi">what do you need, {viewer.first.toLowerCase()}?</h1>
        <p className="home__scope">
          {viewer.idkRock || locked
            ? 'Tell idk what you need from Tech and it drafts the Basecamp request with you. Or ask how anything works at Favor.'
            : 'Ask how anything works at Favor. idk answers from what B3 has checked, and says so when it does not know.'}
        </p>
        {locked ? <ConnectComposer
          hint={lockedHint}
          alert={trouble !== ''}
          action={state.basecampAvailable ? (
            <button className="btn btn--ink composer__connect" onClick={connectBasecamp}>
              <BasecampMark size={18} /> {lapsed ? 'reconnect Basecamp' : 'connect your Basecamp'}
            </button>
          ) : null}
        /> : <>{availability?.reason && <OutOfUsage reason={availability.reason} resetsAt={availability.resetsAt} action={<OwnAIButton className="btn btn--ink" label="use your own AI" question={text} />} />}<HeldWhileOut out={Boolean(availability?.reason)}><Composer
          value={text}
          onChange={setText}
          onSend={send}
          busy={sending}
          autoFocus
          templates={viewer.idkRock}
          conversationFor={conversationFor}
          placeholder={viewer.idkRock ? 'Say what you need, or ask a question' : 'Ask how something works at Favor'}
          hint={trouble || (viewer.idkRock ? 'Nothing is filed until you confirm it.' : 'idk says so when it does not know.')}
          {...(protectedNew ? { noFiles: PRIVACY.noFiles } : {})}
        /></HeldWhileOut></>}
        {!locked && <PrivacyLine device={protectedNew} />}
        <div className="starts" data-locked={locked || undefined}>
          <div className="starts__req" role="group" aria-labelledby="starts-req">
              <p className="starts__label" id="starts-req">
                <BasecampMark size={16} /> Start a request to Tech
              </p>
              <div className="starts__row">
                {STARTERS.map((s) => (
                  <button key={s.kind} className="chip chip--paper" disabled={!viewer.idkRock} onClick={() => fill(s.text)}>
                    {s.label.replace(/^(report|request) /, '')}
                  </button>
                ))}
              </div>
              {!locked && <div className={viewer.idkRock ? 'starts__row starts__row--own' : 'starts__row starts__row--quiet'}>
                {viewer.idkRock ? <>
                  <span className="starts__or">or file it with</span>
                  <OwnAIButton className={nearLimit && !availability?.reason ? 'btn btn--ink' : 'asklink'} label="your own AI" />
                  {usage?.percent != null && <UsageMeter percent={usage.percent} resetsAt={usage.resetsAt} />}
                </> : state.basecampAvailable
                  ? <button className="asklink" onClick={connectBasecamp}>Connect Basecamp</button>
                  : <span className="starts__or">Requests need a Basecamp connection.</span>}
              </div>}
            </div>
          {!viewer.idkRock && !locked && <div className="starts__row starts__row--own"><OwnAIButton className={nearLimit && !availability?.reason ? 'btn btn--ink' : 'asklink'} label="use your own AI" question={text} />{usage?.percent != null && <UsageMeter percent={usage.percent} resetsAt={usage.resetsAt} />}</div>}
          {locked ? (
            <div className="starts__row">
              <span className="starts__or">until then,</span>
              <Link className="asklink" to="/knowledge">open your knowledge</Link>
            </div>
          ) : (
            <div className="starts__row starts__row--quiet" role="group" aria-label={viewer.idkRock ? 'Or ask a question' : 'Things to ask'}>
              {viewer.idkRock && <span className="starts__or">or ask</span>}
              {questions.map((s) => (
                <button key={s.label} className="asklink" onClick={() => fill(s.text)}>
                  {s.label}
                </button>
              ))}
            </div>
          )}
        </div>
        {waiting?.artifact && (
          <Link className="pickup" to={`/ask/${waiting.id}`}>
            <span className="pickup__text">
              Not filed yet: <strong>{waiting.artifact.title}</strong>
            </span>
            <Icon name="chev" size={16} />
            <span className="sr">
              {STATE_LABEL[waiting.artifact.state]}. Pick up your {waiting.artifact.template.label.toLowerCase()}.
            </span>
          </Link>
        )}
      </div>
    </div>
  );
}

/**
 * Ask before Basecamp is connected: the composer as it will be, greyed out, with the one thing to
 * do in place of Send. Nothing here can be typed, so nothing can be lost on the way to Basecamp.
 */
function ConnectComposer({ hint, alert, action }: { hint: string; alert: boolean; action: ReactNode }) {
  return (
    <div className="composer" role="group" aria-label="Message to idk" data-locked="">
      <label className="sr" htmlFor="ask-input">
        Your message
      </label>
      <textarea id="ask-input" rows={1} disabled placeholder="Say what you need, or ask a question" aria-describedby="ask-hint" />
      <div className="composer__foot">
        <span id="ask-hint" className="composer__hint" role={alert ? 'alert' : undefined} data-nudge={alert ? '' : undefined}>
          {hint}
        </span>
        {action}
      </div>
    </div>
  );
}

/** One quiet line under the composer: how what you type is kept, and where it goes to be answered. */
function PrivacyLine({ device }: { device: boolean }) {
  return (
    <p className="composer__privacy">
      {device ? PRIVACY.composer.device : PRIVACY.composer.standard} <Link to="/you#privacy">Your privacy</Link>
    </p>
  );
}

/**
 * Device protection: idk offered to start a request. Taking it is the person's choice, because the
 * request leaves device protection: it has to be read to be filed.
 */
function OfferCard({ conv, offer }: { conv: Conversation; offer: NonNullable<Message['offer']> }) {
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState('');
  return (
    <div className="callout offer" role="group" aria-label={`Start a ${offer.label} request`}>
      <BasecampMark size={18} />
      <div>
        <p>{PRIVACY.offer(offer.label)}</p>
        {trouble && <p role="alert">{trouble}</p>}
        <div className="msg__acts">
          <button
            className="btn btn--ink"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              takeOffer(conv.id, offer).then(
                () => setBusy(false),
                () => {
                  setBusy(false);
                  setTrouble('idk couldn’t start the request just now. Try again in a moment.');
                },
              );
            }}
          >
            start the request
          </button>
        </div>
      </div>
    </div>
  );
}

/** A device-protected conversation this tab cannot open. Unlock it with the passkey, or delete it. */
function LockedView({ conv }: { conv: Conversation }) {
  const viewer = useViewer();
  const usable = useStore((s) => s.privacy?.deviceKeys.some((k) => k.id === conv.deviceKeyId && !k.disabled) ?? false);
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState('');
  const [deleting, setDeleting] = useState(false);
  useLayoutEffect(() => {
    setCorner({ context: contextOf(conv.id), pose: null, slot: null, inset: 0 });
  }, [conv.id]);

  async function tryPasskey() {
    setBusy(true);
    setTrouble('');
    try {
      await unlock(conv.deviceKeyId);
      await loadConversation(conv.id, true);
      await refreshConversations().catch(() => {});
    } catch (error) {
      setTrouble(PASSKEY_TROUBLE[error instanceof DeviceError ? error.code : 'refused'] ?? '');
    }
    setBusy(false);
  }

  return (
    <div className="work">
      <section className="talk locked" aria-label="Conversation">
        <header className="talk__head">
          <h1 className="talk__title">locked on another device, or lost.</h1>
        </header>
        <div className="log">
          <div className="callout">
            <Icon name="lock" size={18} />
            <div>
              <p>{PRIVACY.locked}</p>
              {trouble && <p role="alert">{trouble}</p>}
              <div className="msg__acts">
                {usable && (
                  <button className="btn btn--ink" disabled={busy} onClick={() => void tryPasskey()}>
                    {busy ? 'waiting for your passkey' : 'use my passkey'}
                  </button>
                )}
                <button className="btn btn--line" onClick={() => setDeleting(true)}>
                  delete it
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
      {deleting && (
        <Confirm
          title="delete this conversation?"
          yes="delete it"
          no="keep it"
          onClose={() => setDeleting(false)}
          onYes={() => {
            setTrouble('');
            void actions.deleteConversation(viewer.id, conv.id).then(
              () => navigate('/'),
              () => setTrouble('idk couldn’t delete it just now. Try again in a moment.'),
            );
          }}
        >
          <p>It goes for good. idk can’t open it, so nothing in it can be recovered first.</p>
        </Confirm>
      )}
    </div>
  );
}

function RequestCard({ conv, onOpen }: { conv: Conversation; onOpen: () => void }) {
  const a = conv.artifact;
  if (!a) return null;
  const required = a.fields.filter((f) => f.required);
  const filled = required.filter((f) => f.value).length;
  return (
    <button className="reqcard" onClick={onOpen}>
      <span className="req__logo">
        <BasecampMark />
      </span>
      <span className="reqcard__main">
        <strong>{a.title}</strong>
        <span>
          {a.template.label}, {filled} of {required.length} needed details
          {a.attachments.length > 0 && `, ${a.attachments.length} ${a.attachments.length === 1 ? 'file' : 'files'}`}
        </span>
      </span>
      <span className="pill" data-tone={STATE_TONE[a.state]}>
        {STATE_LABEL[a.state]}
      </span>
      <span className="reqcard__open">
        open <Icon name="chev" size={16} />
      </span>
    </button>
  );
}

function Reply({
  m,
  conv,
  last,
  carriesCard,
  onFill,
  onOpenRequest,
  usageExhausted,
}: {
  m: Message;
  conv: Conversation;
  last: boolean;
  carriesCard: boolean;
  onFill: (t: string) => void;
  onOpenRequest: () => void;
  usageExhausted: boolean;
}) {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const [sending, setSending] = useState(false);
  const running = m.steps?.find((s) => s.status === 'running');
  const working = Boolean(m.streaming) && !m.text;
  // An answer only ever cites what the asker may read. Checked again here, at the moment of showing.
  const sources = (m.sources ?? []).map((slug) => readable(state, viewer, slug)).filter((a) => a !== null);
  const help = (m.help ?? []).map((slug) => readable(state, viewer, slug)).filter((a) => a !== null);
  const done = !m.streaming;

  // Says copied only once the browser has taken the text. Some browsers and settings refuse a page
  // the clipboard, and then the answer says so rather than leaving the person to paste nothing.
  async function copy() {
    let ok = false;
    try {
      await navigator.clipboard.writeText(m.text.replace(/\*\*/g, ''));
      ok = true;
    } catch {
      ok = false;
    }
    setCopied(ok ? 'yes' : 'no');
    setTimeout(() => setCopied(null), ok ? 1600 : 4000);
  }

  // A receipt is not a reply. It is the record of what the person chose to send, and where it is.
  if (m.gap) {
    return (
      <li className="msg msg--idk">
        <GapReceipt id={m.gap} />
      </li>
    );
  }

  return (
    <li className="msg msg--idk">
      {m.followUp && (
        <p className="msg__by">
          <Stripe>B3 looked into the question you sent</Stripe>
        </p>
      )}
      {(working || running) && (
        <p className="working" role="status">
          <span className="working__mark" aria-hidden="true">
            idk
            <Dots />
          </span>
          {running?.label ?? 'Thinking it over'}
        </p>
      )}
      {!running && !working && m.steps && m.steps.length > 0 && (
        <details className="steps">
          <summary>
            <Icon name="chev" size={14} />
            Worked through {m.steps.length} {m.steps.length === 1 ? 'step' : 'steps'}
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
      {m.text && !(usageExhausted && m.failed && m.failureCode === 'usage_exhausted') && (
        <div className="msg__text" aria-busy={m.streaming || undefined} data-streaming={m.streaming || undefined}>
          <Prose text={m.text} />
        </div>
      )}

      {m.stopped && <p className="msg__note">You stopped this reply.</p>}

      {done &&
        sources.map((a) => (
          <p className="from" key={a.slug}>
            <span>From</span>
            <Link to={`/${a.slug}`}>{a.title}</Link>
            {a.check && <Stripe>checked {ago(a.check.at)}</Stripe>}
            {stampState(a) === 'current' && <span>stamped by {person(a.stamp!.by).name}</span>}
          </p>
        ))}

      {done && carriesCard && <RequestCard conv={conv} onOpen={onOpenRequest} />}

      {done && m.offer && !conv.artifact && last && <OfferCard conv={conv} offer={m.offer} />}

      {done && help.length > 0 && carriesCard && (
        <p className="from">
          <span>Worth a read while you fill it in:</span>
          {help.map((a) => (
            <Link key={a.slug} to={`/${a.slug}`}>
              {a.title}
            </Link>
          ))}
        </p>
      )}

      {done && m.offerRequest && last && !conv.busy && (
        <div className="msg__acts">
          <button className="btn btn--line" onClick={() => onFill(REQUEST_OPENER[m.offerRequest!].text)}>
            {REQUEST_OPENER[m.offerRequest].label}
          </button>
        </div>
      )}

      {done && m.uncertain && last && !conv.busy && (
        <div className="unsure">
          <p>
            You can send this to <Stripe>B3</Stripe>, which keeps the knowledge base. B3 looks for the answer and writes it
            down for the next person. You see exactly what would go before anything does.
          </p>
          <div className="msg__acts">
            <button className="btn btn--ink" onClick={() => setSending(true)}>
              <Icon name="send" size={16} /> send this to B3
            </button>
            <button className="btn btn--line" onClick={() => setSearching(true)}>
              search knowledge
            </button>
            {viewer.idkRock && (
              <button className="btn btn--line" onClick={() => onFill('I need ')}>
                start a request to Tech
              </button>
            )}
          </div>
          {sending && <GapSheet conv={conv} onClose={() => setSending(false)} />}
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

      {m.failed && !usageExhausted && (
        <p className="msg__note" role="alert">
          The reply stopped before it finished. Nothing was filed or changed.
        </p>
      )}

      {done && m.suggestedReply && last && !conv.busy && (
        <div className="msg__acts">
          <button className="chip chip--paper" onClick={() => onFill(m.suggestedReply!)}>
            use a sample answer
          </button>
        </div>
      )}

      {done && (m.text || m.failed || m.stopped) && (
        <div className="msg__tools">
          {m.text && (
            <button className="tool" onClick={() => void copy()}>
              <Icon name={copied === 'yes' ? 'check' : 'copy'} size={15} />
              {copied === 'yes' ? 'copied' : copied === 'no' ? 'couldn’t copy' : 'copy'}
            </button>
          )}
          {(m.failed || m.stopped) && m === replyToRetry(conv) && !conv.busy && !usageExhausted && (
            // Only a reply that stopped or failed can be tried again (the service refuses any other),
            // and only the one that answers the last message, even when B3 wrote after it.
            <button className="tool" onClick={() => void retry(conv.id)}>
              <Icon name="retry" size={15} />
              try again
            </button>
          )}
          <span className="sr" role="status">
            {copied === 'yes' ? 'Copied' : copied === 'no' ? 'This browser did not let idk copy. Select the answer to copy it.' : ''}
          </span>
        </div>
      )}
    </li>
  );
}

/** At this width the request sits beside the conversation. Below it, the request is a sheet over it. */
const BESIDE = '(min-width: 1101px)';

export function ConversationPage({ id }: { id: string }) {
  // Someone else's conversation answers like one that does not exist: the service says 404 for both.
  const loaded = useStore((s) => Boolean(s.loaded[id]) && s.conversations.some((c) => c.id === id));
  const [missing, setMissing] = useState(false);
  // A 404 is "idk that page". Any other failure is the service not answering this time, which says
  // so and can be tried again, rather than a page that waits for good.
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    loadConversation(id).then(() => {
      if (live) void followWriting(id);
    }, (error: unknown) => {
      if (!live) return;
      if (error instanceof ApiError && error.notFound) setMissing(true);
      else if (!(error instanceof ApiError && error.signedOut)) setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [id, attempt]);
  if (missing) return <NotFound />;
  if (!loaded && failed) return <NotLoaded onRetry={() => setAttempt((n) => n + 1)} />;
  if (!loaded) return <div className="loading" aria-busy="true" />;
  return <ConversationView id={id} />;
}

function ConversationView({ id }: { id: string }) {
  const conv = useStore((s) => s.conversations.find((c) => c.id === id));
  const locked = useStore((s) => (conv ? isLocked(s, conv) : false));
  if (conv && locked) return <LockedView conv={conv} />;
  return <OpenConversation id={id} />;
}

function OpenConversation({ id }: { id: string }) {
  const viewer = useViewer();
  const conv = useStore((s) => s.conversations.find((c) => c.id === id));
  const unsaved = useStore((s) => Boolean(s.unsealed[id]));
  const canAsk = useStore((s) => s.capabilities.includes('ask'));
  const { availability } = useUsage(canAsk);
  const [text, setText] = useState('');
  const hasArtifact = Boolean(conv?.artifact);
  // Confirming is only ever true while the service's answer to "what would be filed" is on screen.
  const [confirming, setConfirming] = useState(false);
  const [beside, setBeside] = useState(() => matchMedia(BESIDE).matches);
  const [panel, setPanel] = useState(() => hasArtifact && matchMedia(BESIDE).matches);
  const count = conv?.messages.length ?? 0;
  const tail = conv?.messages.at(-1)?.text.length ?? 0;
  const steps = conv?.messages.at(-1)?.steps?.length ?? 0;

  useEffect(() => {
    const mq = matchMedia(BESIDE);
    const on = () => setBeside(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  // A conversation opens at its latest message, and follows a reply as it arrives unless the
  // reader has scrolled up to read something earlier.
  const following = useRef(true);
  useEffect(() => {
    const scrolled = () => {
      following.current = innerHeight + scrollY >= document.documentElement.scrollHeight - 160;
    };
    window.addEventListener('scroll', scrolled, { passive: true });
    return () => window.removeEventListener('scroll', scrolled);
  }, []);
  useLayoutEffect(() => {
    const toEnd = () => window.scrollTo(0, document.documentElement.scrollHeight);
    following.current = true;
    toEnd();
    const frame = requestAnimationFrame(toEnd);
    void document.fonts?.ready.then(() => following.current && toEnd());
    return () => cancelAnimationFrame(frame);
  }, [id]);
  useLayoutEffect(() => {
    if (following.current) window.scrollTo(0, document.documentElement.scrollHeight);
  }, [count, tail, steps, hasArtifact]);

  // A request arriving for the first time opens beside the conversation.
  const had = useRef(hasArtifact);
  useEffect(() => {
    if (hasArtifact && !had.current) setPanel(true);
    had.current = hasArtifact;
  }, [hasArtifact]);

  const open = hasArtifact && panel;

  // Opening the request on a narrow screen covers the conversation, so focus goes into it. Closing
  // it, on any screen, takes focus back to what opened it, or to the "request" button, rather than
  // leaving it on a control that has just gone out of sight.
  const requestToggle = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const showPanel = (on: boolean) => {
    if (on && document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
    setPanel(on);
  };
  const wasOpen = useRef(open);
  useEffect(() => {
    const before = wasOpen.current;
    wasOpen.current = open;
    if (open === before) return;
    const frame = requestAnimationFrame(() => {
      const at = document.activeElement;
      const req = document.querySelector<HTMLElement>('.req');
      if (open) {
        if (!beside && !(at && req?.contains(at))) req?.querySelector<HTMLElement>('.req__title')?.focus({ preventScroll: true });
        return;
      }
      if (at && at !== document.body && !req?.contains(at)) return;
      const back = opener.current;
      const target = back?.isConnected && !req?.contains(back) ? back : requestToggle.current;
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, beside]);

  // Tell the shell what this page needs of the corner: which stream B3 listens to, how much of
  // the right edge the request takes, and the strip where B3's tab goes when it cannot stand.
  const slot = useRef<HTMLDivElement>(null);
  const exists = Boolean(conv);
  useLayoutEffect(() => {
    if (exists) setCorner({ context: contextOf(id), pose: null, slot: slot.current, inset: open && beside ? 440 : 0 });
  }, [id, open, beside, exists]);

  if (!conv) return <NotFound />;

  // Everything else steps back only while the request is being confirmed or filed.
  const state = conv.artifact?.state;
  const stepBack = open && ((confirming && state === 'ready_for_review') || state === 'submitting');
  const lastReply = conv.messages.findLast((m) => m.from === 'idk');
  const cardOn = conv.messages.findLast((m) => m.from === 'idk' && m.card);

  function fill(t: string) {
    setText(t);
    document.getElementById('ask-input')?.focus();
  }

  return (
    <div className="work" data-panel={open || undefined} data-confirming={stepBack || undefined}>
      <section className="talk" aria-label="Conversation" inert={stepBack || (open && !beside) || undefined}>
        <header className="talk__head">
          <h1 className="talk__title">{shownTitle(conv)}</h1>
          {conv.artifact && (
            <button ref={requestToggle} className="btn btn--line btn--s" aria-pressed={open} onClick={() => showPanel(!open)}>
              <BasecampMark size={15} /> request
            </button>
          )}
        </header>
        <ol className="log" aria-live="off">
          {conv.messages.map((m) =>
            m.from === 'you' ? (
              <li key={m.id} className="msg msg--you">
                {m.attachments && m.attachments.length > 0 && (
                  <ul className="atts atts--sent" aria-label="Files you attached">
                    {m.attachments.map((a) => (
                      <AttachmentChip key={a.id} a={a} />
                    ))}
                  </ul>
                )}
                {m.text && <p>{m.text}</p>}
              </li>
            ) : (
              <Reply
                key={m.id}
                m={m}
                conv={conv}
                last={m === lastReply}
                carriesCard={m === cardOn}
                onFill={fill}
                onOpenRequest={() => showPanel(true)}
                usageExhausted={availability?.reason != null}
              />
            ),
          )}
        </ol>
        <div className="talk__dock">
          <div className="talk__slot" ref={slot} />
          {availability?.reason && !conv.busy && <OutOfUsage reason={availability.reason} resetsAt={availability.resetsAt} action={<OwnAIButton className="btn btn--ink" label="use your own AI" question={text || conv.messages.findLast((message) => message.from === 'you')?.text || ''} />} />}
          <HeldWhileOut out={Boolean(availability?.reason && !conv.busy)}><Composer
            value={text}
            onChange={setText}
            onSend={(t, files) => void runTurn(conv.id, t, files)}
            onStop={() => void stopTurn(conv.id)}
            conversationFor={() => Promise.resolve(conv.id)}
            busy={conv.busy}
            autoFocus
            templates={false}
            placeholder={conv.artifact ? 'Answer, or add what is missing' : 'Reply to idk'}
            hint={
              conv.busy
                ? 'idk is working on it.'
                : viewer.idkRock
                  ? 'Nothing is filed until you confirm it.'
                  : 'idk says so when it does not know.'
            }
            {...(conv.protection === 'device' ? { noFiles: PRIVACY.noFiles } : {})}
          /></HeldWhileOut>
          {unsaved && (
            <p className="composer__privacy" role="alert">
              <strong>{PRIVACY.unsaved}</strong>
            </p>
          )}
          <PrivacyLine device={conv.protection === 'device'} />
        </div>
      </section>
      {open && !beside && <button className="scrim scrim--req" aria-label="Close the request" onClick={() => showPanel(false)} />}
      {conv.artifact && (
        <RequestPanel conv={conv} confirming={confirming} setConfirming={setConfirming} open={open} sheet={!beside} onClose={() => showPanel(false)} />
      )}
    </div>
  );
}

/**
 * Keeps the composer mounted while usage has run out, only out of sight. Taking it off the page
 * would end its files: a composer that leaves deletes what was attached but never sent. When usage
 * comes back, the message and its files are where the person left them.
 */
function HeldWhileOut({ out, children }: { out: boolean; children: ReactNode }) {
  return <div style={{ display: out ? 'none' : 'contents' }}>{children}</div>;
}
