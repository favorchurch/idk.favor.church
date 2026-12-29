// The one search. It looks in two places and says which is which: your own conversations, which
// only you can search (by title: /v1/conversations?q=), and the knowledge base, which the service
// filters to what you may read before anything is ranked or counted (/v1/knowledge/search).
import { useEffect, useRef, useState } from 'react';
import * as api from '../api/client';
import type { ArticleSummary, ConversationItem } from '../api/types';
import { navigate } from '../app/router';
import { runTurn, startConversation } from '../services/ask';
import { conversationsOf, readable } from '../store/access';
import { setSearching, useSearching } from '../store/layout';
import { getState, personalOf, shownTitle, useStore, useViewer } from '../store/store';
import { topicName } from '../data/taxonomy';
import { ago, Icon } from './ui';

/** Results for what was typed, from the service, a moment after typing stops. */
function useFound(query: string, canAsk: boolean) {
  // A place that did not answer is said, not shown as "nothing matches".
  const [found, setFound] = useState<{ q: string; talks: ConversationItem[]; articles: ArticleSummary[]; unsearched: string[] }>({ q: '', talks: [], articles: [], unsearched: [] });
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const t = setTimeout(() => {
      void Promise.all([
        // Conversations are Ask's: without it there are none to search, and the service refuses.
        canAsk ? api.conversations(getState().viewerId, query, controller.signal).catch(() => null) : Promise.resolve({ conversations: [] }),
        api.search(query, 20, controller.signal).catch(() => null),
      ]).then(([c, k]) => {
        if (controller.signal.aborted) return;
        setFound({
          q: query,
          talks: c?.conversations ?? [],
          articles: (k?.hits ?? []).map((a) => ({ ...a, topic: topicName(a.topic) })),
          unsearched: [...(c ? [] : ['your conversations']), ...(k ? [] : ['the knowledge base'])],
        });
      });
    }, 160);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [query, canAsk]);
  return found.q === query ? found : null;
}

interface Hit {
  key: string;
  to: string;
  title: string;
  line: string;
  meta: string;
}

export function Search() {
  const open = useSearching();
  const viewer = useViewer();
  const state = useStore((s) => s);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const canAsk = state.capabilities.includes('ask');
  // A conversation that did not start: the search opens again with what was typed, and says so.
  const retry = useRef<string | null>(null);
  const [notStarted, setNotStarted] = useState(false);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) {
      asking.current = false;
      setQ(retry.current ?? '');
      setNotStarted(retry.current !== null);
      retry.current = null;
      setActive(0);
      el.showModal();
      input.current?.focus();
    }
    if (!open && el.open) el.close();
  }, [open]);

  const query = q.trim();
  const mine = personalOf(state, viewer.id);

  const found = useFound(query, canAsk);
  // Device-protected titles are opened only in this tab, so they are searched here, never by the service.
  const lockedHere = query
    ? conversationsOf(state, viewer).filter((c) => c.protection === 'device' && c.title.toLowerCase().includes(query.toLowerCase()))
    : [];
  const talks: Hit[] = (query ? [...(found?.talks ?? []), ...lockedHere] : conversationsOf(state, viewer).slice(0, 4)).map((conv) => ({
    key: `c:${conv.id}`,
    to: `/ask/${conv.id}`,
    title: shownTitle(conv),
    line: '',
    meta: ago(conv.updatedAt),
  }));
  const articles: Hit[] = (
    query ? (found?.articles ?? []) : mine.stars.map((slug) => readable(state, viewer, slug)).filter((a) => a !== null)
  ).map((a) => ({ key: `a:${a.slug}`, to: `/${a.slug}`, title: a.title, line: a.summary, meta: a.topic }));
  const all = [...talks, ...articles];

  function go(to: string) {
    setSearching(false);
    navigate(to);
  }

  const asking = useRef(false);
  function ask() {
    // Once per search: Enter and the button's own click must not start two conversations.
    if (asking.current) return;
    asking.current = true;
    setSearching(false);
    const asked = query;
    void startConversation(asked).then((id) => {
      navigate(`/ask/${id}`);
      void runTurn(id, asked);
    }, () => {
      // Nothing was started (a passkey that did not open, or privacy that could not be read): the
      // search opens again with what was typed, and asking can be tried again.
      asking.current = false;
      retry.current = asked;
      setSearching(true);
    });
  }

  // The highlighted result stays in view as the arrow keys move it down a long list.
  useEffect(() => {
    document.getElementById(`find-opt-${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  function key(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (all.length) setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length);
    }
    // Enter acts only from the search box: a button inside the dialog (close, a result reached with
    // Tab) handles its own, and an Enter that confirms typed IME text is not a choice.
    if (e.key === 'Enter' && e.target === input.current && !e.nativeEvent.isComposing) {
      const hit = all[active];
      if (hit) go(hit.to);
      // Only once the search has answered and found nothing.
      else if (query && found !== null && canAsk) ask();
    }
  }

  const list = (label: string, hits: Hit[], offset: number) =>
    hits.length > 0 && (
      <section role="group" aria-label={label}>
        <h3 className="find__label" aria-hidden="true">{label}</h3>
        <ul role="presentation">
          {hits.map((h, i) => (
            <li key={h.key} role="presentation">
              <button
                id={`find-opt-${offset + i}`}
                role="option"
                aria-selected={active === offset + i}
                className="find__hit"
                onMouseMove={() => setActive(offset + i)}
                onClick={() => go(h.to)}
              >
                <span className="find__main">
                  <strong>{h.title}</strong>
                  {h.line && <span>{h.line}</span>}
                </span>
                <span className="find__meta">{h.meta}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );

  return (
    <dialog
      ref={dialog}
      className="find"
      aria-label="Search"
      onClose={() => setSearching(false)}
      onClick={(e) => {
        if (e.target === dialog.current) setSearching(false);
      }}
    >
      <div className="find__in" onKeyDown={key}>
        <div className="find__field">
          <Icon name="search" size={20} />
          <label className="sr" htmlFor="find-q">
            Search your conversations and the knowledge base
          </label>
          <input
            id="find-q"
            ref={input}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setNotStarted(false);
              setActive(0);
            }}
            placeholder="Search your conversations and the knowledge base"
            autoComplete="off"
            role="combobox"
            aria-expanded="true"
            aria-controls="find-results"
            aria-autocomplete="list"
            // The arrow keys move a highlight, not focus: this tells a screen reader which result it is on.
            aria-activedescendant={all[active] ? `find-opt-${active}` : undefined}
          />
          <button className="find__esc" onClick={() => setSearching(false)}>
            esc
          </button>
        </div>
        <div className="find__results" id="find-results" role="listbox" aria-label="Results">
          {notStarted && (
            <p className="find__hint" role="status">
              The conversation did not start, so nothing was asked. You can ask again.
            </p>
          )}
          {list(query ? 'Your conversations' : 'Recent conversations', talks, 0)}
          {list(query ? 'Knowledge' : 'Your starred articles', articles, talks.length)}
          {query && found && found.unsearched.length > 0 && (
            <p className="find__hint" role="status">
              idk could not search {found.unsearched.join(' or ')} this time. Try again in a moment.
            </p>
          )}
          {query && found && all.length === 0 && (
            <div className="find__none">
              <p className="title title--m">idk.</p>
              <p>
                {found.unsearched.length === 0
                  ? canAsk ? `Nothing of yours, and nothing in the knowledge base, matches “${query}”.` : `Nothing in the knowledge base matches “${query}”.`
                  : found.unsearched.length === 1
                    ? `Nothing in ${found.unsearched[0] === 'your conversations' ? 'the knowledge base' : 'your conversations'} matches “${query}”.`
                    : `Nothing could be searched for “${query}”.`}
              </p>
              {canAsk && (
                <button className="btn btn--ink" onClick={ask}>
                  ask idk instead
                </button>
              )}
            </div>
          )}
          {!query && all.length === 0 && <p className="find__hint">Type to search what you asked before, and what Favor knows.</p>}
        </div>
        <p className="find__foot">
          <span>Only you can search your conversations.</span>
          <span className="find__keys">
            <kbd>↑</kbd>
            <kbd>↓</kbd> to move, <kbd>enter</kbd> to open
          </span>
        </p>
      </div>
    </dialog>
  );
}
