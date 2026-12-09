import { useState, type FormEvent } from 'react';
import { Link, navigate, useRoute } from '../app/router';
import { TOPICS } from '../data/articles';
import { person } from '../data/people';
import type { Article } from '../data/types';
import { B3 } from '../components/B3';
import { ago, Byline, fmtDate, Icon, Seal, Stripe, Title } from '../components/ui';
import { ArticleBody, anchor } from '../components/ArticleBody';
import { B3Dock } from '../components/B3Dock';
import { historyFor, openFlags, readable, search, VISIBILITY_LABEL, visibleArticles, waitingChange } from '../store/access';
import { actions, useStore, useViewer } from '../store/store';
import { QuickLinks } from './Ask';
import { NotFound } from './States';

function ArticleRow({ a }: { a: Article }) {
  return (
    <li>
      <Link to={`/${a.slug}`} className="row">
        <span className="row__main">
          <strong>{a.title}</strong>
          <span>{a.summary}</span>
        </span>
        <span className="row__meta">
          <span>reviewed {fmtDate(a.reviewedAt)}</span>
          <span>
            by <Byline id={a.reviewedBy} />
          </span>
        </span>
      </Link>
    </li>
  );
}

export function KnowledgePage() {
  const route = useRoute();
  const viewer = useViewer();
  const state = useStore((s) => s);
  const q = route.query.get('q') ?? '';
  const [text, setText] = useState(q);
  const [sent, setSent] = useState(false);
  const all = visibleArticles(state, viewer);
  const results = q ? search(state, viewer, q) : [];
  const start = ['basecamp-101', 'which-request-template', 'how-idk-works']
    .map((slug) => all.find((a) => a.slug === slug))
    .filter((a) => a !== undefined);

  function submit(e: FormEvent) {
    e.preventDefault();
    setSent(false);
    navigate(text.trim() ? `/knowledge?q=${encodeURIComponent(text.trim())}` : '/knowledge');
  }

  return (
    <>
      <section className="band band--know">
        <div className="wrap band__grid">
          <div className="band__main">
            <Title className="title--xl">knowledge</Title>
            <p className="hero__sub">Everything here was checked by a person. Each article says who, and when.</p>
            <form className="search" role="search" onSubmit={submit}>
              <label className="sr" htmlFor="kq">
                Search articles
              </label>
              <input id="kq" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search articles" />
              <button className="btn btn--ink">search</button>
            </form>
          </div>
          <div className="band__b3">
            {/* One B3 per page. It is company here, so it idles. Reading and researching are work
                poses and only ever come from the activity stream. No answer is a state, so B3 may be unsure. */}
            <B3 scale={3} context="knowledge" pose={q && !results.length ? 'confused' : undefined} />
          </div>
        </div>
      </section>

      {q ? (
        <div className="wrap results">
          {results.length > 0 ? (
            <>
              <h2 className="label">
                {results.length} {results.length === 1 ? 'article' : 'articles'} for “{q}”
              </h2>
              <ul className="rows">
                {results.map((a) => (
                  <ArticleRow key={a.slug} a={a} />
                ))}
              </ul>
            </>
          ) : (
            <div className="idk">
              <div>
                <Title as="h2" className="title--xl">
                  idk
                </Title>
                <p className="lede">
                  Nothing reviewed matches “{q}”. That might just mean nobody has written it down yet.
                </p>
                <div className="acts">
                  <Link className="btn btn--ink" to="/">
                    ask B3 instead
                  </Link>
                  {sent ? (
                    <span className="quiet" role="status">
                      Sent to the editors. (simulated)
                    </span>
                  ) : (
                    <button
                      className="btn btn--line"
                      onClick={() => {
                        actions.reportMissing(viewer.id, q);
                        setSent(true);
                      }}
                    >
                      tell the editors it’s missing
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
          <Link to="/knowledge" className="more">
            all knowledge <Icon name="chev" size={16} />
          </Link>
        </div>
      ) : (
        <>
          <div className="wrap below">
            <section aria-labelledby="start">
              <Title as="h2" className="title--m">
                start here
              </Title>
              <ul className="rows" id="start">
                {start.map((a) => (
                  <ArticleRow key={a.slug} a={a} />
                ))}
              </ul>
            </section>
            <aside>
              <Title as="h2" className="title--m">
                quick links
              </Title>
              <QuickLinks />
            </aside>
          </div>

          <section className="wrap topics" aria-label="Articles by topic">
            {TOPICS.map((topic) => {
              const list = all.filter((a) => a.topic === topic);
              // A topic with nothing this viewer may see is not shown at all, not shown empty.
              if (!list.length) return null;
              return (
                <div key={topic} className="topic">
                  <h2>{topic}.</h2>
                  <ul className="plain">
                    {list.map((a) => (
                      <li key={a.slug}>
                        <Link to={`/${a.slug}`}>{a.title}</Link>
                        <span>{fmtDate(a.reviewedAt)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </section>

          <section className="wrap log-section" aria-labelledby="freshlog">
            <Title as="h2" className="title--m">
              fresh from B3
            </Title>
            <ol className="changelog" id="freshlog">
              {all
                .flatMap((a) => a.history.filter((h) => h.action !== 'flagged').map((h) => ({ a, h })))
                .sort((x, y) => y.h.at.localeCompare(x.h.at))
                .slice(0, 6)
                .map(({ a, h }, i) => (
                  <li key={i}>
                    <time dateTime={h.at}>{fmtDate(h.at)}</time>
                    <span>
                      <Byline id={h.by} /> {h.action} <Link to={`/${a.slug}`}>{a.title}</Link>
                    </span>
                    <span className="changelog__note">{h.note}</span>
                  </li>
                ))}
            </ol>
          </section>
        </>
      )}
    </>
  );
}

function Feedback({ slug }: { slug: string }) {
  const viewer = useViewer();
  const helped = useStore((s) => Boolean(s.helpful[`${viewer.id}:${slug}`]));
  const [mode, setMode] = useState<'ask' | 'form' | 'sent'>('ask');
  const [note, setNote] = useState('');

  if (mode === 'sent') {
    return (
      <p className="feedback__done" role="status">
        Thanks. An editor will check this, and the article will say so until it’s sorted.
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
        <div className="acts">
          <button className="btn btn--ink" disabled={!note.trim()}>
            send to the editors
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
      {helped ? (
        <span className="quiet" role="status">
          Good to know. Thanks.
        </span>
      ) : (
        <button className="btn btn--line" onClick={() => actions.markHelpful(slug, viewer.id)}>
          <Icon name="thumb" size={16} /> yes, this helped
        </button>
      )}
      <button className="btn btn--line" onClick={() => setMode('form')}>
        <Icon name="flag" size={16} /> needs updating
      </button>
    </div>
  );
}

export function ArticlePage({ slug }: { slug: string }) {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const article = readable(state, viewer, slug);
  if (!article) return <NotFound />;

  const flags = openFlags(state, slug);
  const waiting = waitingChange(state, slug);
  const sections = article.blocks.filter((b) => b.t === 'h2');
  const related = article.related.map((s) => readable(state, viewer, s)).filter((a) => a !== null);
  const reviewer = person(article.reviewedBy);

  return (
    <>
      <article className="art">
        <header className="wrap art__head">
          <nav className="crumbs" aria-label="Breadcrumb">
            <Link to="/knowledge">knowledge</Link>
            <Icon name="chev" size={14} />
            <span>{article.topic}</span>
          </nav>
          <Title className="title--l">{article.title}</Title>
          <p className="dek">{article.summary}</p>

          <div className="prov">
            <Seal size={76} />
            <p>
              <strong>
                Reviewed by {reviewer.name} <span className="nb">on {fmtDate(article.reviewedAt)}</span>
              </strong>
              <span>
                Drafted by <Byline id={article.draftedBy} />, <span className="nb">updated {ago(article.updatedAt)}.</span>{' '}
                <span className="nb">{VISIBILITY_LABEL[article.visibility]}.</span>
              </span>
            </p>
            {viewer.canEdit && (
              <Link className="btn btn--line" to={`/${slug}/edit`}>
                <Icon name="edit" size={16} /> edit
              </Link>
            )}
          </div>

          {flags.length > 0 && (
            <p className="callout callout--warn" role="note">
              <Icon name="flag" size={18} />
              <span>
                A reader said this may be out of date, and an editor is checking it. It was last reviewed on{' '}
                {fmtDate(article.reviewedAt)}.
                {viewer.canEdit && (
                  <>
                    {' '}
                    <Link to="/review">See the note</Link>
                  </>
                )}
              </span>
            </p>
          )}
          {waiting && viewer.canEdit && (
            <p className="callout" role="note">
              <Icon name="clock" size={18} />
              <span>
                A correction is waiting for review. Readers still see this version.{' '}
                <Link to={`/review/${waiting.id}`}>Open it</Link>
              </span>
            </p>
          )}
        </header>

        <div className="wrap art__grid">
          {sections.length > 1 && (
            <nav className="toc" aria-label="On this page">
              <h2 className="label">On this page</h2>
              <ol>
                {sections.map((b) => (
                  <li key={b.text}>
                    <a href={`#${anchor(b.text)}`}>{b.text}</a>
                  </li>
                ))}
              </ol>
            </nav>
          )}
          <div className="reading">
            <ArticleBody blocks={article.blocks} />
          </div>
          <aside className="art__side">
            {article.quickLinks.length > 0 && (
              <>
                <h2 className="label">Quick links</h2>
                <QuickLinks links={article.quickLinks} />
              </>
            )}
          </aside>
        </div>

        <footer className="wrap art__foot">
          <section aria-labelledby="src">
            <Title as="h2" className="title--s">
              where this came from
            </Title>
            <ul className="sources" id="src">
              {article.sources.map((src) => (
                <li key={src.title}>
                  <span>{src.title}</span>
                  <span className="tag">{src.kind}</span>
                  <span className="sources__date">checked {fmtDate(src.checked)}</span>
                </li>
              ))}
            </ul>
            <Link to={`/${slug}/history`} className="more">
              how this article has changed <Icon name="chev" size={16} />
            </Link>
          </section>

          <section aria-labelledby="fb">
            <Title as="h2" className="title--s">
              did this help
            </Title>
            <div id="fb">
              <Feedback slug={slug} />
            </div>
          </section>

          {related.length > 0 && (
            <section aria-labelledby="rel">
              <Title as="h2" className="title--s">
                keep reading
              </Title>
              <ul className="plain plain--links" id="rel">
                {related.map((a) => (
                  <li key={a.slug}>
                    <Link to={`/${a.slug}`}>{a.title}</Link>
                    <span>{a.summary}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </footer>
      </article>
      <B3Dock context={`article:${slug}`} />
    </>
  );
}

export function HistoryPage({ slug }: { slug: string }) {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const article = readable(state, viewer, slug);
  if (!article) return <NotFound />;
  return (
    <div className="wrap page">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link to="/knowledge">knowledge</Link>
        <Icon name="chev" size={14} />
        <Link to={`/${slug}`}>{article.title}</Link>
      </nav>
      <Title className="title--l">how this changed</Title>
      <p className="dek">
        Every draft, correction, and review of “{article.title}”. B3 works under {person('b3').account}.
      </p>
      <div className="tablewrap">
        <table className="history">
          <thead>
            <tr>
              <th scope="col">When</th>
              <th scope="col">Who</th>
              <th scope="col">What</th>
              <th scope="col">Note</th>
            </tr>
          </thead>
          <tbody>
            {historyFor(article, viewer.canEdit).map((h, i) => (
              <tr key={i}>
                <td>
                  <time dateTime={h.at}>{fmtDate(h.at)}</time>
                </td>
                <td>{h.by === null ? 'A reader' : person(h.by).isBot ? <Stripe>B3</Stripe> : person(h.by).name}</td>
                <td>
                  <span className="what">
                    {h.action === 'published' && <Seal size={22} />}
                    {h.action === 'published' ? 'reviewed and published' : h.action}
                  </span>
                </td>
                <td>{h.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
