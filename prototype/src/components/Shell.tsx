// The shell: a sidebar that is yours (new conversation, search, your library, your own history),
// one main area, and B3 in the lower-right corner. Nothing in it is shared: no feed, no counts of
// what other people did.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, navigate, useRoute } from '../app/router';
import { PERSONAS } from '../data/people';
import type { ActivityKind, Conversation } from '../data/types';
import { lastDecision, simulate, watch } from '../services/activity';
import { demo } from '../services/askService';
import { runCheck } from '../services/steward';
import { conversationsOf, escalationsFor, readable, signedIn } from '../store/access';
import { setSearching, useCorner } from '../store/layout';
import { actions, getState, useStore, useViewer, type State } from '../store/store';
import { Dock, ROOMY } from './Dock';
import { Search } from './Search';
import { Avatar, Confirm, daysAgo, Icon, Menu } from './ui';

function useQuery(name: string) {
  return useRoute().query.get(name);
}

function useNarrow(query: string) {
  const [narrow, setNarrow] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const mq = matchMedia(query);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return narrow;
}

const REQUEST_WORD = {
  drafting: 'draft',
  needs_information: 'draft',
  ready_for_review: 'ready',
  submitting: 'filing',
  submitted: 'filed',
  action_required: 'stuck',
} as const;

function group(conversations: Conversation[]) {
  const groups: { label: string; list: Conversation[] }[] = [
    { label: 'Today', list: [] },
    { label: 'Yesterday', list: [] },
    { label: 'This week', list: [] },
    { label: 'Earlier', list: [] },
  ];
  for (const c of conversations) {
    const days = daysAgo(c.updatedAt);
    groups[days <= 0 ? 0 : days === 1 ? 1 : days <= 7 ? 2 : 3]!.list.push(c);
  }
  return groups.filter((g) => g.list.length);
}

function ConversationItem({ c, current }: { c: Conversation; current: boolean }) {
  const viewer = useViewer();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(c.title);
  const [deleting, setDeleting] = useState(false);
  const filed = c.artifact?.state === 'submitted';

  function save() {
    actions.renameConversation(viewer.id, c.id, name);
    setRenaming(false);
  }

  return (
    <li className="conv" data-current={current || undefined}>
      {renaming ? (
        <input
          className="conv__rename"
          value={name}
          autoFocus
          aria-label="Conversation name"
          onChange={(e) => setName(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save();
            if (e.key === 'Escape') setRenaming(false);
          }}
        />
      ) : (
        <>
          <Link to={`/ask/${c.id}`} aria-current={current ? 'page' : undefined}>
            <span className="conv__title">{c.title}</span>
            {c.artifact && (
              <span className="conv__state">
                <span className="sr">, request </span>
                {REQUEST_WORD[c.artifact.state]}
              </span>
            )}
          </Link>
          <Menu
            label={`More for “${c.title}”`}
            className="iconbtn conv__more"
            items={[
              {
                label: 'Rename',
                icon: 'edit',
                onSelect: () => {
                  setName(c.title);
                  setRenaming(true);
                },
              },
              { label: 'Delete', icon: 'trash', danger: true, onSelect: () => setDeleting(true) },
            ]}
          >
            <Icon name="more" size={18} />
          </Menu>
        </>
      )}
      {deleting && (
        <Confirm
          title="delete this conversation?"
          yes="delete it"
          no="keep it"
          onClose={() => setDeleting(false)}
          onYes={() => {
            actions.deleteConversation(viewer.id, c.id);
            if (current) navigate('/');
          }}
        >
          <p>
            “{c.title}” goes for good, with its messages{c.artifact && !filed ? ', its request draft' : ''}, and anything
            you attached.
          </p>
          {filed && <p>The request you filed from it stays in Basecamp. Deleting here does not touch it.</p>}
        </Confirm>
      )}
    </li>
  );
}

function Sidebar({ onClose, embed }: { onClose: () => void; embed: boolean }) {
  const route = useRoute();
  const viewer = useViewer();
  const state = useStore((s) => s);
  const paused = state.b3.paused;
  const conversations = conversationsOf(state, viewer);
  const waiting = escalationsFor(state, viewer).length;
  const inKnowledge = ['library', 'article', 'edit', 'new', 'yours'].includes(route.name);
  const inEscalations = route.name === 'escalations' || route.name === 'escalation';

  return (
    <nav className="side" aria-label="idk">
      <div className="side__top">
        <Link to="/" className="wordmark" aria-label="idk, new conversation">
          idk.
        </Link>
        <button className="iconbtn" onClick={onClose} aria-label="Close the sidebar">
          <Icon name="sidebar" size={20} />
        </button>
      </div>

      <div className="side__nav">
        <Link to="/" className="side__new">
          <Icon name="plus" size={18} />
          new conversation
        </Link>
        <button className="side__link" onClick={() => setSearching(true)}>
          <Icon name="search" size={18} />
          search
          <kbd>⌘K</kbd>
        </button>
        <Link to="/knowledge" className="side__link" aria-current={inKnowledge ? 'page' : undefined}>
          <Icon name="book" size={18} />
          library
        </Link>
        {viewer.owns.length > 0 && (
          <Link to="/knowledge/needs-a-person" className="side__link" aria-current={inEscalations ? 'page' : undefined}>
            <Icon name="hand" size={18} />
            needs a person
            {waiting > 0 && (
              <span className="count">
                {waiting}
                <span className="sr"> waiting on you</span>
              </span>
            )}
          </Link>
        )}
      </div>

      <div className="side__scroll">
        <h2 className="side__label">Your conversations</h2>
        {conversations.length === 0 ? (
          <p className="side__empty">Nothing yet. What you ask stays yours. Nobody else can see it.</p>
        ) : (
          group(conversations).map((g) => (
            <section key={g.label} aria-label={g.label}>
              <h3 className="side__when">{g.label}</h3>
              <ul>
                {g.list.map((c) => (
                  <ConversationItem key={c.id} c={c} current={route.name === 'conversation' && route.id === c.id} />
                ))}
              </ul>
            </section>
          ))
        )}
      </div>

      {!embed && (
        <div className="side__foot">
          <Menu
            label="Your account"
            className="me"
            side="above"
            head={
              <p className="menu__who">
                <strong>{viewer.name}</strong>
                <span>{viewer.role}</span>
              </p>
            }
            items={[
              { label: 'What idk knows about you', icon: 'user', onSelect: () => navigate('/you') },
              {
                label: paused ? 'Resume B3’s motion' : 'Pause B3’s motion',
                icon: paused ? 'play' : 'pause',
                onSelect: () => actions.setB3({ paused: !paused }),
              },
              { label: 'Sign out', icon: 'leave', onSelect: () => actions.signOut() },
            ]}
          >
            <Avatar name={viewer.name} />
            <span className="me__text">
              <strong>{viewer.name}</strong>
              <span>{viewer.role}</span>
            </span>
            <Icon name="more" size={18} />
          </Menu>
        </div>
      )}
    </nav>
  );
}

const SIM: { kind: ActivityKind; label: string }[] = [
  { kind: 'researching', label: 'Researching' },
  { kind: 'reading', label: 'Reading' },
  { kind: 'reasoning', label: 'Thinking' },
  { kind: 'drafting', label: 'Drafting' },
  { kind: 'revising', label: 'Revising' },
  { kind: 'verifying', label: 'Checking' },
  { kind: 'published', label: 'Published' },
  { kind: 'uncertain', label: 'Unsure' },
  { kind: 'idle', label: 'Stop' },
];

/** Not part of the product. A drawer for whoever is reviewing the design. */
function PrototypeControls({ open }: { open: boolean }) {
  const route = useRoute();
  const viewer = useViewer();
  const corner = useCorner();
  const nextCheck = useStore((s) => s.nextCheck);
  const [restricted, setRestricted] = useState(false);
  const [fail, setFail] = useState(demo.failNext);
  const [, tick] = useState(0);
  useEffect(() => watch(() => tick((n) => n + 1)), []);
  if (!open) return null;

  const article = route.name === 'article' && route.slug ? readable(getState(), viewer, route.slug) : null;

  return (
    <div className="proto" role="region" aria-label="Prototype controls">
      <fieldset>
        <legend>Viewing as</legend>
        {PERSONAS.map((p) => (
          <label key={p.id}>
            <input type="radio" name="persona" checked={viewer.id === p.id} onChange={() => actions.signIn(p.id)} />
            {p.name} <small>{p.role}</small>
          </label>
        ))}
      </fieldset>

      <fieldset>
        <legend>B3 at work on this page</legend>
        <div className="proto__grid">
          {SIM.map((s) => (
            <button key={s.kind} onClick={() => simulate(corner.context, s.kind, !restricted)}>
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

      {article && (
        <fieldset>
          <legend>B3’s automatic check of this article</legend>
          <div className="proto__col">
            <button onClick={() => void runCheck(article.slug, 'match', !restricted)}>The sources still match</button>
            <button onClick={() => void runCheck(article.slug, 'update', !restricted)}>A source changed: B3 updates it</button>
            <button onClick={() => void runCheck(article.slug, 'escalate', !restricted)}>Sources disagree: B3 stops</button>
          </div>
        </fieldset>
      )}

      <fieldset>
        <legend>When a writer sends a correction</legend>
        <select value={nextCheck} onChange={(e) => actions.setNextCheck(e.target.value as State['nextCheck'])} aria-label="What B3’s check does next">
          <option value="publish">It passes, and B3 publishes it</option>
          <option value="return">B3 cannot source it, and returns it</option>
          <option value="escalate">It needs a person, and B3 escalates it</option>
        </select>
      </fieldset>

      <fieldset>
        <legend>Replies</legend>
        <label>
          <input
            type="checkbox"
            checked={fail}
            onChange={(e) => {
              demo.failNext = e.target.checked;
              setFail(e.target.checked);
            }}
          />
          Make the next reply fail part-way
        </label>
      </fieldset>

      <div className="proto__row">
        <button onClick={() => actions.reset()}>Reset sample data</button>
        <Link to="/design">Open the design stage</Link>
      </div>
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const route = useRoute();
  const viewer = useViewer();
  const corner = useCorner();
  const pinned = useStore((s) => s.sidebar);
  const embed = useQuery('embed') === 'rock';
  const bare = useQuery('bare') === '1';
  const narrow = useNarrow('(max-width: 900px)');
  const [drawer, setDrawer] = useState(false);
  const [controls, setControls] = useState(false);
  const main = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(1200);
  const inside = signedIn(viewer);
  // On a phone, and inside Rock, the sidebar is a drawer that starts shut. Rock has its own frame.
  const overlay = narrow || embed;
  const open = inside && (overlay ? drawer : pinned);

  useEffect(() => setDrawer(false), [route.path, overlay]);

  useEffect(() => {
    const el = main.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // Search is for someone signed in. Signed out, there is nothing to search and nothing to hint at.
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && getState().viewerId !== 'visitor') {
        e.preventDefault();
        setSearching(true);
      }
      if (e.key === 'Escape') setDrawer(false);
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  const toggle = () => (overlay ? setDrawer(!drawer) : actions.setSidebar(!pinned));

  // B3 stands in the corner when there is a clear gutter for it, and minimized it is a tab in that
  // same gutter, so the page does not move either way. Where there is no gutter it is a tab in a
  // strip above the composer, or on a shelf of its own. It never sits on content.
  const minimized = useStore((s) => s.b3.minimized);
  const roomy = width - corner.inset >= ROOMY;
  const b3 = roomy ? (minimized ? 'mini' : 'full') : corner.slot ? 'tab' : 'shelf';

  return (
    <div
      className="app"
      data-embed={embed || undefined}
      data-side={open ? 'open' : 'closed'}
      data-overlay={overlay || undefined}
      data-b3={b3}
    >
      <a className="skip" href="#main">
        Skip to content
      </a>
      <div className="mockline">
        <p>
          <span className="mockline__long">Design prototype. Sample articles, scripted replies, simulated activity. </span>
          Nothing is filed or published.
        </p>
        {!bare && (
          <button onClick={() => setControls(!controls)} aria-expanded={controls}>
            <Icon name="sliders" size={14} />
            controls
          </button>
        )}
      </div>
      {!bare && <PrototypeControls open={controls} />}

      <div className="frame">
        {inside && open && overlay && <button className="scrim" aria-label="Close the sidebar" onClick={() => setDrawer(false)} />}
        {inside && open && <Sidebar onClose={toggle} embed={embed} />}
        <div className="stagearea">
          {inside && (!open || overlay) && (
            <header className="topbar">
              <button className="iconbtn" onClick={toggle} aria-label="Open the sidebar">
                <Icon name="sidebar" size={20} />
              </button>
              <Link to="/" className="wordmark" aria-label="idk, new conversation">
                idk.
              </Link>
              <span className="topbar__gap" />
              <button className="iconbtn" onClick={() => setSearching(true)} aria-label="Search">
                <Icon name="search" size={20} />
              </button>
              <Link to="/" className="iconbtn" aria-label="New conversation">
                <Icon name="plus" size={20} />
              </Link>
            </header>
          )}
          <main id="main" ref={main}>
            {children}
          </main>
        </div>
      </div>

      {inside && <Search />}
      <Dock mode={b3} roomy={roomy} />
    </div>
  );
}
