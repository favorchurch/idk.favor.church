// The two places where a person works on shared knowledge.
//
//   YOUR WRITING     a writer's own drafts, corrections and their outcomes. Private to the writer.
//   NEEDS A PERSON   the decisions B3 will not make alone, shown to the owner of the section.
//
// PROPOSED: B3 publishes on its own what its sources settle, and stops for policy, for sources
// that disagree, for a source more restricted than the article, and for anything people plan
// around. B3 may endorse separately. Opus
// formalizes the rules; docs/design/stewardship.md has the proposal.
import { useEffect, useState } from 'react';
import { ApiError } from '../api/http';
import { Link, navigate } from '../app/router';
import { person } from '../data/people';
import type { ArticleAuthorship, KnowledgeCampus, ViewTier, VariantState, Contribution, EscalationReason } from '../data/types';
import { contribute, editVariant, myKnowledge, preferences, rollbackVariant } from '../api/client';
import { ArticleBody, diffLines, fromText, plainLines, toText } from '../components/ArticleBody';
import { LIMITS } from '../services/content';
import { ago, Byline, Confirm, fmtDate, Icon, Stripe, Title } from '../components/ui';
import { contributionsOf, escalationFor, escalationsFor, readable, VISIBILITY_LABEL } from '../store/access';
import { setCorner } from '../store/layout';
import { actions, getState, loadArticle, loadEscalations, refreshPersonal, setPersonal, update, useStore, useViewer } from '../store/store';
import { NotAllowed, NotFound, NotLoaded } from './States';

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
  // B3 publishes or returns what was sent while the person is elsewhere: read it again on each visit.
  useEffect(() => {
    if (viewer.canWrite) void refreshPersonal();
  }, [viewer.canWrite]);

  if (!viewer.canWrite) return <NotFound />;
  const all = contributionsOf(state, viewer);
  const open = all.filter((c) => c.status === 'draft' || c.status === 'returned' || c.status === 'checking' || c.status === 'escalated');
  const done = all.filter((c) => c.status === 'published');
  // A returned correction the writer has already sent again: sending it once more would make a second copy.
  const sentAgain = (c: Contribution) => c.status === 'returned' &&
    all.some((o) => o.id !== c.id && o.slug === c.slug && o.status !== 'draft' && Date.parse(o.at) > Date.parse(c.at));

  const row = (c: Contribution) => (
    <li key={c.id} className="row row--static">
      <span className="row__main">
        <strong>{c.title}</strong>
        <span>{c.outcome ?? c.note}</span>
        {(c.status === 'draft' || c.status === 'returned') && c.slug && !sentAgain(c) && (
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

const AUDIENCES = ['signed-in', 'leaders', 'staff', 'admins'] as const;
const AUDIENCE_LABEL: Record<ViewTier, string> = { 'signed-in': 'Signed in', leaders: 'Leaders', staff: 'Staff', admins: 'Admins' };
const CAMPUS_LABEL: Record<KnowledgeCampus, string> = { MNL: 'Manila', BNE: 'Brisbane', SEL: 'Seoul' };
const CAMPUS_CODES = ['MNL', 'BNE', 'SEL'] as const;
const sameOptions = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((option) => b.includes(option));

export function EditorPage({ slug }: { slug?: string }) {
  const ready = useStore((s) => !slug || Boolean(s.full[slug]) || Boolean(s.missing[slug]));
  const current = useStore((s) => (slug ? s.aliasOf[slug] : undefined));
  // A 404 is "idk that page". Any other failure is the service not answering this time, which
  // says so and can be tried again, as the article page does.
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    if (slug) loadArticle(slug).catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [slug, attempt]);
  // An old address: edit the article under its current slug.
  useEffect(() => {
    if (current) navigate(`/${current}/edit${location.search}`, { replace: true });
  }, [current]);
  if (failed) return <NotLoaded onRetry={() => setAttempt((n) => n + 1)} />;
  if (!ready || current) return <div className="loading" aria-busy="true" />;
  return slug ? <Editor key={slug} slug={slug} /> : <NotFound />;
}

function Editor({ slug }: { slug: string }) {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const article = readable(state, viewer, slug);
  const draftId = new URLSearchParams(location.search).get('draft');
  const draft = contributionsOf(state, viewer).find((c) => c.id === draftId && (c.status === 'draft' || c.status === 'returned'));
  const from = draft?.blocks.length ? draft : article;
  const [title, setTitle] = useState(from?.title ?? '');
  const [summary, setSummary] = useState(from?.summary ?? '');
  const [body, setBody] = useState(from ? toText(from.blocks) : '');
  // The blocks the text was made from. A line such as {{ steps #2 }} names a block by its place in
  // these, so it keeps meaning the same block after a newer version arrives and the writer chooses to
  // write on it, where the second block may be a different one.
  const [kept] = useState(() => from?.blocks ?? []);
  const [note, setNote] = useState(draft?.note ?? '');
  const [audiences, setAudiences] = useState<readonly ViewTier[]>(article?.audiences ?? [article?.visibility ?? 'signed-in']);
  const [campuses, setCampuses] = useState<readonly KnowledgeCampus[]>(article?.campuses ?? CAMPUS_CODES);
  const [kind, setKind] = useState(article?.kind ?? 'guide');
  const [articleState, setArticleState] = useState<VariantState>(article?.state ?? 'active');
  const [authorship, setAuthorship] = useState<ArticleAuthorship | ''>(article?.authorship ?? '');
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [opened, setOpened] = useState(article?.revisionId);
  // One id for this correction, so sending it twice (a retry after a lost answer) is taken as one.
  const [clientId] = useState(() => crypto.randomUUID());
  // B3 published a newer version while this was being written. The text stays; the writer chooses
  // to send it as a change to that version, having seen that it moved.
  const [newer, setNewer] = useState<{ revisionId: string; version: number } | null>(null);
  useEffect(() => setCorner({ context: `article:${slug}`, slot: null, inset: 0, pose: null }), [slug]);

  if (!article) return <NotFound />;
  const direct = article.canEdit === true;
  const moved = !sameOptions(audiences, article.audiences ?? [article.visibility]) ||
    !sameOptions(campuses, article.campuses ?? CAMPUS_CODES);
  const changed = moved || title !== article.title || summary !== article.summary || body !== toText(article.blocks) ||
    (direct && (kind !== article.kind || articleState !== article.state || authorship !== article.authorship));
  // The service refuses an article of more parts than this, so the page says so before it is sent.
  const parts = fromText(body, from?.blocks).length;
  const tooLong = parts > LIMITS.blocks;
  const ready = Boolean(opened && title.trim() && summary.trim() && body.trim() && audiences.length && campuses.length &&
    (!direct || (kind.trim() && authorship)) && changed && !tooLong);

  function changeAudience(tier: ViewTier, checked: boolean) {
    setAudiences((list) => checked
      ? AUDIENCES.filter((item, index) => list.includes(item) || index >= AUDIENCES.indexOf(tier))
      : list.filter((item) => item !== tier));
  }

  async function send(rollback = false) {
    if (!opened || !article) return;
    setSending(true);
    setError('');
    const text = { title: title.trim(), summary: summary.trim(), blocks: fromText(body, kept), note: note.trim() };
    try {
      if (rollback) {
        await rollbackVariant(slug, opened, reason.trim());
      } else if (direct && authorship) {
        await editVariant(slug, { ...text, baseRevisionId: opened,
          settings: { audiences, campuses, kind: kind.trim(), state: articleState, authorship } });
      } else {
        await contribute({ ...text, articleId: article.id, baseRevisionId: opened, clientId, ...(moved ? { audiences, campuses } : {}) }, viewer.id);
      }
    } catch (failure) {
      setError(shownFailure(failure, 'The change did not save. Try again.'));
      if (failure instanceof ApiError && failure.code === 'stale') {
        await loadArticle(slug, true).catch(() => {});
        const now = getState().articles[slug];
        if (now?.revisionId && now.revisionId !== opened) setNewer({ revisionId: now.revisionId, version: now.version });
      }
      setSending(false);
      return;
    }
    // The change saved. Reading it back is a separate step: if that read fails, the change is still
    // saved, so the writer is not told to try again (which would send it twice, or meet a 409 for a
    // revision that is no longer current).
    try {
      if (direct) await loadArticle(slug, true);
      else {
        const [mine, settings] = await Promise.all([myKnowledge(viewer.id), preferences()]);
        setPersonal(mine, settings);
      }
    } catch {
      // The article page reads the article again when it opens, rather than show the old version.
      if (direct) update((s) => ({ ...s, full: { ...s.full, [slug]: false } }));
    }
    setSending(false);
    navigate(direct ? `/${slug}` : '/knowledge/yours');
  }

  return (
    <div className="page__in page page--narrow">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link to="/knowledge">my knowledge</Link>
        <Icon name="chev" size={14} />
        <Link to={`/${article.slug}`}>{article.title}</Link>
      </nav>
      <Title className="title--l">{direct ? 'Edit variant' : 'Suggest a change'}</Title>
      {!direct && <p className="quiet">Your suggestion goes to Bananabot for review. You can follow it in Your writing.</p>}
      {error && <p className="callout callout--warn" role="alert">{error}</p>}
      {newer && (
        <div className="callout">
          <p>
            B3 published version {newer.version} while you were writing. Your text is still here. Read the{' '}
            <a href={`/${article.slug}`} target="_blank" rel="noreferrer">current version</a>, then send yours as a change to it.
          </p>
          <div className="acts">
            <button
              type="button"
              className="btn btn--line"
              onClick={() => {
                setOpened(newer.revisionId);
                setNewer(null);
                setError('');
              }}
            >
              write on version {newer.version}
            </button>
          </div>
        </div>
      )}
      <form className="form" onSubmit={(event) => { event.preventDefault(); if (ready) void send(); }}>
        <label htmlFor="e-title">Title</label>
        <input id="e-title" value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={LIMITS.title} />
        <label htmlFor="e-sum">Summary</label>
        <input id="e-sum" value={summary} onChange={(event) => setSummary(event.target.value)} required maxLength={LIMITS.summary} />
        <fieldset className="variant-settings">
          <legend>View by audience</legend>
          {AUDIENCES.map((tier) => (
            <div key={tier} className="variant-settings__row">
              <label><input type="checkbox" checked={audiences.includes(tier)} onChange={(event) => changeAudience(tier, event.target.checked)} /> {AUDIENCE_LABEL[tier]}</label>
              <span className="variant-settings__hint">
                <button type="button" aria-label={`Who can View as ${AUDIENCE_LABEL[tier]}?`} aria-describedby={`view-${tier}`}>ⓘ</button>
                <span role="tooltip" id={`view-${tier}`}>
                  {tier === 'signed-in' ? 'Active people signed in through Rock.' : state.viewRoles?.[tier]?.join(', ') || 'Roles from the Rock access map.'}
                </span>
              </span>
            </div>
          ))}
        </fieldset>
        <fieldset className="variant-settings">
          <legend>View by campus</legend>
          {CAMPUS_CODES.map((campus) => (
            <label key={campus}>
              <input type="checkbox" checked={campuses.includes(campus)} onChange={(event) => {
                const checked = event.target.checked;
                setCampuses((list) => checked ? [...list, campus] : list.filter((item) => item !== campus));
              }} /> {CAMPUS_LABEL[campus]}
            </label>
          ))}
        </fieldset>

        {direct && <>
          <label htmlFor="e-kind">Kind</label>
          <input id="e-kind" value={kind} onChange={(event) => setKind(event.target.value)} maxLength={64} required />
          <label htmlFor="e-state">State</label>
          <select id="e-state" value={articleState} onChange={(event) => setArticleState(event.target.value as VariantState)}>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            {article.state === 'outdated' && <option value="outdated">Outdated</option>}
          </select>
          <label htmlFor="e-authorship">Authorship</label>
          <select id="e-authorship" value={authorship} onChange={(event) => setAuthorship(event.target.value as ArticleAuthorship)} required>
            <option value="" disabled>Choose authorship</option>
            <option value="fully-ai">Fully AI generated</option>
            <option value="partially-ai">Partially AI generated</option>
            <option value="human">Fully human written</option>
          </select>
        </>}

        <label htmlFor="e-body">Article</label>
        <p className="help" id="e-body-help">
          You can use <code>## heading</code>, <code>- list</code>, and <code>**bold**</code>. A line such as <code>{'{{ steps #1 }}'}</code> keeps an existing block.
        </p>
        <textarea id="e-body" className="mono" rows={16} value={body} onChange={(event) => setBody(event.target.value)} aria-describedby="e-body-help" required />
        {tooLong && (
          <p className="help" role="status">
            This comes to {parts} parts, and an article can have up to {LIMITS.blocks}. Join or cut some paragraphs to send it.
          </p>
        )}
        <label htmlFor="e-note">What changed?</label>
        <input id="e-note" value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} />
        <div className="acts">
          <button className="btn btn--ink" disabled={!ready || sending}>{direct ? 'Publish edit' : 'Send suggestion'}</button>
          <Link className="btn btn--ghost" to={`/${article.slug}`}>Cancel</Link>
        </div>
      </form>
      {direct && article.version > 1 && (
        <details className="variant-settings">
          <summary>Roll back to the previous version</summary>
          <label htmlFor="e-reason">Reason for rollback</label>
          <input id="e-reason" value={reason} maxLength={1000} onChange={(event) => setReason(event.target.value)} />
          <button className="btn btn--line" disabled={sending || !reason.trim()} onClick={() => void send(true)}>Roll back</button>
        </details>
      )}
    </div>
  );
}

const REASON: Record<EscalationReason, string> = {
  policy: 'Policy',
  conflict: 'Sources disagree',
  'restricted-source': 'Restricted source',
};

/** What needs a person is read when a page that shows it opens. Says how that read went. */
function useEscalations() {
  const [status, setStatus] = useState<'reading' | 'failed' | 'ok'>('reading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setStatus('reading');
    loadEscalations().then(
      () => live && setStatus('ok'),
      () => live && setStatus('failed'),
    );
    return () => {
      live = false;
    };
  }, [attempt]);
  return { status, retry: () => setAttempt((n) => n + 1) };
}

export function EscalationsPage() {
  const viewer = useViewer();
  const state = useStore((s) => s);
  useEffect(() => setCorner({ context: 'knowledge', slot: null, inset: 0, pose: null }), []);
  const loaded = useEscalations();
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
        ) : loaded.status === 'failed' ? (
          <>
            <p className="quiet" role="alert">
              idk could not read what is waiting on you this time.
            </p>
            <div className="acts">
              <button type="button" className="btn btn--line" onClick={loaded.retry}>
                try again
              </button>
            </div>
          </>
        ) : loaded.status === 'reading' ? (
          <p className="quiet loading" aria-busy="true">
            Getting what needs you…
          </p>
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
  const [checked, setChecked] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [failed, setFailed] = useState('');
  // Decided by someone else meanwhile: the list read again no longer has it, which is not "no such page".
  const [decidedElsewhere, setDecidedElsewhere] = useState(false);
  useEffect(() => setCorner({ context: 'knowledge', slot: null, inset: 0, pose: null }), []);
  const loaded = useEscalations();
  // If the article changes while the owner is deciding, what they ticked was about another version.
  // So was a tick given before the comparison was there to look at.
  const onScreen = e ? state.articles[e.slug]?.version : undefined;
  const readInFull = e ? Boolean(state.full[e.slug]) : false;
  useEffect(() => setChecked(false), [onScreen, readInFull]);
  // The comparison is against the article's full published text. Until that has been read, the
  // article held is only its summary, with no body, so no comparison is shown and nothing can be
  // published from one.
  const slugHere = e?.slug;
  const [unread, setUnread] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setUnread(false);
    if (slugHere) loadArticle(slugHere).catch(() => live && setUnread(true));
    return () => {
      live = false;
    };
  }, [slugHere, attempt]);

  if (!e) {
    if (decidedElsewhere) return <DecidedElsewhere />;
    // Only a list that was read and lacks it makes this an address that does not exist.
    if (loaded.status === 'failed') return <NotLoaded onRetry={loaded.retry} />;
    if (loaded.status === 'reading') {
      return (
        <div className="page__in page page--narrow">
          <p className="quiet loading" aria-busy="true">
            Getting what needs you…
          </p>
        </div>
      );
    }
    return <NotFound />;
  }
  const article = state.articles[e.slug];
  const comparable = !article || Boolean(state.full[e.slug]);
  const diff =
    article && comparable && e.proposal
      ? diffLines(
          plainLines(article.title, article.summary, article.blocks),
          plainLines(e.proposal.title, e.proposal.summary, e.proposal.blocks),
        )
      : [];
  const decided = e.status === 'decided';
  // The article can change while a proposal waits. The owner decides knowing that.
  const movedOn = !decided && article && e.proposal?.from !== undefined && article.version !== e.proposal.from ? e.proposal.from : null;
  // The service publishes a proposal only on the version it was written against, so one written on
  // an older version can only be kept or written again.
  // With no proposal there is nothing to publish: the service refuses it, so it is not offered.
  const cannotPublish = movedOn !== null || !e.proposal;
  const decision = cannotPublish ? 'keep' : choice;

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
            version {article.version} now. It can’t be published as it is: ask for it to be written again on the current
            version, or keep the current version.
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
              {e.evidence.map((ev, n) => (
                <tr key={n}>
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
          {!comparable ? (
            unread ? (
              <p className="callout callout--warn" role="alert">
                idk could not read the published version to compare it with.{' '}
                <button type="button" className="textbtn" onClick={() => setAttempt((n) => n + 1)}>
                  try again
                </button>
              </p>
            ) : (
              <div className="loading" aria-busy="true" />
            )
          ) : article && diff.some((d) => d.kind !== 'same') ? (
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
          <div>
            <p>
              <strong>{e.decision!.choice === 'publish' ? 'Published.' : 'Kept as it was.'}</strong> Recorded as your decision
              on {fmtDate(e.decision!.at)}.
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
            // Once at a time, and a refusal is said, such as the article having moved on since. A
            // publish goes only once the owner has looked at the comparison, which has to be there.
            if (deciding || (decision === 'publish' && (!checked || !comparable))) return;
            setDeciding(true);
            setFailed('');
            void actions.decide(e.id, viewer.id, decision, note.trim(), article?.revisionId)
              .catch((failure: unknown) => {
                if (failure instanceof ApiError && failure.code === 'already_decided') setDecidedElsewhere(true);
                setFailed(shownFailure(failure, 'That decision did not save. Try again.'));
              })
              .finally(() => setDeciding(false));
          }}
        >
          <Title as="h2" className="title--s">
            your decision
          </Title>
          <fieldset className="choices">
            <legend className="sr">What should happen</legend>
            <label className="choice">
              <input type="radio" name="choice" checked={decision === 'publish'} disabled={cannotPublish} onChange={() => setChoice('publish')} />
              <span>
                <strong>{article ? 'Publish the new version' : 'Publish this article'}</strong>
                <small>It goes out under your decision, with {person(e.proposal?.writtenBy ?? 'b3').name} as its writer.</small>
              </span>
            </label>
            <label className="choice">
              <input type="radio" name="choice" checked={decision === 'keep'} onChange={() => setChoice('keep')} />
              <span>
                <strong>{article ? 'Keep the current version' : 'Do not publish it'}</strong>
                <small>{article ? 'Nothing changes for readers. B3 stops raising this.' : 'It stays unpublished.'}</small>
              </span>
            </label>
          </fieldset>

          <label htmlFor="d-note">A note for the history (optional)</label>
          <input id="d-note" value={note} maxLength={1000} onChange={(ev) => setNote(ev.target.value)} />

          {decision === 'publish' && (
            <>
              <label className="check">
                <input type="checkbox" checked={checked} onChange={(ev) => setChecked(ev.target.checked)} />
                {movedOn !== null && article
                  ? `I looked at what the sources say, and at the comparison with version ${article.version}, which readers see today.`
                  : 'I looked at what the sources say, above.'}
              </label>
            </>
          )}

          {failed && <p className="callout callout--warn" role="alert">{failed}</p>}
          <div className="acts">
            {decision === 'publish' ? (
              <button className="btn btn--go" disabled={!checked || deciding || !comparable}>
                {article ? 'publish the new version' : 'publish this article'}
              </button>
            ) : (
              <button className="btn btn--ink" disabled={deciding}>{article ? 'keep the current version' : 'do not publish it'}</button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

/** The service's own words for a refusal, or a plain sentence. Never an error code. */
function shownFailure(failure: unknown, fallback: string): string {
  if (!(failure instanceof ApiError)) return fallback;
  if (failure.detail.length) return failure.detail.join(' ');
  // Refusals that trying again cannot change. Each says why, not "try again".
  if (failure.status === 403) {
    return 'You can’t make this change. It would publish to a campus or audience you don’t edit, or bring back a version that was taken down. Ask whoever owns the section.';
  }
  if (failure.status === 404) return 'This is no longer here for you to change. It may have been retired, or moved to another owner.';
  if (failure.status === 413) return 'That is longer than idk takes. Shorten it, then try again.';
  return fallback;
}

/** Said in place of the form once the service says someone already decided this. */
function DecidedElsewhere() {
  return (
    <div className="page__in page page--narrow">
      <p className="callout" role="status">
        Someone already decided this, another owner or you in another tab. It no longer waits on anyone.
      </p>
      <div className="acts">
        <Link className="btn btn--ghost" to="/knowledge/needs-a-person">
          back to the list
        </Link>
      </div>
    </div>
  );
}
