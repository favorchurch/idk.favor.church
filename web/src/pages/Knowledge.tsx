// Knowledge, the half that is yours. The articles are shared and permission-controlled. What
// this page shows is your own: where you stopped reading, what you starred, what
// you opened, what you sent to B3, and what suits your work, with the reason. Nothing here lists
// what other people did. The other half, the whole tree, is pages/Explore.tsx.
import { useEffect, useRef, useState } from 'react';
import { useMedia } from '../app/media';
import { fragmentOf, sectionLink } from '../app/fragment';
import { Link, navigate } from '../app/router';
import { sectionAnchor } from '../api/client';
import { isB3, SIGNAL_KIND } from '../data/people';
import { CAMPUSES, CATEGORIES, kindDetails, subName } from '../data/taxonomy';
import type { Article } from '../data/types';
import { ArticleBody, anchor, outline, sectionName } from '../components/ArticleBody';
import { GapRow } from '../components/Gap';
import { ArticleRow, Crumbs, KnowBand, trailTo } from '../components/Know';
import { checkWords, Provenance } from '../components/Provenance';
import { useActivity } from '../components/B3';
import { ago, Byline, fmtDate, Icon, Seal, Stripe, Title } from '../components/ui';
import {
  availableQuickLinks,
  canStamp,
  contributionsOf,
  gapsOf,
  historyFor,
  openFlags,
  quickLinksFor,
  readable,
  storedQuickLinks,
  suggestionsFor,
  usefulOf,
  VISIBILITY_LABEL,
  visibleArticles,
  type Suggestion,
} from '../store/access';
import { setCorner } from '../store/layout';
import { actions, loadArticle, personalOf, useStore, useViewer } from '../store/store';
import { NotFound, NotLoaded } from './States';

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
        <span className="row__meta">
          <span>{kindDetails(s.article.kind).name}</span>
          <span>{s.article.topic}</span>
        </span>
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
              It is about you only, and nobody else sees what idk suggests to you.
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
  const stored = storedQuickLinks(state, viewer);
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
                onClick={() => actions.setQuickLinks(viewer.id, stored.filter((id) => id !== l.id))}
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
            <button key={l.id} className="chip chip--paper chip--s" onClick={() => actions.setQuickLinks(viewer.id, [...new Set([...stored, l.id])])}>
              <Icon name="plus" size={14} /> {l.label}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

export function MyKnowledgePage() {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const mine = personalOf(state, viewer.id);
  const [allHistory, setAllHistory] = useState(false);

  useEffect(() => setCorner({ context: 'knowledge', slot: null, inset: 0, pose: null }), []);


  // Everything personal is read through `readable`, so an article that stopped being yours to
  // read drops out of your stars and history without a trace.
  const opened = Object.entries(mine.reading)
    .map(([slug, r]) => ({ r, a: readable(state, viewer, slug) }))
    .filter((x): x is { r: (typeof mine.reading)[string]; a: Article } => x.a !== null)
    .sort((x, y) => y.r.at.localeCompare(x.r.at));
  const unfinished = opened.filter(({ r, a }) => (r.progress > 0.05 && r.progress < 0.95) || r.version < a.version);
  const finished = opened.filter((x) => !unfinished.includes(x));
  const recent = allHistory ? finished : finished.slice(0, 5);
  const stars = mine.stars.map((slug) => readable(state, viewer, slug)).filter((a) => a !== null);
  const suggestions = suggestionsFor(state, viewer);
  const starters = ['how-idk-works', 'basecamp-101', 'how-b3-keeps-knowledge']
    .map((slug) => readable(state, viewer, slug))
    .filter((a): a is Article => a !== null && !(mine.reading[a.slug]?.progress ?? 0));
  const writing = contributionsOf(state, viewer);
  const drafts = writing.filter((c) => c.status === 'draft').length;
  const sent = gapsOf(state, viewer);
  const all = visibleArticles(state, viewer);
  const cats = CATEGORIES.filter((c) => all.some((a) => c.sections.some((x) => x.name === a.topic)));
  const empty = !opened.length && !stars.length;

  return (
    <>
      <KnowBand here="mine" />

      <div className="page__in lib">
        <div className="lib__main">
          {empty && (
            <section aria-labelledby="hello">
              <Title as="h2" className="title--m" id="hello">
                this half is yours
              </Title>
              <p className="lede">
                What you read and star collects here, and only you can see it. Start with one of these, or{' '}
                <Link to="/knowledge/explore">explore the knowledge base</Link>.
              </p>
            </section>
          )}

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
                                ? `You stopped at “${sectionName(a.blocks, r.section)}”, ${ago(r.at)}.`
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
              {!mine.rockUsage && (
                <p className="quiet">
                  These come from your role and your own requests here. idk does not look at what you do in Rock.{' '}
                  <Link to="/you#suggestions">You can turn that on</Link>
                </p>
              )}
            </section>
          )}
          {suggestions.length === 0 && mine.suggestions && starters.length > 0 && (
            <section aria-labelledby="sugg">
              <Title as="h2" className="title--m" id="sugg">
                start here
              </Title>
              <ul className="rows">
                {starters.map((a) => (
                  <ArticleRow key={a.slug} a={a} where />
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
                  <ArticleRow key={a.slug} a={a} where />
                ))}
              </ul>
            ) : (
              <p className="empty">
                Nothing starred yet. Open an article and press <strong>star</strong> to keep it here.
              </p>
            )}
          </section>

          {finished.length > 0 && (
            <section aria-labelledby="recent">
              <div className="sect__head">
                <Title as="h2" className="title--m" id="recent">
                  {allHistory ? 'your reading history' : 'recently viewed'}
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
              {finished.length > 5 && (
                <button className="textbtn more" onClick={() => setAllHistory(!allHistory)} aria-expanded={allHistory}>
                  {allHistory ? 'show the last 5' : `show all ${finished.length}`}
                </button>
              )}
              <p className="quiet">Kept until you clear it. Only you can see it.</p>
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

          {sent.length > 0 && (
            <section aria-labelledby="sent">
              <div className="sect__head">
                <Title as="h2" className="title--m" id="sent">
                  questions you sent to B3
                </Title>
                {sent.length > 3 && (
                  <Link to="/knowledge/sent" className="textbtn">
                    all {sent.length}
                  </Link>
                )}
              </div>
              <ul className="rows">
                {sent.slice(0, 3).map((g) => (
                  <GapRow key={g.id} gap={g} />
                ))}
              </ul>
              <p className="quiet">
                idk said it did not know, and you chose to send these on. <Link to="/knowledge/sent">See what you shared</Link>
              </p>
            </section>
          )}

        </div>

        <aside className="lib__side">
          {/* The whole knowledge base is one step from what is yours, and says how big it is. */}
          <section aria-labelledby="browse" className="doorway">
            <Title as="h2" className="title--s" id="browse">
              explore the knowledge base
            </Title>
            <p className="quiet">
              {all.length} articles you can read, in {cats.length} categories. B3 keeps them, and checks each one against its
              sources.
            </p>
            <ul className="doorway__cats">
              {cats.map((c) => (
                <li key={c.id}>
                  <Link to={`/knowledge/explore/${c.id}`}>{c.name}</Link>
                </li>
              ))}
            </ul>
            <Link to="/knowledge/explore" className="btn btn--ink btn--s">
              explore it all <Icon name="chev" size={16} />
            </Link>
          </section>
          <QuickLinks />
          <section aria-labelledby="campus">
            <Title as="h2" className="title--s" id="campus">
              your campus
            </Title>
            <label className="sr" htmlFor="my-campus">
              Show guidance for
            </label>
            <select id="my-campus" value={mine.campus ?? ''} onChange={(e) => actions.setCampus(viewer.id, e.target.value || null)}>
              <option value="">Not chosen</option>
              {CAMPUSES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <p className="quiet">
              Articles show your campus’s guidance first. The central standard is always shown too.
            </p>
          </section>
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
        </aside>
      </div>
    </>
  );
}

/**
 * The one question at the end of an article. Two answers, one tap, and B3 gets the count. "Not
 * useful" opens the way to say why, which is the same note a reader could always send.
 */
function Useful({ article, newer }: { article: Article; newer?: () => void }) {
  const viewer = useViewer();
  const said = useStore((s) => usefulOf(s, viewer.id, article));
  const rate = (value: 'useful' | 'not') =>
    void actions.rateArticle(viewer.id, article.slug, said === value ? null : value, undefined, article.version);
  // B3 published a newer version while this one was open. An answer now would be about text the
  // reader has not seen, so the question waits until they open the new version.
  if (newer) {
    return (
      <section className="useful" id="useful" aria-labelledby="useful-q" tabIndex={-1}>
        <h2 className="useful__q" id="useful-q">
          was this useful?
        </h2>
        <p className="useful__said" role="status">
          B3 has published a newer version of this article. Open it to say whether it’s useful.
        </p>
        <div className="useful__acts">
          <button className="btn btn--line" onClick={newer}>
            open the new version
          </button>
        </div>
      </section>
    );
  }
  return (
    <section className="useful" id="useful" aria-labelledby="useful-q" tabIndex={-1}>
      <h2 className="useful__q" id="useful-q">
        was this useful?
      </h2>
      <div className="useful__acts" role="group" aria-labelledby="useful-q">
        <button className="btn btn--line" aria-pressed={said === 'useful'} onClick={() => rate('useful')}>
          <Icon name="check" size={16} /> This is useful
        </button>
        <button className="btn btn--line" aria-pressed={said === 'not'} onClick={() => rate('not')}>
          <Icon name="x" size={16} /> Not useful
        </button>
      </div>
      <p className="useful__said" role="status">
        {said === 'useful' && 'Thanks. That tells B3 this article is doing its job.'}
        {said === 'not' && 'Thanks. That tells B3 to look at this article again.'}
        {!said && 'One tap. B3 sees how many people said each, not who.'}
      </p>
      {said === 'not' && <Flagging slug={article.slug} version={article.version} />}
    </section>
  );
}

/**
 * A note being written, kept by article while this tab is open. If B3 publishes a newer version
 * while it is being written, the form gives way to "open the new version"; the words wait here.
 */
const noteDrafts = new Map<string, string>();

function Flagging({ slug, version }: { slug: string; version: number }) {
  const viewer = useViewer();
  const [mode, setMode] = useState<'ask' | 'form' | 'sent'>(() => (noteDrafts.get(slug) ? 'form' : 'ask'));
  const [note, setNoteHere] = useState(() => noteDrafts.get(slug) ?? '');
  const setNote = (value: string) => {
    setNoteHere(value);
    if (value) noteDrafts.set(slug, value);
    else noteDrafts.delete(slug);
  };
  const [sending, setSending] = useState(false);
  const [trouble, setTrouble] = useState('');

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
          if (sending) return;
          setSending(true);
          setTrouble('');
          // "Thanks" only once B3 has the note. A refused note keeps its words, to send again.
          void actions.flag(slug, viewer.id, note.trim(), version).then((took) => {
            setSending(false);
            if (took) {
              noteDrafts.delete(slug);
              setMode('sent');
            }
            else setTrouble('Your note didn’t reach B3. Nothing was lost here, so you can send it again.');
          });
        }}
      >
        <label htmlFor="wrong">What was missing or wrong?</label>
        <textarea id="wrong" rows={3} value={note} onChange={(e) => setNote(e.target.value)} required autoFocus maxLength={2000} />
        {trouble && <p role="alert">{trouble}</p>}
        <p className="help">
          Your note goes to B3, which checks the sources and fixes the article or says why it stands. Other readers do not
          see your note, or your name.
        </p>
        <div className="acts">
          <button className="btn btn--ink" disabled={!note.trim() || sending}>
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
      <button className="textbtn" onClick={() => setMode('form')}>
        say what was missing or wrong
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
  escalated: 'asked a person about',
  decided: 'decided',
  'rolled-back': 'rolled back',
};

/**
 * An article is read in full when it is opened. Until it arrives the page holds its place; if the
 * service says it is not there, the page is "idk that page", the same for missing and restricted.
 */
export function ArticlePage({ slug }: { slug: string }) {
  const ready = useStore((s) => Boolean(s.full[slug]) && !s.missing[slug]);
  const current = useStore((s) => s.aliasOf[slug]);
  const missing = useStore((s) => Boolean(s.missing[slug]));
  // A 404 marks the article missing ("idk that page"). Any other failure is the service not
  // answering this time, which says so and can be tried again.
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    loadArticle(slug).catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [slug, attempt]);
  // An old address (the article was renamed): the article is held under its current slug, so the
  // page moves there, keeping any section the link pointed at.
  useEffect(() => {
    if (current) navigate(`/${current}${location.search}${location.hash}`, { replace: true });
  }, [current]);
  if (missing) return <NotFound />;
  if (failed) return <NotLoaded onRetry={() => setAttempt((n) => n + 1)} />;
  if (!ready) return <div className="loading" aria-busy="true" />;
  return <ArticleView slug={slug} />;
}

function ArticleView({ slug }: { slug: string }) {
  const viewer = useViewer();
  // B3 just published a new version of this article: read it, so the ledger can offer it. The
  // page itself does not change under the reader (below).
  const work = useActivity(`article:${slug}`);
  useEffect(() => {
    if (work === 'published') void loadArticle(slug, true).catch(() => {});
  }, [work, slug]);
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

  // A link to a section whose heading was reworded names its old anchor. When that anchor is not on
  // the page, the service says where the section is now, and the page moves there.
  // The section is on the page now: land on it. A link followed while the article was still being
  // read may have stopped looking for it before the article arrived.
  useEffect(() => {
    const id = fragmentOf(location.href);
    if (!id) return;
    const at = document.getElementById(id);
    if (at) {
      at.scrollIntoView({ block: 'start' });
      at.focus?.({ preventScroll: true });
      return;
    }
    let live = true;
    sectionAnchor(slug, id)
      .then((found) => {
        if (!live || found.anchor === id || fragmentOf(location.href) !== id) return;
        navigate(`/${found.canonicalSlug}${location.search}#${encodeURIComponent(found.anchor)}`, { replace: true });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [slug]);

  // On a phone the article has one bar along the bottom edge, and B3 stands in it beside the tools.
  const phone = useMedia('(max-width: 640px)');
  const bar = useRef<HTMLSpanElement>(null);
  useEffect(
    () => setCorner({ context: `article:${slug}`, slot: phone ? bar.current : null, inset: 0, pose: null }),
    [slug, phone, exists],
  );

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
      // The service keeps the section's anchor, never its words.
      actions.recordReading(viewer.id, slug, progress, passed.at(-1)?.dataset.anchor ?? null, shownVersion.current);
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
  const sections = outline(article.blocks);
  const related = article.related.map((s) => readable(state, viewer, s)).filter((a) => a !== null);
  // More from the same shelf, for a reader who came for the subject and not this one page.
  const shelf = visibleArticles(state, viewer)
    .filter((a) => a.topic === article.topic && a.slug !== slug && !article.related.includes(a.slug))
    .sort((a, b) => Number(b.sub === article.sub) - Number(a.sub === article.sub))
    .slice(0, 4);
  const sub = subName(article);
  const starred = mine.stars.includes(slug);
  const updatedSince = resume && resume.version < article.version;
  const midway = resume && !updatedSince && resume.section && resume.progress > 0.05 && resume.progress < 0.95;
  const owner = canStamp(viewer, article);
  const escalation = state.escalations.find((e) => e.slug === slug && e.status === 'open');
  const history = historyFor(article, viewer);

  return (
    <article className="art page__in">
      <header className="art__head">
        <Crumbs trail={trailTo(article)} />
        <Title className="title--l">{article.title}</Title>
        <p className="dek">{article.summary}</p>
        {article.variants && article.variants.length > 1 && (
          <nav aria-label="Article variants" className="art__acts">
            {article.variants.map((variant) => (
              <Link key={variant.slug} to={`/${variant.slug}`} className="btn btn--line btn--s"
                aria-current={variant.slug === article.slug ? 'page' : undefined}>
                KB-{variant.kbNumber} {variant.title}
              </Link>
            ))}
          </nav>
        )}
        {article.state === 'outdated' && <p className="callout callout--warn">This article may be out of date.</p>}
        {article.kbNumber !== undefined && <p className="quiet">KB-{article.kbNumber}</p>}

        <p className="art__tags">
          <span className="tag tag--ink">{kindDetails(article.kind).name}</span>
          {sub && <span className="tag">{sub}</span>}
          {article.campuses ? <span className="tag">{article.campuses.length === 3 ? 'Every campus' : article.campuses.join(', ')}</span> : article.campus ? (
            <span className="tag">
              <Icon name="pin" size={13} /> {article.campus} only
            </span>
          ) : (
            article.topic === 'central standards' && <span className="tag">Every campus</span>
          )}
          <span className="tag">
            <Icon name="lock" size={13} /> {article.audiences?.map((tier) => tier === 'signed-in' ? 'Signed in' : tier).join(', ') ?? VISIBILITY_LABEL[article.visibility]}
          </span>
        </p>

        <div className="art__acts">
          <button
            className="btn btn--line btn--s art__inbar"
            aria-pressed={starred}
            onClick={() => actions.toggleStar(viewer.id, slug)}
          >
            <Icon name="star" size={16} fill={starred} /> {starred ? 'starred' : 'star'}
          </button>
          <button
            className="btn btn--line btn--s art__inbar"
            onClick={() => navigate(`/?about=${slug}`)}
          >
            ask idk about this
          </button>
          <Link className="btn btn--line btn--s" to={`/${slug}/edit`}>
            <Icon name="edit" size={16} /> {article.canEdit ? 'Edit' : 'Suggest a change'}
          </Link>
        </div>

        <Provenance article={article} newer={newer && live ? { version: live.version, show: showNewer } : undefined} />

        {/* Said plainly on every article B3 wrote or published, before the reading starts. */}
        {article.authorship && (
          <p className="quiet">
            {{ 'fully-ai': 'Fully AI generated', 'partially-ai': 'Partially AI generated', human: 'Fully human written' }[article.authorship]}
          </p>
        )}
        {article.agentVersion && (
          <p><a href={`https://github.com/${article.agentVersion.repo}/blob/${article.agentVersion.commit}/${article.agentVersion.path.split('/').map(encodeURIComponent).join('/')}`}>Open the agent version</a></p>
        )}
        {state.favorSkillsUrl && <p><a href={state.favorSkillsUrl}>Get Favor skills</a></p>}
        {(article.authorship === 'fully-ai' || article.authorship === 'partially-ai' ||
          (article.authorship === undefined && (isB3(article.writtenBy) || isB3(article.publishedBy)))) && (
          <p className="ainote">
            <span>
              <Stripe>B3</Stripe> <strong>is AI, so this article can be wrong.</strong> Check what matters against{' '}
              <a href="#src">its sources</a>, and <a href="#useful">tell B3</a> if something is off.
            </span>
          </p>
        )}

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
            <Icon name="clock" size={18} />
            <span>
              You stopped at “{sections.find((s) => s.id === resume.section || s.text === resume.section)?.text ?? resume.section}”,{' '}
              {ago(resume.at)}. <a href={`#${anchor(resume.section!)}`}>Jump back in</a>
            </span>
            <button className="iconbtn" aria-label="Dismiss" onClick={() => setDismissed(true)}>
              <Icon name="x" size={16} />
            </button>
          </p>
        )}
      </header>

      <div className="art__grid">
        {/* The article itself is the one white sheet on the page. Everything about the article
            (who wrote it, where it came from, what to read next) stays on paper around it. */}
        <div className="sheet">
          <div className="reading" ref={body}>
            <ArticleBody
              blocks={article.blocks}
              sources={article.sources}
              article={slug}
              share={(id) => sectionLink(location.origin, slug, id)}
            />
          </div>
          <Useful article={article} newer={newer ? showNewer : undefined} />
        </div>
        {sections.length > 1 && (
          <nav className="toc" aria-label="On this page" id="toc">
            <h2 className="label">On this page</h2>
            <ol>
              {sections.map((b, n) => (
                <li key={n} data-here={here === b.text || undefined}>
                  <span className="toc__line">
                    <a href={`#${b.id}`} aria-current={here === b.text ? 'location' : undefined}>
                      {b.text}
                    </a>
                  </span>
                  {/* The headings inside a section show while you are in it, and for short articles. */}
                  {b.subs.length > 0 && (here === b.text || sections.length <= 4) && (
                    <ol className="toc__subs">
                      {b.subs.map((t) => (
                        <li key={t.id}>
                          <a href={`#${t.id}`}>{t.text}</a>
                        </li>
                      ))}
                    </ol>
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
          <ol className="sources">
            {article.sources.map((src, n) => (
              <li key={n} id={`source-${n + 1}`} tabIndex={-1}>
                <span>
                  <span className="ab-num" aria-hidden="true">
                    {n + 1}
                  </span>
                  <span className="sr">Source {n + 1}: </span>
                  {src.title}
                </span>
                <span className="tag">{src.kind}</span>
                <span className="sources__date">checked {fmtDate(src.checked)}</span>
              </li>
            ))}
          </ol>
          <p className="quiet">
            {article.check ? (
              <>
                B3 checked this article against {article.sources.length === 1 ? 'this source' : 'these sources'}{' '}
                {ago(article.check.at)}: {checkWords(article)}.
              </>
            ) : (
              <>B3 has not checked this article against {article.sources.length === 1 ? 'this source' : 'these sources'} yet.</>
            )}
          </p>
        </section>

        <section aria-labelledby="changes">
          <Title as="h2" className="title--s" id="changes">
            how this has changed
          </Title>
          {/* Open when the address asks for it: the record's "what changed" and "See what changed" land here. */}
          <details className="versions" open={Boolean(updatedSince) || fragmentOf(location.href) === 'changes'}>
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

        {related.length > 0 && (
          <section aria-labelledby="rel">
            <Title as="h2" className="title--s" id="rel">
              keep reading
            </Title>
            <ul className="rows rows--tight">
              {related.map((a) => (
                <ArticleRow key={a.slug} a={a} where />
              ))}
            </ul>
          </section>
        )}
        {shelf.length > 0 && (
          <section aria-labelledby="shelf">
            <div className="sect__head">
              <Title as="h2" className="title--s" id="shelf">
                {`more in ${article.topic}`}
              </Title>
              <Link to={trailTo(article).at(-1)!.to!} className="textbtn">
                the whole section
              </Link>
            </div>
            <ul className="rows rows--tight">
              {shelf.map((a) => (
                <ArticleRow key={a.slug} a={a} />
              ))}
            </ul>
          </section>
        )}
      </footer>

      {/* On a phone the bottom edge is one object: the article's tools at the left, B3 at the right. */}
      <div className="readbar">
        <div className="readbar__tools" role="toolbar" aria-label="This article">
        {sections.length > 1 && (
          <a className="readbar__btn" href="#toc">
            <Icon name="list" size={20} /> <span>on this page</span>
          </a>
        )}
        <button className="readbar__btn" aria-pressed={starred} onClick={() => actions.toggleStar(viewer.id, slug)}>
          <Icon name="star" size={20} fill={starred} /> <span>{starred ? 'starred' : 'star'}</span>
        </button>
        <button className="readbar__btn" onClick={() => navigate(`/?about=${slug}`)}>
          <Icon name="ask" size={20} /> <span>ask idk</span>
        </button>
        </div>
        <span className="readbar__b3" ref={bar} />
      </div>
    </article>
  );
}
