// The two places where a person works on shared knowledge.
//
//   YOUR WRITING     a writer's own drafts, corrections and their outcomes. Private to the writer.
//   NEEDS A PERSON   the decisions B3 will not make alone, shown to the owner of the section.
//
// PROPOSED: B3 publishes on its own what its sources settle, and stops for policy, for sources
// that disagree, for a source more restricted than the article, and for anything people plan
// around. A person's stamp is a separate, optional act: deciding is not endorsing. Opus
// formalizes the rules; docs/design/stewardship.md has the proposal.
import { useEffect, useState } from 'react';
import { Link, navigate } from '../app/router';
import { SECTION_NAMES as TOPICS } from '../data/taxonomy';
import { person } from '../data/people';
import type { Contribution, EscalationReason, Visibility } from '../data/types';
import { ArticleBody, diffLines, fromText, plainLines, toText } from '../components/ArticleBody';
import { ago, Byline, Confirm, fmtDate, Icon, Seal, Stripe, Title } from '../components/ui';
import { contributionsOf, escalationFor, escalationsFor, readable, VISIBILITY_LABEL } from '../store/access';
import { setCorner } from '../store/layout';
import { actions, getState, loadArticle, loadEscalations, useStore, useViewer } from '../store/store';
import { NotAllowed, NotFound } from './States';

const STATUS: Record<Contribution['status'], { word: string; tone: 'plain' | 'good' | 'warn' | 'bad' }> = {
  draft: { word: 'Draft', tone: 'plain' },
  checking: { word: 'B3 is checking it', tone: 'plain' },
  published: { word: 'Published', tone: 'good' },
  escalated: { word: 'With a person', tone: 'warn' },
  returned: { word: 'Returned to you', tone: 'bad' },
};

export function YoursPage() {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const [deleting, setDeleting] = useState<Contribution | null>(null);
  useEffect(() => setCorner({ context: 'knowledge', slot: null, inset: 0, pose: null }), []);

  if (!viewer.canWrite) return <NotFound />;
  const all = contributionsOf(state, viewer);
  const open = all.filter((c) => c.status === 'draft' || c.status === 'returned' || c.status === 'checking' || c.status === 'escalated');
  const done = all.filter((c) => c.status === 'published');

  const row = (c: Contribution) => (
    <li key={c.id} className="row row--static">
      <span className="row__main">
        <strong>{c.title}</strong>
        <span>{c.outcome ?? c.note}</span>
        {(c.status === 'draft' || c.status === 'returned') && (
          <span className="row__acts">
            <Link className="btn btn--line btn--s" to={`/${c.slug}/edit?draft=${c.id}`}>
              {c.status === 'returned' ? 'fix it and send again' : 'keep writing'}
            </Link>
            {c.status === 'draft' && (
              <button className="btn btn--ghost btn--s" onClick={() => setDeleting(c)}>
                delete draft
              </button>
            )}
          </span>
        )}
        {c.status === 'published' && readable(state, viewer, c.slug) && (
          <span className="row__acts">
            <Link className="btn btn--line btn--s" to={`/${c.slug}`}>
              read it
            </Link>
          </span>
        )}
      </span>
      <span className="row__meta">
        {c.status === 'checking' ? (
          <Stripe live>B3 is checking it</Stripe>
        ) : (
          <span className="pill" data-tone={STATUS[c.status].tone}>
            {STATUS[c.status].word}
          </span>
        )}
        <span>{ago(c.at)}</span>
      </span>
    </li>
  );

  return (
    <div className="page__in page">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link to="/knowledge">my knowledge</Link>
        <Icon name="chev" size={14} />
        <span>your writing</span>
      </nav>
      <Title className="title--l">your writing</Title>
      <p className="dek">
        Your drafts, what you sent, and what came of it. Only you see this page. What you publish is shared: it carries
        your name as its writer.
      </p>
      <div className="acts">
        <Link className="btn btn--ink" to="/knowledge/new">
          <Icon name="plus" size={16} /> write a new article
        </Link>
      </div>

      <section aria-labelledby="y-open">
        <Title as="h2" className="title--m" id="y-open">
          in progress
        </Title>
        {open.length ? <ul className="rows">{open.map(row)}</ul> : <p className="empty">Nothing in progress. Open an article and choose “write a correction”.</p>}
      </section>

      <section aria-labelledby="y-done">
        <Title as="h2" className="title--m" id="y-done">
          published
        </Title>
        {done.length ? <ul className="rows">{done.map(row)}</ul> : <p className="empty">Nothing published yet.</p>}
      </section>

      {deleting && (
        <Confirm
          title="delete this draft?"
          yes="delete it"
          no="keep it"
          onClose={() => setDeleting(null)}
          onYes={() => actions.deleteContribution(viewer.id, deleting.id)}
        >
          <p>Your draft of “{deleting.title}” goes for good. The published article is not touched.</p>
        </Confirm>
      )}
    </div>
  );
}

const slugify = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);

/** A correction starts from the article's full text, read from the service first. */
export function EditorPage({ slug }: { slug?: string }) {
  const ready = useStore((s) => !slug || Boolean(s.full[slug]) || Boolean(s.missing[slug]));
  useEffect(() => {
    if (slug) void loadArticle(slug).catch(() => {});
  }, [slug]);
  if (!ready) return <div className="loading" aria-busy="true" />;
  return <Editor slug={slug} />;
}

function Editor({ slug }: { slug?: string }) {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const article = slug ? readable(state, viewer, slug) : null;
  const draftId = new URLSearchParams(location.search).get('draft');
  // Only the writer's own draft is ever loaded.
  const draft = contributionsOf(state, viewer).find((c) => c.id === draftId && (c.status === 'draft' || c.status === 'returned'));
  const from = draft ?? article;
  const [title, setTitle] = useState(from?.title ?? '');
  const [summary, setSummary] = useState(from?.summary ?? '');
  const [body, setBody] = useState(from ? toText(from.blocks) : '');
  const [note, setNote] = useState(draft?.note ?? '');
  const [topic, setTopic] = useState<string>(from?.topic ?? TOPICS[0]!);
  const [visibility, setVisibility] = useState<Visibility>(from?.visibility ?? 'staff');
  const [sending, setSending] = useState(false);
  // The version on screen when the writer started. What they send is a correction to that one.
  const [opened] = useState(() => article?.version);
  useEffect(() => setCorner({ context: slug ? `article:${slug}` : 'knowledge', slot: null, inset: 0, pose: null }), [slug]);

  if (slug && !article && !draft) return <NotFound />;
  if (!viewer.canWrite) {
    return <NotAllowed what="You can read this article, but not write to it." back={slug ? `/${slug}` : '/knowledge'} />;
  }

  const changed = !article || title !== article.title || summary !== article.summary || body !== toText(article.blocks);
  const ready = Boolean(title.trim() && summary.trim() && body.trim() && note.trim() && changed);

  function save(): string {
    const target = slug ?? slugify(title);
    const id = actions.saveContribution(
      viewer.id,
      target,
      {
        title: title.trim().replace(/\.$/, ''),
        summary: summary.trim(),
        blocks: fromText(body, from?.blocks),
        sources: from?.sources ?? [],
        note: note.trim(),
      },
      draft?.id,
      opened,
    );
    if (!article) actions.patchContribution(id, { topic, visibility, isNew: true });
    return id;
  }

  return (
    <div className="page__in page page--narrow">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link to="/knowledge">my knowledge</Link>
        <Icon name="chev" size={14} />
        {article ? <Link to={`/${article.slug}`}>{article.title}</Link> : <Link to="/knowledge/yours">your writing</Link>}
      </nav>
      <Title className="title--l">{article ? 'write a correction' : 'write a new article'}</Title>
      {draft?.status === 'returned' && draft.outcome && (
        <p className="callout callout--warn" role="note">
          <Icon name="retry" size={18} />
          <span>{draft.outcome}</span>
        </p>
      )}
      <p className="callout" role="note">
        <Stripe>B3 checks it</Stripe>
        <span>
          When you send this, B3 checks it against its sources. If it passes, B3 publishes it. Nobody has to approve it
          first. B3 only asks a person in the rare case it must not decide alone.
        </span>
      </p>

      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) setSending(true);
        }}
      >
        <label htmlFor="e-title">Title</label>
        <input id="e-title" value={title} onChange={(e) => setTitle(e.target.value)} required />

        <label htmlFor="e-sum">One-line summary</label>
        <input id="e-sum" value={summary} onChange={(e) => setSummary(e.target.value)} required />

        {!article && (
          <div className="form__pair">
            <div>
              <label htmlFor="e-topic">Section</label>
              <select id="e-topic" value={topic} onChange={(e) => setTopic(e.target.value)}>
                {TOPICS.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="e-vis">Who can read it</label>
              <select id="e-vis" value={visibility} onChange={(e) => setVisibility(e.target.value as Visibility)}>
                {(Object.keys(VISIBILITY_LABEL) as Visibility[]).map((v) => (
                  <option key={v} value={v}>
                    {VISIBILITY_LABEL[v]}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        <label htmlFor="e-body">Article</label>
        <p className="help" id="e-body-help">
          A stand-in editor. <code>## heading</code>, <code>- list</code>, <code>1. steps</code>, <code>&gt; note</code>,{' '}
          <code>**bold**</code>. A line like <code>{'{{ steps #1 }}'}</code> stands for a richer component, such as steps with
          pictures or a table. Leave it where it is and the component is kept as it was. The real editor is not decided.
        </p>
        <textarea id="e-body" className="mono" rows={16} value={body} onChange={(e) => setBody(e.target.value)} aria-describedby="e-body-help" required />

        <label htmlFor="e-note">What changed, and where is it written?</label>
        <p className="help" id="e-note-help">
          B3 looks for your change in a source. Name the source, so it can find it.
        </p>
        <input id="e-note" value={note} onChange={(e) => setNote(e.target.value)} aria-describedby="e-note-help" required />

        <div className="acts">
          <button className="btn btn--ink" disabled={!ready}>
            send to B3
          </button>
          <button
            type="button"
            className="btn btn--line"
            disabled={!title.trim()}
            onClick={() => {
              save();
              navigate('/knowledge/yours');
            }}
          >
            save as a draft
          </button>
          <Link className="btn btn--ghost" to={article ? `/${article.slug}` : '/knowledge/yours'}>
            cancel
          </Link>
        </div>
        {!ready && <p className="quiet">Fill in every field, and say what changed, before sending.</p>}
      </form>

      {sending && (
        <Confirm
          title="send this to B3?"
          yes="yes, send it"
          no="keep writing"
          tone="go"
          onClose={() => setSending(false)}
          onYes={() => {
            const id = save();
            void actions.sendContribution(id);
            navigate('/knowledge/yours');
          }}
        >
          <p>
            B3 checks “{title.trim()}” against its sources. If it passes and the section allows it,{' '}
            <strong>it is published for {VISIBILITY_LABEL[article?.visibility ?? visibility].toLowerCase()} without anyone else reading it first</strong>,
            with you named as its writer.
          </p>
          <p>B3 only stops for a person in a rare case, such as two sources that disagree. You will see that in your writing.</p>
        </Confirm>
      )}
    </div>
  );
}

const REASON: Record<EscalationReason, string> = {
  policy: 'Policy',
  conflict: 'Sources disagree',
  'restricted-source': 'Restricted source',
};

export function EscalationsPage() {
  const viewer = useViewer();
  const state = useStore((s) => s);
  useEffect(() => setCorner({ context: 'knowledge', slot: null, inset: 0, pose: null }), []);
  useEffect(() => void loadEscalations().catch(() => {}), []);
  // Someone who owns no section gets the same page as an address that does not exist.
  if (!viewer.owns.length) return <NotFound />;
  const open = escalationsFor(state, viewer);
  const decided = state.escalations.filter((e) => e.status === 'decided' && e.decision?.by === viewer.id);

  return (
    <div className="page__in page">
      <Title className="title--l">needs a person</Title>
      <p className="dek">
        B3 writes, checks, publishes, and corrects the knowledge base on its own. Nothing routine waits here. These are
        the rare things it will not decide alone, in the sections you own: {viewer.owns.join(', ')}.
      </p>

      <section aria-labelledby="n-open">
        <Title as="h2" className="title--m" id="n-open">
          waiting on you
        </Title>
        {open.length ? (
          <ul className="rows">
            {open.map((e) => (
              <li key={e.id}>
                <Link to={`/knowledge/needs-a-person/${e.id}`} className="row">
                  <span className="row__main">
                    <strong>{e.summary}</strong>
                    <span>{e.why}</span>
                  </span>
                  <span className="row__meta">
                    <span className="tag tag--warn">{REASON[e.reason]}</span>
                    <span>raised {ago(e.raisedAt)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty">Nothing is waiting on you, which is the usual state. B3 is handling the rest.</p>
        )}
      </section>

      {decided.length > 0 && (
        <section aria-labelledby="n-done">
          <Title as="h2" className="title--m" id="n-done">
            what you decided
          </Title>
          <ul className="rows rows--tight">
            {decided.map((e) => (
              <li key={e.id} className="row row--static">
                <span className="row__main">
                  <strong>{e.summary}</strong>
                  <span>{e.decision!.choice === 'publish' ? 'You published it.' : 'You kept the current version.'}</span>
                </span>
                <span className="row__meta">
                  <span>{fmtDate(e.decision!.at)}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function EscalationPage({ id }: { id: string }) {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const live = escalationFor(state, viewer, id);
  // A decision this person already made is still theirs to look at.
  const mine = state.escalations.find((e) => e.id === id && e.decision?.by === viewer.id);
  const e = live ?? mine;
  const [choice, setChoice] = useState<'publish' | 'keep'>('publish');
  const [note, setNote] = useState('');
  const [stamp, setStamp] = useState(false);
  const [checked, setChecked] = useState(false);
  useEffect(() => setCorner({ context: 'knowledge', slot: null, inset: 0, pose: null }), []);
  useEffect(() => void loadEscalations().catch(() => {}), []);
  // If the article changes while the owner is deciding, what they ticked was about another version.
  const onScreen = e ? state.articles[e.slug]?.version : undefined;
  useEffect(() => setChecked(false), [onScreen]);
  // The comparison is against the article's full published text.
  const slugHere = e?.slug;
  useEffect(() => {
    if (slugHere) void loadArticle(slugHere).catch(() => {});
  }, [slugHere]);

  if (!e) return <NotFound />;
  const article = state.articles[e.slug];
  const diff =
    article && e.proposal
      ? diffLines(
          plainLines(article.title, article.summary, article.blocks),
          plainLines(e.proposal.title, e.proposal.summary, e.proposal.blocks),
        )
      : [];
  const decided = e.status === 'decided';
  // The article can change while a proposal waits. The owner decides knowing that.
  const movedOn = !decided && article && e.proposal?.from !== undefined && article.version !== e.proposal.from ? e.proposal.from : null;
  const stampedNow = decided && article?.stamp?.by === viewer.id && article.stamp.version === article.version;

  return (
    <div className="page__in page page--narrow">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link to="/knowledge/needs-a-person">needs a person</Link>
        <Icon name="chev" size={14} />
        <span>{REASON[e.reason]}</span>
      </nav>
      <Title className="title--l">{decided ? 'decided' : 'this one needs you'}</Title>
      {movedOn !== null && article && (
        <p className="callout callout--warn" role="note">
          <Icon name="retry" size={18} />
          <span>
            <strong>This article has changed since this was proposed.</strong> It was version {movedOn} then, and readers see
            version {article.version} now. The comparison below is against what readers see today, so publishing this replaces
            that version.
          </span>
        </p>
      )}

      <dl className="ledger">
        <div className="ledger__row">
          <dt>B3 was going to</dt>
          <dd>
            <span>{e.summary}</span>
          </dd>
        </div>
        <div className="ledger__row">
          <dt>Why it stopped</dt>
          <dd>
            <span>{e.why}</span>
          </dd>
        </div>
        <div className="ledger__row">
          <dt>Readers</dt>
          <dd>
            <span>
              {VISIBILITY_LABEL[e.visibility]}. {article ? 'They keep reading the published version until you decide.' : 'Nothing is published yet.'}
            </span>
          </dd>
        </div>
      </dl>

      <section aria-labelledby="e-ev">
        <Title as="h2" className="title--s" id="e-ev">
          what the sources say
        </Title>
        <div className="tablewrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Source</th>
                <th scope="col">Kind</th>
                <th scope="col">Says</th>
              </tr>
            </thead>
            <tbody>
              {e.evidence.map((ev) => (
                <tr key={ev.source}>
                  <th scope="row">{ev.source}</th>
                  <td>
                    <span className="tag">{ev.kind}</span>
                  </td>
                  <td>{ev.says}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {e.proposal && (
        <section aria-labelledby="e-ch">
          <Title as="h2" className="title--s" id="e-ch">
            {article && !decided ? 'what would change' : 'the proposed article'}
          </Title>
          <p className="quiet">
            Written by <Byline id={e.proposal.writtenBy} />.
          </p>
          {article && diff.some((d) => d.kind !== 'same') ? (
            <ul className="diff" aria-label="Changes, line by line">
              {diff.map((line, i) => (
                <li key={i} data-kind={line.kind}>
                  <span className="diff__mark" aria-hidden="true">
                    {line.kind === 'add' ? '+' : line.kind === 'cut' ? '−' : ''}
                  </span>
                  <span>
                    <span className="sr">{line.kind === 'add' ? 'Added: ' : line.kind === 'cut' ? 'Removed: ' : ''}</span>
                    {line.text}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="reading reading--inset">
              <ArticleBody blocks={e.proposal.blocks} sources={e.proposal.sources} inert />
            </div>
          )}
        </section>
      )}

      {decided ? (
        <div className="published" role="status">
          {stampedNow && <Seal size={72} stamped />}
          <div>
            <p>
              <strong>{e.decision!.choice === 'publish' ? 'Published.' : 'Kept as it was.'}</strong> Recorded as your decision
              on {fmtDate(e.decision!.at)}
              {stampedNow ? ', with your stamp on that version' : '. You did not stamp it'}.
            </p>
            <div className="acts">
              {article && readable(getState(), viewer, e.slug) && (
                <Link className="btn btn--line" to={`/${e.slug}`}>
                  read the article
                </Link>
              )}
              <Link className="btn btn--ghost" to="/knowledge/needs-a-person">
                back to the list
              </Link>
            </div>
          </div>
        </div>
      ) : (
        <form
          className="decide"
          onSubmit={(ev) => {
            ev.preventDefault();
            void actions.decide(e.id, viewer.id, choice, note.trim(), choice === 'publish' && stamp, article?.revisionId).catch(() => {});
          }}
        >
          <Title as="h2" className="title--s">
            your decision
          </Title>
          <fieldset className="choices">
            <legend className="sr">What should happen</legend>
            <label className="choice">
              <input type="radio" name="choice" checked={choice === 'publish'} onChange={() => setChoice('publish')} />
              <span>
                <strong>{article ? 'Publish the new version' : 'Publish this article'}</strong>
                <small>It goes out under your decision, with {person(e.proposal?.writtenBy ?? 'b3').name} as its writer.</small>
              </span>
            </label>
            <label className="choice">
              <input type="radio" name="choice" checked={choice === 'keep'} onChange={() => setChoice('keep')} />
              <span>
                <strong>{article ? 'Keep the current version' : 'Do not publish it'}</strong>
                <small>{article ? 'Nothing changes for readers. B3 stops raising this.' : 'It stays unpublished.'}</small>
              </span>
            </label>
          </fieldset>

          <label htmlFor="d-note">A note for the history (optional)</label>
          <input id="d-note" value={note} onChange={(ev) => setNote(ev.target.value)} />

          {choice === 'publish' && (
            <>
              <label className="check">
                <input type="checkbox" checked={checked} onChange={(ev) => setChecked(ev.target.checked)} />
                {movedOn !== null && article
                  ? `I looked at what the sources say, and at the comparison with version ${article.version}, which readers see today.`
                  : 'I looked at what the sources say, above.'}
              </label>
              <label className="check">
                <input type="checkbox" checked={stamp} onChange={(ev) => setStamp(ev.target.checked)} />
                Stamp it too. I read this whole version against its sources.
              </label>
              <p className="help">Deciding is not stamping. Without a stamp, the article says no person has stamped this version.</p>
            </>
          )}

          <div className="acts">
            {choice === 'publish' ? (
              <button className="btn btn--go" disabled={!checked}>
                {article ? 'publish the new version' : 'publish this article'}
              </button>
            ) : (
              <button className="btn btn--ink">{article ? 'keep the current version' : 'do not publish it'}</button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
