// The shell: a sidebar that is yours (new conversation, search, your knowledge, your own history),
// one main area, and B3 in the lower-right corner. Nothing in it is shared: no feed, no counts of
// what other people did.
import { useEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react';
import { Link, navigate, useRoute } from '../app/router';
import { adminUsage } from '../api/client';
import type { OperatorUsage } from '../api/types';
import { formatUsageReset } from './Usage';
import { useTheme } from '../app/theme';
import { ConnectAi } from '../connect-ai/react';
import type { Conversation } from '../data/types';
import { conversationsOf, escalationsFor, signedIn } from '../store/access';
import { setSearching, useCorner } from '../store/layout';
import { actions, getState, isLocked, shownTitle, useStore, useViewer } from '../store/store';
import { Dock, ROOMY, useB3Width, type DockMode } from './Dock';
import { Search } from './Search';
import { Avatar, Confirm, daysAgo, Icon, Menu, BasecampMark } from './ui';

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

/**
 * True while an on-screen keyboard has the screen. The visual viewport shrinks when one opens;
 * where that is not reported, a focused text field on a touch screen means the same thing.
 */
function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const touch = matchMedia('(hover: none) and (pointer: coarse)');
    const check = () => {
      const vv = window.visualViewport;
      const shrunk = vv ? vv.height < window.innerHeight - 140 : false;
      const el = document.activeElement;
      const field = el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'file'].includes(el.type));
      setUp(shrunk || (touch.matches && field));
    };
    window.visualViewport?.addEventListener('resize', check);
    document.addEventListener('focusin', check);
    document.addEventListener('focusout', check);
    return () => {
      window.visualViewport?.removeEventListener('resize', check);
      document.removeEventListener('focusin', check);
      document.removeEventListener('focusout', check);
    };
  }, []);
  return up;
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
  const [trouble, setTrouble] = useState('');
  // The request as read with the conversation, or as the list named it before that.
  const requestState = useStore((s) => c.artifact?.state ?? s.requestStates[c.id]);
  const filed = requestState === 'submitted';
  // A device-protected conversation this tab cannot open has no title to show or change here.
  const locked = useStore((s) => isLocked(s, c));
  const title = shownTitle(c, locked);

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
            <span className="conv__title">{title}</span>
            {requestState && (
              <span className="conv__state">
                <span className="sr">, request </span>
                {REQUEST_WORD[requestState]}
              </span>
            )}
          </Link>
          <Menu
            label={`More for “${title}”`}
            className="iconbtn conv__more"
            items={[
              ...(locked
                ? []
                : [
                    {
                      label: 'Rename',
                      icon: 'edit' as const,
                      onSelect: () => {
                        setName(c.title);
                        setRenaming(true);
                      },
                    },
                  ]),
              { label: 'Delete', icon: 'trash', danger: true, onSelect: () => setDeleting(true) },
            ]}
          >
            <Icon name="more" size={18} />
          </Menu>
        </>
      )}
      {trouble && (
        <p className="quiet conv__trouble" role="alert">
          {trouble}
        </p>
      )}
      {deleting && (
        <Confirm
          title="delete this conversation?"
          yes="delete it"
          no="keep it"
          onClose={() => setDeleting(false)}
          onYes={() => {
            setTrouble('');
            void actions.deleteConversation(viewer.id, c.id).then(
              () => current && navigate('/'),
              () => setTrouble('idk couldn’t delete it just now. Try again in a moment.'),
            );
          }}
        >
          <p>
            “{title}” goes for good, with its messages{c.artifact && !filed ? ', its request draft' : ''}, and anything
            you attached.
          </p>
          {filed && <p>The request you filed from it stays in Basecamp. Deleting here does not touch it.</p>}
        </Confirm>
      )}
    </li>
  );
}

function OperatorUsageCompact() {
  const [reading, setReading] = useState<OperatorUsage | null>(null);
  useEffect(() => {
    let live = true;
    const refresh = () => { void adminUsage().then((value) => { if (live) setReading(value); }).catch(() => {}); };
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => { live = false; window.clearInterval(timer); };
  }, []);
  if (reading?.percent == null) return null;
  return <Link to="/knowledge/model" className="side__link">Our usage · {reading.percent}% · Resets {formatUsageReset(reading.resetsAt)}</Link>;
}

function Sidebar({ onClose, embed, overlay, theme }: { onClose: () => void; embed: boolean; overlay: boolean; theme: ReturnType<typeof useTheme> }) {
  const route = useRoute();
  const viewer = useViewer();
  const state = useStore((s) => s);
  const paused = state.b3.paused;
  const conversations = conversationsOf(state, viewer);
  const waiting = escalationsFor(state, viewer).length;
  const inKnowledge = ['knowledge', 'article', 'edit', 'new', 'yours', 'explore', 'category', 'section', 'index', 'collections', 'collection', 'record', 'sent'].includes(route.name);
  const inEscalations = route.name === 'escalations' || route.name === 'escalation';
  const inQuestions = route.name === 'questions' || route.name === 'question';
  const inModel = route.name === 'model';
  const operator = state.capabilities.includes('operate');
  const [signOutFailed, setSignOutFailed] = useState(false);

  function signOut() {
    setSignOutFailed(false);
    void actions.signOut().catch(() => setSignOutFailed(true));
  }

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
          knowledge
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
        {operator && (
          <Link to="/knowledge/b3-questions" className="side__link" aria-current={inQuestions ? 'page' : undefined}>
            <Icon name="send" size={18} />
            questions sent to B3
          </Link>
        )}
        {operator && (
          <Link to="/knowledge/model" className="side__link" aria-current={inModel ? 'page' : undefined}>
            <Icon name="sliders" size={18} />
            model
          </Link>
        )}
        {operator && <OperatorUsageCompact />}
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

      {(viewer.idkRock || state.basecampAvailable) && (
        <Link to="/you#basecamp" className="side__bc">
          <BasecampMark size={16} />
          <span>
            {state.basecampConnected ? (
              <>
                <strong>Basecamp connected</strong>
              </>
            ) : (
              <>
                <strong>{state.basecampReconnect ? 'Reconnect Basecamp' : 'Connect Basecamp'}</strong>
              </>
            )}
          </span>
        </Link>
      )}

      {!embed && (
        <div className="side__foot">
          {state.connectAi && <ConnectAi variant={overlay ? 'row' : 'nav'} placement="right-start" className="side__ai" />}
          <button className="theme-toggle" onClick={theme.cycle} aria-label={`Colour theme: ${theme.selected}. Switch to ${theme.next}`}>Colour theme: {theme.selected}</button>
          <Menu
            label="Your account"
            named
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
              // The service's own page, not a route here: it is part of the sign-in assistants use.
              ...(state.connectAi ? [{ label: 'Connected assistants', icon: 'link' as const, onSelect: () => window.location.assign('/oauth/reader/connections') }] : []),
              {
                label: paused ? 'Resume B3’s motion' : 'Pause B3’s motion',
                icon: paused ? 'play' : 'pause',
                onSelect: () => actions.setB3({ paused: !paused }),
              },
              { label: 'Sign out', icon: 'leave', onSelect: signOut },
            ]}
          >
            <Avatar name={viewer.name} />
            <span className="me__text">
              <strong>{viewer.name}</strong>{' '}
              <span>{viewer.role}</span>
            </span>
            <Icon name="more" size={18} />
          </Menu>
          {signOutFailed && <p className="quiet" role="alert">Couldn’t sign out. Try again from your account menu.</p>}
        </div>
      )}
    </nav>
  );
}

/** Whether an Escape is for something above the drawer, which closes or cancels on its own. */
function escapeTakenElsewhere(target: EventTarget | null): boolean {
  if (document.querySelector('dialog[open], [role="menu"]')) return true;
  return target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"]') !== null;
}

export function Shell({ children }: { children: ReactNode }) {
  const route = useRoute();
  const viewer = useViewer();
  const corner = useCorner();
  const pinned = useStore((s) => s.sidebar);
  const embed = useQuery('embed') === 'rock';
  const theme = useTheme(embed);
  const narrow = useNarrow('(max-width: 900px)');
  const [drawer, setDrawer] = useState(false);
  const main = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(1200);
  const phase = useStore((s) => s.phase);
  const inside = phase === 'ready' && signedIn(viewer);
  // On a phone, and inside Rock, the sidebar is a drawer that starts shut. Rock has its own frame.
  const overlay = narrow || embed;
  const open = inside && (overlay ? drawer : pinned);

  useEffect(() => setDrawer(false), [route.path, overlay]);

  // The drawer is a place focus goes to and comes back from: opened, focus moves into it; closed,
  // with focus left on nothing (it was inside the drawer), focus goes back to the button that opens it.
  const opener = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const drawerOpen = overlay && open;
  useEffect(() => {
    if (drawerOpen && !wasOpen.current) document.querySelector<HTMLElement>('nav.side a, nav.side button')?.focus();
    if (!drawerOpen && wasOpen.current && (document.activeElement === null || document.activeElement === document.body)) opener.current?.focus();
    wasOpen.current = drawerOpen;
  }, [drawerOpen]);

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
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && getState().phase === 'ready') {
        e.preventDefault();
        setSearching(true);
      }
      // Escape belongs to whatever is on top: an open dialog or menu, or a field being edited
      // (renaming a conversation) closes or cancels itself, and the drawer stays.
      if (e.key === 'Escape' && !e.defaultPrevented && !escapeTakenElsewhere(e.target)) setDrawer(false);
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  const toggle = () => (overlay ? setDrawer(!drawer) : actions.setSidebar(!pinned));

  // B3 is in the lower-right corner on every screen. With a clear gutter it stands there at full
  // size, and the page keeps that gutter whether B3 is up or minimized, so nothing moves. Without
  // one it stands at its compact size and the page leaves it the corner. It steps out only while
  // an on-screen keyboard is up, when the screen is too short to share.
  const minimized = useStore((s) => s.b3.minimized);
  const roomy = width - corner.inset >= ROOMY;
  const b3: DockMode = roomy ? (minimized ? 'mini' : 'full') : minimized ? 'tab' : 'stand';
  const b3w = useB3Width(!roomy);
  const typing = useKeyboardUp() && !roomy;
  const b3size = { '--b3-w': `${b3w}px`, '--b3-h': `${(b3w * 94) / 96}px` } as CSSProperties;

  return (
    <div
      className="app"
      data-embed={embed || undefined}
      data-side={open ? 'open' : 'closed'}
      data-overlay={overlay || undefined}
      data-b3={typing ? 'away' : b3}
      style={b3size}
    >
      <a className="skip" href="#main">
        Skip to content
      </a>
      <div className="frame">
        {inside && open && overlay && <button className="scrim" aria-label="Close the sidebar" onClick={() => setDrawer(false)} />}
        {inside && open && <Sidebar onClose={toggle} embed={embed} overlay={overlay} theme={theme} />}
        {/* With the drawer over it, the page behind the scrim cannot be reached by Tab or a screen reader. */}
        <div className="stagearea" inert={drawerOpen || undefined}>
          {inside && (!open || overlay) && (
            <header className="topbar">
              <button ref={opener} className="iconbtn" onClick={toggle} aria-label="Open the sidebar">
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
      {!typing && <Dock mode={b3} width={b3w} />}
    </div>
  );
}
