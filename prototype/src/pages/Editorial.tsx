// Editing and reviewing. PROPOSED flow: a reader flags, an editor corrects, a
// reviewer checks it against its sources and publishes. B3 may draft; only a
// person publishes. Seeing, editing and publishing are three permissions.
import { useState } from 'react';
import { Link, navigate } from '../app/router';
import { person } from '../data/people';
import { diffLines, fromText, plainLines, toText } from '../components/ArticleBody';
import { ago, Byline, fmtDate, Icon, Seal, Title } from '../components/ui';
import { publish as announce } from '../services/activity';
import { readable, VISIBILITY_LABEL } from '../store/access';
import { actions, getState, useStore, useViewer } from '../store/store';
import { NotAllowed, NotFound } from './States';

export function EditorPage({ slug }: { slug: string }) {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const article = readable(state, viewer, slug);
  const [title, setTitle] = useState(article?.title ?? '');
  const [summary, setSummary] = useState(article?.summary ?? '');
  const [body, setBody] = useState(article ? toText(article.blocks) : '');
  const [note, setNote] = useState('');

  if (!article) return <NotFound />;
  if (!viewer.canEdit) return <NotAllowed what="You can read this article, but not edit it." back={`/${slug}`} />;

  const changed = title !== article.title || summary !== article.summary || body !== toText(article.blocks);

  function save() {
    if (!article) return;
    actions.proposeChange(slug, viewer.id, {
      title: title.trim().replace(/\.$/, ''),
      summary: summary.trim(),
      blocks: fromText(body),
      sources: article.sources,
      note: note.trim(),
    });
    const change = getState().changes.find((c) => c.slug === slug && c.status === 'waiting');
    navigate(change ? `/review/${change.id}` : '/review');
  }

  return (
    <div className="wrap page page--narrow">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link to="/knowledge">knowledge</Link>
        <Icon name="chev" size={14} />
        <Link to={`/${slug}`}>{article.title}</Link>
      </nav>
      <Title className="title--l">edit this article</Title>
      <p className="callout" role="note">
        <Icon name="clock" size={18} />
        <span>Readers keep seeing the published version until a reviewer publishes your correction.</span>
      </p>

      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label htmlFor="e-title">Title</label>
        <input id="e-title" value={title} onChange={(e) => setTitle(e.target.value)} required />

        <label htmlFor="e-sum">One-line summary</label>
        <input id="e-sum" value={summary} onChange={(e) => setSummary(e.target.value)} required />

        <label htmlFor="e-body">Article</label>
        <p className="help" id="e-help">
          Blank line between blocks. <code>## </code> starts a section, <code>- </code> a list item, <code>&gt; </code> a
          note, <code>**bold**</code> for emphasis.
        </p>
        <textarea
          id="e-body"
          className="mono"
          rows={18}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          aria-describedby="e-help"
          required
        />

        <label htmlFor="e-note">What did you change, and why?</label>
        <p className="help">The reviewer reads this first, and it goes in the article’s history.</p>
        <textarea id="e-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} required />

        <div className="acts">
          <button className="btn btn--ink" disabled={!changed || !note.trim()}>
            send for review
          </button>
          <Link className="btn btn--ghost" to={`/${slug}`}>
            cancel
          </Link>
        </div>
      </form>
    </div>
  );
}

export function ReviewPage() {
  const viewer = useViewer();
  const state = useStore((s) => s);
  if (!viewer.canEdit) return <NotFound />;

  const flags = state.flags.filter((f) => f.status === 'open' && f.slug);
  const missing = state.flags.filter((f) => f.status === 'open' && !f.slug);
  const waiting = state.changes.filter((c) => c.status === 'waiting');
  const sentBack = state.changes.filter((c) => c.status === 'sent-back');

  return (
    <div className="wrap page">
      <Title className="title--l">review</Title>
      <p className="dek">What readers noticed, and what is waiting for a person to check.</p>

      <section aria-labelledby="r-wait">
        <Title as="h2" className="title--s">
          waiting for review
        </Title>
        {waiting.length === 0 ? (
          <p className="empty">Nothing is waiting. Corrections and B3’s drafts land here.</p>
        ) : (
          <ul className="rows" id="r-wait">
            {waiting.map((c) => (
              <li key={c.id}>
                <Link to={`/review/${c.id}`} className="row">
                  <span className="row__main">
                    <strong>
                      {c.title} {c.isNew && <span className="tag">New article</span>}
                    </strong>
                    <span>{c.note}</span>
                  </span>
                  <span className="row__meta">
                    <span>
                      <Byline id={c.by} />
                    </span>
                    <span>{ago(c.at)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="r-flag">
        <Title as="h2" className="title--s">
          flagged by readers
        </Title>
        {flags.length === 0 ? (
          <p className="empty">No open flags. Readers raise one with “needs updating” on any article.</p>
        ) : (
          <ul className="cards-none rows" id="r-flag">
            {flags.map((f) => {
              const a = state.articles[f.slug];
              return (
                <li key={f.id} className="row row--static">
                  <span className="row__main">
                    <strong>{a?.title ?? f.slug}</strong>
                    <span>“{f.note}”</span>
                    <span className="row__acts">
                      <Link className="btn btn--ink btn--s" to={`/${f.slug}/edit`}>
                        correct it
                      </Link>
                      <Link className="btn btn--line btn--s" to={`/${f.slug}`}>
                        open
                      </Link>
                      <button className="btn btn--ghost btn--s" onClick={() => actions.dismissFlag(f.id)}>
                        nothing to fix
                      </button>
                    </span>
                  </span>
                  <span className="row__meta">
                    <span>{person(f.by).name}</span>
                    <span>{ago(f.at)}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {missing.length > 0 && (
        <section aria-labelledby="r-miss">
          <Title as="h2" className="title--s">
            questions without an answer
          </Title>
          <ul className="rows" id="r-miss">
            {missing.map((f) => (
              <li key={f.id} className="row row--static">
                <span className="row__main">
                  <strong>“{f.note}”</strong>
                  <span className="row__acts">
                    <button className="btn btn--ghost btn--s" onClick={() => actions.dismissFlag(f.id)}>
                      dismiss
                    </button>
                  </span>
                </span>
                <span className="row__meta">
                  <span>{person(f.by).name}</span>
                  <span>{ago(f.at)}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {sentBack.length > 0 && (
        <section aria-labelledby="r-back">
          <Title as="h2" className="title--s">
            sent back
          </Title>
          <ul className="rows" id="r-back">
            {sentBack.map((c) => (
              <li key={c.id} className="row row--static">
                <span className="row__main">
                  <strong>{c.title}</strong>
                  <span>Reviewer: “{c.reviewNote}”</span>
                </span>
                <span className="row__meta">
                  <Byline id={c.by} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function ReviewItem({ id }: { id: string }) {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const change = state.changes.find((c) => c.id === id);
  const [checked, setChecked] = useState(false);
  const [note, setNote] = useState('');
  const [back, setBack] = useState(false);

  if (!viewer.canEdit || !change) return <NotFound />;

  const current = state.articles[change.slug];
  const before = change.isNew || !current ? '' : plainLines(current.title, current.summary, current.blocks);
  const after = plainLines(change.title, change.summary, change.blocks);
  const lines = diffLines(before, after);
  const published = change.status === 'published';

  function publish() {
    actions.publish(change!.id, viewer.id, note.trim());
    // A confirmed publication is the one event that earns B3's celebration.
    announce(`article:${change!.slug}`, 'published', { ttl: 6000 });
  }

  return (
    <div className="wrap page page--narrow">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link to="/review">review</Link>
        <Icon name="chev" size={14} />
        <span>{change.title}</span>
      </nav>
      <Title className="title--l">{change.title}</Title>
      <p className="dek">
        {change.isNew ? 'A new article, drafted by ' : 'A correction from '}
        <Byline id={change.by} /> {ago(change.at)}. {VISIBILITY_LABEL[change.visibility]}.
      </p>
      <p className="callout" role="note">
        <Icon name="edit" size={18} />
        <span>“{change.note}”</span>
      </p>

      <h2 className="label">What changes</h2>
      <ol className="diff" aria-label="Changes, line by line">
        {lines.map((l, i) => (
          <li key={i} data-kind={l.kind}>
            <span className="diff__mark" aria-hidden="true">
              {l.kind === 'add' ? '+' : l.kind === 'cut' ? '−' : ''}
            </span>
            <span className="sr">{l.kind === 'add' ? 'Added: ' : l.kind === 'cut' ? 'Removed: ' : ''}</span>
            {l.text}
          </li>
        ))}
      </ol>

      <h2 className="label">Sources</h2>
      <ul className="sources">
        {change.sources.map((src) => (
          <li key={src.title}>
            <span>{src.title}</span>
            <span className="tag">{src.kind}</span>
            <span className="sources__date">checked {fmtDate(src.checked)}</span>
          </li>
        ))}
      </ul>

      {published ? (
        <div className="published" role="status">
          <Seal size={72} stamped />
          <div>
            <p>
              <strong>Published.</strong> Readers see it now, with your name and today’s date.
            </p>
            <Link className="btn btn--ink" to={`/${change.slug}`}>
              open the article
            </Link>
          </div>
        </div>
      ) : change.status === 'sent-back' ? (
        <p className="callout callout--warn">Sent back with a note: “{change.reviewNote}”</p>
      ) : viewer.canPublish ? (
        <div className="decide">
          <label className="check">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />I checked this
            against its sources.
          </label>
          <label htmlFor="rv-note">Note for the history (optional)</label>
          <input id="rv-note" value={note} onChange={(e) => setNote(e.target.value)} />
          {back ? (
            <div className="acts">
              <button className="btn btn--ink" disabled={!note.trim()} onClick={() => actions.sendBack(change.id, note.trim())}>
                send back with this note
              </button>
              <button className="btn btn--ghost" onClick={() => setBack(false)}>
                cancel
              </button>
            </div>
          ) : (
            <div className="acts">
              <button className="btn btn--go" disabled={!checked} onClick={publish}>
                publish
              </button>
              <button className="btn btn--line" onClick={() => setBack(true)}>
                send back
              </button>
            </div>
          )}
        </div>
      ) : (
        <p className="callout" role="note">
          <Icon name="clock" size={18} />
          <span>Waiting for a reviewer. You can edit articles, but publishing is a separate permission.</span>
        </p>
      )}
    </div>
  );
}
