// Knowledge, as one person's library. The articles are shared and permission-controlled. What
// this page shows first is yours: where you stopped reading, what you starred and bookmarked,
// and what suits your work, with the reason. Nothing here lists what other people did.
import { useEffect, useRef, useState } from 'react';
import { Link, navigate } from '../app/router';
import { TOPICS } from '../data/articles';
import { SIGNAL_KIND } from '../data/people';
import type { Article } from '../data/types';
import { ArticleBody, anchor } from '../components/ArticleBody';
import { checkWords, Provenance } from '../components/Provenance';
import { ago, Byline, fmtDate, Icon, Seal, Title } from '../components/ui';
import {
  availableQuickLinks,
  canStamp,
  contributionsOf,
  historyFor,
  openFlags,
  quickLinksFor,
  readable,
  suggestionsFor,
  VISIBILITY_LABEL,
  visibleArticles,
  type Suggestion,
} from '../store/access';
import { setCorner, setSearching } from '../store/layout';
import { actions, personalOf, useStore, useViewer } from '../store/store';
import { NotFound } from './States';

function Meta({ a }: { a: Article }) {
  return (
    <span className="row__meta">
      <span>{a.topic}</span>
      <span>checked {ago(a.check.at)}</span>
    </span>
  );
}

function ArticleRow({ a, note }: { a: Article; note?: string }) {
  return (
    <li>
      <Link to={`/${a.slug}`} className="row">
        <span className="row__main">
          <strong>{a.title}</strong>
          <span>{note ?? a.summary}</span>
        </span>
        <Meta a={a} />
      </Link>
    </li>
  );
}

function SuggestionRow({ s }: { s: Suggestion }) {
  const viewer = useViewer();
  const kind = SIGNAL_KIND[s.signal.kind];
  return (
    <li className="sugg">
      <Link to={`/${s.article.slug}`} className="row">
        <span className="row__main">
          <strong>{s.article.title}</strong>
          <span>{s.article.summary}</span>
        </span>
        <Meta a={s.article} />
      </Link>
      <div className="sugg__foot">
        <details className="why">
          <summary>
            <Icon name="chev" size={14} />
            Because {s.signal.label.charAt(0).toLowerCase() + s.signal.label.slice(1)}
          </summary>
          <div className="why__body">
            <p>
              idk knows this from <strong>{s.signal.source.charAt(0).toLowerCase() + s.signal.source.slice(1)}</strong>.
              It is about you only. Nobody else sees what idk suggests to you. <span className="sim">synthetic signal</span>
            </p>
            <div className="why__acts">
              <button className="btn btn--line btn--s" onClick={() => actions.setSignalKind(viewer.id, s.signal.kind, false)}>
                stop using {kind.name.charAt(0).toLowerCase() + kind.name.slice(1)}
              </button>
              <Link to="/you#suggestions">all your settings</Link>
            </div>
          </div>
        </details>
        <button className="textbtn" onClick={() => actions.dismissSuggestion(viewer.id, s.article.slug)}>
          not useful
        </button>
      </div>
    </li>
  );
}

function QuickLinks() {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const [editing, setEditing] = useState(false);
  const links = quickLinksFor(state, viewer);
  const ids = links.map((l) => l.id);
  const others = availableQuickLinks(state, viewer).filter((l) => !ids.includes(l.id));

  return (
    <section aria-labelledby="quick">
      <div className="sect__head">
        <Title as="h2" className="title--s" id="quick">
          quick links
        </Title>
        <button className="textbtn" onClick={() => setEditing(!editing)} aria-pressed={editing}>
          {editing ? 'done' : 'edit'}
        </button>
      </div>
      <ul className="quick">
        {links.map((l) => (
          <li key={l.id}>
            {l.external ? (
              <a href={l.href} target="_blank" rel="noopener noreferrer">
                <span>
                  {l.label}
                  {l.note && <small>{l.note}</small>}
                </span>
                {!editing && <Icon name="out" size={16} />}
                <span className="sr">(opens in a new tab)</span>
              </a>
            ) : (
              <Link to={l.href}>
                <span>
                  {l.label}
                  {l.note && <small>{l.note}</small>}
                </span>
                {!editing && <Icon name="chev" size={16} />}
              </Link>
            )}
            {editing && (
              <button
                className="iconbtn"
                aria-label={`Remove ${l.label} from your quick links`}
                onClick={() => actions.setQuickLinks(viewer.id, ids.filter((id) => id !== l.id))}
              >
                <Icon name="x" size={16} />
              </button>
            )}
          </li>
        ))}
        {links.length === 0 && <li className="quick__empty">No quick links. Add the ones you open most.</li>}
      </ul>
      {editing && others.length > 0 && (
        <div className="quick__add" role="group" aria-label="Add a quick link">
          {others.map((l) => (
            <button key={l.id} className="chip chip--paper chip--s" onClick={() => actions.setQuickLinks(viewer.id, [...ids, l.id])}>
              <Icon name="plus" size={14} /> {l.label}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

export function LibraryPage() {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const mine = personalOf(state, viewer.id);
  const all = visibleArticles(state, viewer);

  useEffect(() => setCorner({ context: 'library', slot: null, inset: 0, pose: null }), []);

  // Everything personal is read through `readable`, so an article that stopped being yours to
  // read drops out of your stars, bookmarks and history without a trace.
  const opened = Object.entries(mine.reading)
    .map(([slug, r]) => ({ r, a: readable(state, viewer, slug) }))
    .filter((x): x is { r: (typeof mine.reading)[string]; a: Article } => x.a !== null)
    .sort((x, y) => y.r.at.localeCompare(x.r.at));
  const unfinished = opened.filter(({ r, a }) => (r.progress > 0.05 && r.progress < 0.95) || r.version < a.version);
  const recent = opened.filter((x) => !unfinished.includes(x)).slice(0, 5);
  const stars = mine.stars.map((slug) => readable(state, viewer, slug)).filter((a) => a !== null);
  const bookmarks = mine.bookmarks
    .map((b) => ({ b, a: readable(state, viewer, b.slug) }))
    .filter((x): x is { b: (typeof mine.bookmarks)[number]; a: Article } => x.a !== null);
  const suggestions = suggestionsFor(state, viewer);
  const starters = ['how-idk-works', 'basecamp-101']
    .map((slug) => readable(state, viewer, slug))
    .filter((a): a is Article => a !== null && !(mine.reading[a.slug]?.progress ?? 0));
  const writing = contributionsOf(state, viewer);
  const drafts = writing.filter((c) => c.status === 'draft').length;

  return (
    <>
      <header className="band band--know">
        <div className="page__in band__in">
          <Title className="title--xl">your library</Title>
          <button className="searchbtn" onClick={() => setSearching(true)}>
            <Icon name="search" size={20} />
            <span>Search what Favor knows</span>
            <kbd>⌘K</kbd>
          </button>
        </div>
      </header>

      <div className="page__in lib">
        <div className="lib__main">
          {unfinished.length > 0 && (
            <section aria-labelledby="keep">
              <Title as="h2" className="title--m" id="keep">
                keep reading
              </Title>
              <ul className="rows">
                {unfinished.map(({ a, r }) => {
                  const updated = r.version < a.version;
                  return (
                    <li key={a.slug}>
                      <Link to={`/${a.slug}${r.section && !updated ? `#${anchor(r.section)}` : ''}`} className="row row--resume">
                        <span className="row__main">
                          <strong>{a.title}</strong>
                          <span>
                            {updated
                              ? `Updated since you read it ${ago(r.at)}. You read version ${r.version}; this is version ${a.version}.`
                              : r.section
                                ? `You stopped at “${r.section}”, ${ago(r.at)}.`
                                : `You started this ${ago(r.at)}.`}
                          </span>
                        </span>
                        <span className="row__meta">
                          {updated ? <span className="tag tag--new">Updated</span> : <span>{Math.round(r.progress * 100)}% read</span>}
                        </span>
                        {!updated && <span className="row__bar" style={{ scale: `${r.progress} 1` }} aria-hidden="true" />}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {suggestions.length > 0 && (
            <section aria-labelledby="sugg">
              <div className="sect__head">
                <Title as="h2" className="title--m" id="sugg">
                  suggested for you
                </Title>
                <Link to="/you#suggestions" className="textbtn">
                  what idk uses, and how to stop it
                </Link>
              </div>
              <ul className="rows">
                {suggestions.map((s) => (
                  <SuggestionRow key={s.article.slug} s={s} />
                ))}
              </ul>
            </section>
          )}
          {suggestions.length === 0 && mine.suggestions && starters.length > 0 && (
            <section aria-labelledby="sugg">
              <Title as="h2" className="title--m" id="sugg">
                start here
              </Title>
              <ul className="rows">
                {starters.map((a) => (
                  <ArticleRow key={a.slug} a={a} />
                ))}
              </ul>
            </section>
          )}
          {!mine.suggestions && (
            <section aria-labelledby="sugg">
              <Title as="h2" className="title--m" id="sugg">
                suggested for you
              </Title>
              <p className="empty">
                Suggestions are off, so idk is not using anything about you here.{' '}
                <Link to="/you#suggestions">Change that</Link>
              </p>
            </section>
          )}

          <section aria-labelledby="stars">
            <Title as="h2" className="title--m" id="stars">
              starred
            </Title>
            {stars.length > 0 ? (
              <ul className="rows">
                {stars.map((a) => (
                  <ArticleRow key={a.slug} a={a} />
                ))}
              </ul>
            ) : (
              <p className="empty">
                Nothing starred yet. Open an article and press <strong>star</strong> to keep it here.
              </p>
            )}
          </section>

          {bookmarks.length > 0 && (
            <section aria-labelledby="marks">
              <Title as="h2" className="title--m" id="marks">
                bookmarks
              </Title>
              <div className="marks">
                {TOPICS.map((topic) => {
                  const list = bookmarks.filter((x) => x.a.topic === topic);
                  if (!list.length) return null;
                  return (
                    <div key={topic} className="marks__group">
                      <h3 className="label">{topic}</h3>
                      <ul>
                        {list.map(({ a, b }) => (
                          <li key={`${b.slug}:${b.section}`}>
                            <Link to={`/${a.slug}#${anchor(b.section)}`}>
                              <Icon name="bookmark" size={16} fill />
                              <span>
                                <strong>{b.section}</strong>
                                <small>in {a.title}</small>
                              </span>
                            </Link>
                            <button
                              className="iconbtn"
                              aria-label={`Remove your bookmark on “${b.section}”`}
                              onClick={() => actions.toggleBookmark(viewer.id, b.slug, b.section)}
                            >
                              <Icon name="x" size={16} />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {recent.length > 0 && (
            <section aria-labelledby="recent">
              <div className="sect__head">
                <Title as="h2" className="title--m" id="recent">
                  recently viewed
                </Title>
                <Link to="/you#history" className="textbtn">
                  manage your history
                </Link>
              </div>
              <ul className="rows rows--tight">
                {recent.map(({ a, r }) => (
                  <li key={a.slug}>
                    <Link to={`/${a.slug}`} className="row">
                      <span className="row__main">
                        <strong>{a.title}</strong>
                      </span>
                      <span className="row__meta">
                        <span>read {ago(r.at)}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {mine.historyPaused && (
            <p className="callout" role="note">
              <Icon name="pause" size={18} />
              <span>
                Your reading history is paused, so nothing you open is remembered. <Link to="/you#history">Change that</Link>
              </span>
            </p>
          )}

          <section aria-labelledby="browse">
            <Title as="h2" className="title--m" id="browse">
              everything you can read
            </Title>
            <div className="topics">
              {TOPICS.map((topic) => {
                const list = all.filter((a) => a.topic === topic);
                // A section with nothing this viewer may see is not shown at all, not shown empty.
                if (!list.length) return null;
                return (
                  <div key={topic} className="topic">
                    <h3>{topic}.</h3>
                    <ul>
                      {list.map((a) => (
                        <li key={a.slug}>
                          <Link to={`/${a.slug}`}>{a.title}</Link>
                          {mine.stars.includes(a.slug) && (
                            <span title="Starred">
                              <Icon name="star" size={14} fill />
                              <span className="sr">starred</span>
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        <aside className="lib__side">
          <QuickLinks />
          {viewer.canWrite && (
            <section aria-labelledby="writing">
              <Title as="h2" className="title--s" id="writing">
                your writing
              </Title>
              <p className="quiet">
                {writing.length === 0
                  ? 'You can write and correct articles. Nothing of yours is in progress.'
                  : `${drafts} ${drafts === 1 ? 'draft' : 'drafts'} in progress, ${writing.length - drafts} sent. Only you see this.`}
              </p>
              <div className="acts">
                <Link className="btn btn--line btn--s" to="/knowledge/yours">
                  open your writing
                </Link>
              </div>
            </section>
          )}
          <section aria-labelledby="kept">
            <Title as="h2" className="title--s" id="kept">
              kept by B3
            </Title>
            <p className="quiet">
              B3 writes these articles from sources and checks them on its own. A stamp means a person read that version
              too. <Link to="/how-idk-works">How idk works</Link>
            </p>
          </section>
        </aside>
      </div>
    </>
  );
}

function Flagging({ slug }: { slug: string }) {
  const viewer = useViewer();
  const [mode, setMode] = useState<'ask' | 'form' | 'sent'>('ask');
  const [note, setNote] = useState('');

  if (mode === 'sent') {
    return (
      <p className="feedback__done" role="status">
        Thanks. B3 will check it against the sources, and the article says so until it is sorted.
      </p>
    );
  }
  if (mode === 'form') {
    return (
      <form
        className="feedback__form"
        onSubmit={(e) => {
          e.preventDefault();
          actions.flag(slug, viewer.id, note.trim());
          setMode('sent');
        }}
      >
        <label htmlFor="wrong">What looks wrong or out of date?</label>
        <textarea id="wrong" rows={3} value={note} onChange={(e) => setNote(e.target.value)} required autoFocus />
        <p className="help">Your note goes to B3 and to the owner of this section. Other readers do not see it, or your name.</p>
        <div className="acts">
          <button className="btn btn--ink" disabled={!note.trim()}>
            send it
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => setMode('ask')}>
            never mind
          </button>
        </div>
      </form>
    );
  }
  return (
    <div className="acts">
      <button className="btn btn--line" onClick={() => setMode('form')}>
        <Icon name="flag" size={16} /> needs updating
      </button>
    </div>
  );
}

const ACTION_WORDS: Record<string, string> = {
  published: 'published',
  updated: 'updated',
  corrected: 'corrected',
  checked: 'checked',
  stamped: 'stamped',
  'stamp-withdrawn': 'withdrew a stamp',
  flagged: 'flagged',
  escalated: 'sent to a person',
  decided: 'decided',
};

export function ArticlePage({ slug }: { slug: string }) {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const live = readable(state, viewer, slug);
  // The version this reader opened. If B3 publishes a newer one while they are reading, the page
  // does not change under them: the ledger says a new version is out, and they choose when to see it.
  const held = useRef<{ slug: string; article: Article } | null>(null);
  const [, redraw] = useState(0);
  const newer = Boolean(live && held.current?.slug === slug && live.version > held.current.article.version);
  if (live && !newer) held.current = { slug, article: live };
  const article = newer ? held.current!.article : live;
  const shownVersion = useRef(0);
  shownVersion.current = article?.version ?? 0;
  const showNewer = () => {
    if (live) held.current = { slug, article: live };
    redraw((n) => n + 1);
  };
  const mine = personalOf(state, viewer.id);
  const body = useRef<HTMLDivElement>(null);
  // Where the reader was when they opened the page, before this visit is recorded.
  const [resume] = useState(() => mine.reading[slug]);
  const [dismissed, setDismissed] = useState(false);
  const [here, setHere] = useState<string | null>(null);
  const exists = Boolean(article);

  useEffect(() => setCorner({ context: `article:${slug}`, slot: null, inset: 0, pose: null }), [slug]);

  // Reading progress is the reader's own record. It is kept only while they have history on.
  useEffect(() => {
    const el = body.current;
    if (!el || !exists) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const progress = Math.min(1, Math.max(0, (innerHeight - rect.top) / Math.max(rect.height, 1)));
      const passed = [...el.querySelectorAll<HTMLElement>('h2[data-section]')].filter(
        (h) => h.getBoundingClientRect().top < innerHeight * 0.5,
      );
      const section = passed.at(-1)?.dataset.section ?? null;
      setHere(section);
      actions.recordReading(viewer.id, slug, progress, section, shownVersion.current);
    };
    const scrolled = () => {
      clearTimeout(timer);
      timer = setTimeout(measure, 300);
    };
    timer = setTimeout(measure, 1200);
    window.addEventListener('scroll', scrolled, { passive: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener('scroll', scrolled);
    };
  }, [slug, viewer.id, exists]);

  if (!article) return <NotFound />;

  const flags = openFlags(state, slug);
  const sections = article.blocks.filter((b) => b.t === 'h2');
  const related = article.related.map((s) => readable(state, viewer, s)).filter((a) => a !== null);
  const starred = mine.stars.includes(slug);
  const marked = mine.bookmarks.filter((b) => b.slug === slug).map((b) => b.section);
  const updatedSince = resume && resume.version < article.version;
  const midway = resume && !updatedSince && resume.section && resume.progress > 0.05 && resume.progress < 0.95;
  const owner = canStamp(viewer, article);
  const escalation = state.escalations.find((e) => e.slug === slug && e.status === 'open');
  const history = historyFor(article, viewer);

  return (
    <article className="art page__in">
      <header className="art__head">
        <nav className="crumbs" aria-label="Breadcrumb">
          <Link to="/knowledge">library</Link>
          <Icon name="chev" size={14} />
          <span>{article.topic}</span>
          <span className="tag">{VISIBILITY_LABEL[article.visibility]}</span>
        </nav>
        <Title className="title--l">{article.title}</Title>
        <p className="dek">{article.summary}</p>

        <div className="art__acts">
          <button className="btn btn--line btn--s" aria-pressed={starred} onClick={() => actions.toggleStar(viewer.id, slug)}>
            <Icon name="star" size={16} fill={starred} /> {starred ? 'starred' : 'star'}
          </button>
          <button
            className="btn btn--line btn--s"
            onClick={() => navigate(`/?about=${slug}`)}
          >
            ask idk about this
          </button>
          {viewer.canWrite && (
            <Link className="btn btn--line btn--s" to={`/${slug}/edit`}>
              <Icon name="edit" size={16} /> write a correction
            </Link>
          )}
        </div>

        <Provenance article={article} newer={newer && live ? { version: live.version, show: showNewer } : undefined} />

        {article.watch?.state === 'escalated' && (
          <p className="callout callout--warn" role="note">
            <Icon name="hand" size={18} />
            <span>
              {article.watch.reason} You are reading the published version, unchanged.
              {owner && escalation && (
                <>
                  {' '}
                  <Link to={`/knowledge/needs-a-person/${escalation.id}`}>This one is yours to decide</Link>
                </>
              )}
            </span>
          </p>
        )}
        {!article.watch && flags.length > 0 && (
          <p className="callout callout--warn" role="note">
            <Icon name="flag" size={18} />
            <span>A reader said this may be out of date. B3 has it in line to check.</span>
          </p>
        )}

        {!dismissed && updatedSince && (
          <p className="callout" role="note">
            <Icon name="clock" size={18} />
            <span>
              Updated since you read it {ago(resume.at)}. <a href="#changes">See what changed</a>
            </span>
            <button className="iconbtn" aria-label="Dismiss" onClick={() => setDismissed(true)}>
              <Icon name="x" size={16} />
            </button>
          </p>
        )}
        {!dismissed && midway && (
          <p className="callout" role="note">
            <Icon name="bookmark" size={18} />
            <span>
              You stopped at “{resume.section}”, {ago(resume.at)}. <a href={`#${anchor(resume.section!)}`}>Jump back in</a>
            </span>
            <button className="iconbtn" aria-label="Dismiss" onClick={() => setDismissed(true)}>
              <Icon name="x" size={16} />
            </button>
          </p>
        )}
      </header>

      <div className="art__grid">
        <div className="reading" ref={body}>
          <ArticleBody blocks={article.blocks} marked={marked} onMark={(section) => actions.toggleBookmark(viewer.id, slug, section)} />
        </div>
        {sections.length > 1 && (
          <nav className="toc" aria-label="On this page">
            <h2 className="label">On this page</h2>
            <ol>
              {sections.map((b) => (
                <li key={b.text} data-here={here === b.text || undefined}>
                  <a href={`#${anchor(b.text)}`} aria-current={here === b.text ? 'location' : undefined}>
                    {b.text}
                  </a>
                  {marked.includes(b.text) && (
                    <span title="Bookmarked">
                      <Icon name="bookmark" size={13} fill />
                      <span className="sr">bookmarked</span>
                    </span>
                  )}
                </li>
              ))}
            </ol>
          </nav>
        )}
      </div>

      <footer className="art__foot">
        <section aria-labelledby="src">
          <Title as="h2" className="title--s" id="src">
            where this came from
          </Title>
          <ul className="sources">
            {article.sources.map((src) => (
              <li key={src.title}>
                <span>{src.title}</span>
                <span className="tag">{src.kind}</span>
                <span className="sources__date">checked {fmtDate(src.checked)}</span>
              </li>
            ))}
          </ul>
          <p className="quiet">
            B3 checked this article against {article.sources.length === 1 ? 'this source' : 'these sources'}{' '}
            {ago(article.check.at)}: {checkWords(article)}.
          </p>
        </section>

        <section aria-labelledby="changes">
          <Title as="h2" className="title--s" id="changes">
            how this has changed
          </Title>
          <details className="versions" open={Boolean(updatedSince)}>
            <summary>
              <Icon name="chev" size={14} />
              Version {article.version}, with {history.length} {history.length === 1 ? 'entry' : 'entries'} in its history
            </summary>
            <ol>
              {history.map((h, i) => (
                <li key={i}>
                  <time dateTime={h.at}>{fmtDate(h.at)}</time>
                  <span className="versions__who">
                    {h.by === null ? 'A reader' : <Byline id={h.by} />} {ACTION_WORDS[h.action]}
                    {h.action === 'stamped' && <Seal size={18} />}
                    <span className="versions__v">version {h.version}</span>
                  </span>
                  <span className="versions__note">{h.note}</span>
                </li>
              ))}
            </ol>
          </details>
        </section>

        <section aria-labelledby="fb">
          <Title as="h2" className="title--s" id="fb">
            something wrong
          </Title>
          <Flagging slug={slug} />
        </section>

        {related.length > 0 && (
          <section aria-labelledby="rel">
            <Title as="h2" className="title--s" id="rel">
              keep reading
            </Title>
            <ul className="rows rows--tight">
              {related.map((a) => (
                <ArticleRow key={a.slug} a={a} />
              ))}
            </ul>
          </section>
        )}
      </footer>
    </article>
  );
}
