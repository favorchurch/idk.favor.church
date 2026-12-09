import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, navigate, useRoute } from '../app/router';
import { PERSONAS } from '../data/people';
import type { ActivityKind } from '../data/types';
import { lastDecision, simulate, watch } from '../services/activity';
import { signedIn } from '../store/access';
import { actions, useStore, useViewer } from '../store/store';
import { Icon } from './ui';

function useQuery(name: string) {
  return useRoute().query.get(name);
}

function Account() {
  const viewer = useViewer();
  const connected = useStore((s) => s.basecampConnected);
  const paused = useStore((s) => s.b3.paused);
  const ref = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e instanceof MouseEvent && ref.current?.contains(e.target as Node)) return;
      ref.current?.removeAttribute('open');
    };
    document.addEventListener('click', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', close);
    };
  }, []);

  return (
    <details className="account" ref={ref}>
      <summary>
        <Icon name="user" size={18} />
        <span className="account__name">{viewer.name}</span>
        <Icon name="down" size={14} />
      </summary>
      <div className="menu">
        <p className="menu__who">
          <strong>{viewer.name}</strong>
          <span>{viewer.role}</span>
        </p>
        {viewer.idkRock && (
          <button onClick={() => actions.setBasecamp(!connected)}>
            {connected ? 'Disconnect Basecamp' : 'Connect Basecamp'}
          </button>
        )}
        <button onClick={() => actions.setB3({ paused: !paused })}>{paused ? 'Resume B3’s motion' : 'Pause B3’s motion'}</button>
        <button onClick={() => actions.signOut()}>Sign out</button>
      </div>
    </details>
  );
}

function TopBar() {
  const route = useRoute();
  const viewer = useViewer();
  const connected = useStore((s) => s.basecampConnected);
  const todo = useStore(
    (s) => s.flags.filter((f) => f.status === 'open').length + s.changes.filter((c) => c.status === 'waiting').length,
  );
  const [q, setQ] = useState('');
  const embed = useQuery('embed') === 'rock';
  const inAsk = route.name === 'ask' || route.name === 'conversation';
  const inReview = route.name === 'review' || route.name === 'review-item';

  function find(e: FormEvent) {
    e.preventDefault();
    if (q.trim()) navigate(`/knowledge?q=${encodeURIComponent(q.trim())}`);
    setQ('');
  }

  return (
    <header className="bar">
      <div className="bar__in">
        <Link to="/" className="wordmark" aria-label="idk, home">
          idk.
        </Link>
        {signedIn(viewer) && (
          <nav className="nav" aria-label="Main">
            <Link to="/" aria-current={inAsk ? 'page' : undefined}>
              ask
            </Link>
            <Link to="/knowledge" aria-current={!inAsk && !inReview ? 'page' : undefined}>
              knowledge
            </Link>
            {viewer.canEdit && (
              <Link to="/review" aria-current={inReview ? 'page' : undefined}>
                review
                {todo > 0 && (
                  <span className="count">
                    {todo}
                    <span className="sr"> waiting</span>
                  </span>
                )}
              </Link>
            )}
          </nav>
        )}
        {signedIn(viewer) && (
          <div className="bar__end">
            <form className="find" role="search" onSubmit={find}>
              <Icon name="search" size={18} />
              <label className="sr" htmlFor="find">
                Find an article
              </label>
              <input id="find" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an article" />
            </form>
            {viewer.idkRock && (
              <span className="pill" data-tone={connected ? 'good' : 'warn'} title="Your Basecamp connection">
                Basecamp {connected ? 'connected' : 'not connected'}
              </span>
            )}
            {!embed && <Account />}
          </div>
        )}
      </div>
    </header>
  );
}

const SIM: { kind: ActivityKind; label: string }[] = [
  { kind: 'researching', label: 'Researching' },
  { kind: 'reading', label: 'Reading' },
  { kind: 'reasoning', label: 'Thinking' },
  { kind: 'drafting', label: 'Drafting' },
  { kind: 'revising', label: 'Revising' },
  { kind: 'verifying', label: 'Checking sources' },
  { kind: 'published', label: 'Published' },
  { kind: 'uncertain', label: 'Unsure' },
  { kind: 'idle', label: 'Stop' },
];

/** Not part of the product. A drawer for whoever is reviewing the design. */
function PrototypeControls() {
  const route = useRoute();
  const viewer = useViewer();
  const stored = useStore((s) => s.viewerId);
  const pinned = useQuery('as');
  const [open, setOpen] = useState(false);
  const [restricted, setRestricted] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => watch(() => tick((n) => n + 1)), []);

  const context = route.name === 'article' && route.slug ? `article:${route.slug}` : 'ask';

  return (
    <div className="proto" data-open={open || undefined}>
      <button className="proto__toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Icon name="sliders" size={16} />
        Prototype controls
      </button>
      {open && (
        <div className="proto__panel">
          <fieldset>
            <legend>Viewing as</legend>
            {PERSONAS.map((p) => (
              <label key={p.id}>
                <input
                  type="radio"
                  name="persona"
                  checked={viewer.id === p.id}
                  disabled={Boolean(pinned)}
                  onChange={() => actions.signIn(p.id)}
                />
                {p.name} <small>{p.role}</small>
              </label>
            ))}
            {pinned && <p className="proto__note">This window is pinned to one viewer. Stored choice: {stored}.</p>}
          </fieldset>
          <fieldset>
            <legend>Simulate B3 at work</legend>
            <div className="proto__grid">
              {SIM.map((s) => (
                <button key={s.kind} onClick={() => simulate(context, s.kind, !restricted)}>
                  {s.label}
                </button>
              ))}
            </div>
            <label>
              <input type="checkbox" checked={restricted} onChange={(e) => setRestricted(e.target.checked)} />
              The work is on something this viewer may not see
            </label>
            {lastDecision && (
              <p className="proto__note" role="status">
                {lastDecision.forwarded ? 'Forwarded. ' : 'Dropped upstream. '}
                {lastDecision.reason}
              </p>
            )}
          </fieldset>
          <div className="proto__row">
            <button onClick={() => actions.reset()}>Reset sample data</button>
            <Link to="/design">Open the design stage</Link>
          </div>
        </div>
      )}
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const route = useRoute();
  // The conversation is a full-height workspace, so it has no page footer.
  const workspace = route.name === 'conversation';
  const embed = useQuery('embed') === 'rock';
  const bare = useQuery('bare') === '1';
  return (
    <div className="app" data-embed={embed || undefined}>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <p className="mockline">
        Design prototype. Sample articles, scripted replies, simulated activity. Nothing is filed or published.
      </p>
      <TopBar />
      <main id="main">{children}</main>
      {!embed && !workspace && (
        <footer className="foot">
          <div className="wrap foot__in">
            <span>idk.favor.church</span>
            <span>B3 works under bananabot@favor.church</span>
            <Link to="/how-idk-works">How idk works</Link>
          </div>
        </footer>
      )}
      {!bare && <PrototypeControls />}
    </div>
  );
}
