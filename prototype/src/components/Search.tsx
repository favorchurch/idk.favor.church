// The one search. It looks in two places and says which is which: your own conversations, which
// only you can search, and the knowledge base, filtered to what you may read before anything is
// ranked or counted.
import { useEffect, useRef, useState } from 'react';
import { navigate } from '../app/router';
import { runTurn, startConversation } from '../services/askService';
import { conversationsOf, readable, search, searchConversations } from '../store/access';
import { setSearching, useSearching } from '../store/layout';
import { personalOf, useStore, useViewer } from '../store/store';
import { ago, Icon } from './ui';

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

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) {
      setQ('');
      setActive(0);
      el.showModal();
      input.current?.focus();
    }
    if (!open && el.open) el.close();
  }, [open]);

  const query = q.trim();
  const mine = personalOf(state, viewer.id);

  const talks: Hit[] = (query ? searchConversations(state, viewer, query) : conversationsOf(state, viewer).slice(0, 4).map((conv) => ({ conv, snippet: '' }))).map(
    ({ conv, snippet }) => ({
      key: `c:${conv.id}`,
      to: `/ask/${conv.id}`,
      title: conv.title,
      line: snippet,
      meta: ago(conv.updatedAt),
    }),
  );
  const articles: Hit[] = (
    query ? search(state, viewer, query) : mine.stars.map((slug) => readable(state, viewer, slug)).filter((a) => a !== null)
  ).map((a) => ({ key: `a:${a.slug}`, to: `/${a.slug}`, title: a.title, line: a.summary, meta: a.topic }));
  const all = [...talks, ...articles];

  function go(to: string) {
    setSearching(false);
    navigate(to);
  }

  function ask() {
    const id = startConversation(query);
    setSearching(false);
    navigate(`/ask/${id}`);
    void runTurn(id, query);
  }

  function key(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (all.length) setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length);
    }
    if (e.key === 'Enter') {
      const hit = all[active];
      if (hit) go(hit.to);
      else if (query) ask();
    }
  }

  const list = (label: string, hits: Hit[], offset: number) =>
    hits.length > 0 && (
      <section aria-label={label}>
        <h3 className="find__label">{label}</h3>
        <ul>
          {hits.map((h, i) => (
            <li key={h.key}>
              <button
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
              setActive(0);
            }}
            placeholder="Search your conversations and the knowledge base"
            autoComplete="off"
            role="combobox"
            aria-expanded="true"
            aria-controls="find-results"
          />
          <button className="find__esc" onClick={() => setSearching(false)}>
            esc
          </button>
        </div>
        <div className="find__results" id="find-results" role="listbox" aria-label="Results">
          {list(query ? 'Your conversations' : 'Recent conversations', talks, 0)}
          {list(query ? 'Knowledge' : 'Your starred articles', articles, talks.length)}
          {query && all.length === 0 && (
            <div className="find__none">
              <p className="title title--m">idk.</p>
              <p>Nothing of yours, and nothing in the knowledge base, matches “{query}”.</p>
              <button className="btn btn--ink" onClick={ask}>
                ask idk instead
              </button>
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
