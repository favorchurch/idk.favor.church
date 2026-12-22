// Knowledge, the half that is everyone's: the whole tree, as far as you may read it. Categories,
// the sections inside them, subtopics, an A to Z index, reading paths, campus guidance, and the
// record of what changed. Every list here goes through access.ts first, so a section with nothing
// you may read is not shown empty: it is not shown.
import { useEffect, useState } from 'react';
import { Link, navigate, useRoute } from '../app/router';
import { CAMPUSES, CATEGORIES, category, COLLECTIONS, kindDetails, sectionIn, type Category, type Section } from '../data/taxonomy';
import type { Article, ArticleKind, Revision } from '../data/types';
import { anchor, sectionName } from '../components/ArticleBody';
import { GapRow } from '../components/Gap';
import { ArticleRow, Crumbs, KnowBand } from '../components/Know';
import { ago, Byline, fmtDate, Icon, Seal, Title } from '../components/ui';
import { gapsOf, hasWords, isNew, narrow, readable, recordFor, search, visibleArticles, type RecordEntry } from '../store/access';
import { setCorner } from '../store/layout';
import { actions, loadChanges, loadOlderChanges, localDate, personalOf, useStore, useViewer } from '../store/store';
import { NotFound } from './States';

const useCorner = (context: string) => useEffect(() => setCorner({ context, slot: null, inset: 0, pose: null }), [context]);
/** The record of what changed is read when a page that shows it opens. Says how that read went. */
function useChanges() {
  const [status, setStatus] = useState<'reading' | 'failed' | 'ok'>('reading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setStatus('reading');
    loadChanges().then(
      () => live && setStatus('ok'),
      () => live && setStatus('failed'),
    );
    return () => { live = false; };
  }, [attempt]);
  return { status, retry: () => setAttempt((n) => n + 1) };
}

/** Filters live in the address, so a filtered view can be shared, and Back undoes it. */
function useFilters() {
  const route = useRoute();
  const q = route.query.get('q') ?? '';
  const kind = (route.query.get('kind') ?? 'all') as ArticleKind | 'all';
  const campus = route.query.get('campus') ?? 'all';
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams({ q, kind, campus, ...patch });
    for (const [k, v] of [...next]) if (!v || v === 'all') next.delete(k);
    const tail = next.toString();
    navigate(`${route.path}${tail ? `?${tail}` : ''}`, { replace: true, keep: true });
  };
  return { q, kind, campus, set, active: hasWords(q) || kind !== 'all' || campus !== 'all' };
}

function FinderField({ label }: { label: string }) {
  const f = useFilters();
  return (
    <label className="finder__field">
      <Icon name="search" size={20} />
      <span className="sr">{label}</span>
      <input type="search" value={f.q} onChange={(e) => f.set({ q: e.target.value })} placeholder={label} />
    </label>
  );
}

function Finder({ kinds, campus = true, label, field = true }: { kinds: ArticleKind[]; campus?: boolean; label: string; field?: boolean }) {
  const f = useFilters();
  return (
    <div className="finder" role={field ? 'search' : 'group'} aria-label={field ? label : 'Narrow the list'}>
      {field && <FinderField label={label} />}
      <div className="finder__row">
        <div className="finder__kinds" role="group" aria-label="Kind of article">
          <button className="btn btn--line btn--s" aria-pressed={f.kind === 'all'} onClick={() => f.set({ kind: 'all' })}>
            all
          </button>
          {kinds.map((k) => (
            <button key={k} className="btn btn--line btn--s" aria-pressed={f.kind === k} onClick={() => f.set({ kind: k })}>
              {kindDetails(k).plural.toLowerCase()}
            </button>
          ))}
        </div>
        {campus && (
          <label className="finder__campus">
            <span>Guidance for</span>
            <select value={f.campus} onChange={(e) => f.set({ campus: e.target.value })}>
              <option value="all">every campus</option>
              <option value="central">central standards only</option>
              {CAMPUSES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        )}
      </div>
    </div>
  );
}

const ACTION: Record<Revision['action'], string> = {
  published: 'published',
  updated: 'updated',
  corrected: 'corrected',
  checked: 'checked',
  stamped: 'stamped',
  'stamp-withdrawn': 'withdrew a stamp on',
  flagged: 'flagged',
  escalated: 'asked a person about',
  decided: 'decided',
  'rolled-back': 'rolled back',
};

function RecordLine({ r, compact }: { r: RecordEntry; compact?: boolean }) {
  return (
    <li className="record__line">
      <span className="record__who">
        {r.entry.by === null ? 'A reader' : <Byline id={r.entry.by} />} {ACTION[r.entry.action]}
        {r.entry.action === 'stamped' && <Seal size={18} />}
      </span>
      <Link to={`/${r.article.slug}#changes`} className="record__what">
        {r.article.title}
      </Link>
      <span className="record__when">
        {compact ? ago(r.entry.at) : `version ${r.entry.version}`}
      </span>
      <span className="record__note">{r.entry.note}</span>
    </li>
  );
}

export function ExplorePage() {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const mine = personalOf(state, viewer.id);
  const f = useFilters();
  const all = visibleArticles(state, viewer);
  useCorner('explore');
  useChanges();

  const found = narrow(hasWords(f.q) ? search(state, viewer, f.q) : all, f);
  const kinds = [...new Set(all.map((a) => a.kind))].sort();
  const paths = COLLECTIONS.map((c) => ({ c, n: c.slugs.filter((s) => readable(state, viewer, s)).length })).filter((x) => x.n > 1);
  const campus = mine.campus;
  const local = campus ? all.filter((a) => a.campus === campus) : [];
  const record = recordFor(state, viewer)
    .filter((r) => r.entry.action !== 'stamped')
    .slice(0, 5);

  return (
    <>
      <KnowBand here="explore" field={<div className="band__field" role="search" aria-label="Find in the knowledge base"><FinderField label="Find in the knowledge base" /></div>} />
      <div className="page__in lib">
        <div className="lib__main">
          <section aria-label="Find an article" className="finderbar">
            <Finder kinds={kinds} label="Find in the knowledge base" field={false} />
            <p className="extent">
              {all.length} articles you can read, in {CATEGORIES.filter((c) => all.some((a) => c.sections.some((x) => x.name === a.topic))).length}{' '}
              categories. B3 keeps them, and checks each one against its sources.
            </p>
          </section>

          {f.active ? (
            <section aria-labelledby="found">
              <div className="sect__head">
                <Title as="h2" className="title--m" id="found">
                  {`${found.length} ${found.length === 1 ? 'article' : 'articles'}`}
                </Title>
                <button className="textbtn" onClick={() => navigate('/knowledge/explore', { replace: true, keep: true })}>
                  clear, and browse instead
                </button>
              </div>
              {found.length > 0 ? (
                <ul className="rows" aria-live="polite">
                  {found.map((a) => (
                    <ArticleRow key={a.slug} a={a} where />
                  ))}
                </ul>
              ) : (
                <p className="empty" role="status">
                  Nothing you can read matches that. Try fewer words, or <Link to="/">ask idk</Link>. If idk does not know
                  either, you can send the question to B3.
                </p>
              )}
            </section>
          ) : (
            <>
              <section aria-labelledby="cats">
                <div className="sect__head">
                  <Title as="h2" className="title--m title--step" id="cats">
                    browse by category
                  </Title>
                  <Link to="/knowledge/index" className="textbtn">
                    every article, A to Z
                  </Link>
                </div>
                <div className="dir">
                  {CATEGORIES.map((c) => {
                    const sections = c.sections
                      .map((s) => ({ s, n: all.filter((a) => a.topic === s.name).length }))
                      .filter((x) => x.n > 0);
                    // A category with nothing this viewer may read is not shown at all.
                    if (!sections.length) return null;
                    const total = sections.reduce((sum, x) => sum + x.n, 0);
                    // The first category is where a new person starts, so it leads the directory.
                    const lead = c.id === CATEGORIES[0]!.id;
                    return (
                      <section key={c.id} className={`dir__cat${lead ? ' dir__cat--lead' : ''}`} aria-labelledby={`cat-${c.id}`}>
                        <h3 id={`cat-${c.id}`}>
                          <Link to={`/knowledge/explore/${c.id}`}>{c.name}.</Link>
                          <span className="dir__total">
                            {total} {total === 1 ? 'article' : 'articles'}
                          </span>
                        </h3>
                        <p>{c.blurb}</p>
                        <ul>
                          {sections.map(({ s, n }) => (
                            <li key={s.slug}>
                              <Link to={`/knowledge/explore/${c.id}/${s.slug}`}>
                                <span>{s.name}</span>
                                <span className="dir__n">
                                  {n} <span className="sr">{n === 1 ? 'article' : 'articles'}</span>
                                </span>
                              </Link>
                            </li>
                          ))}
                        </ul>
                      </section>
                    );
                  })}
                </div>
              </section>
            </>
          )}
        </div>

        <aside className="lib__side">
          {paths.length > 0 && (
            <section aria-labelledby="paths">
              <div className="sect__head">
                <Title as="h2" className="title--s" id="paths">
                  reading paths
                </Title>
                <Link to="/knowledge/collections" className="textbtn">
                  all paths
                </Link>
              </div>
              <ul className="quick">
                {paths.map(({ c, n }) => (
                  <li key={c.id}>
                    <Link to={`/knowledge/collections/${c.id}`}>
                      <span>
                        {c.name}
                        <small>{n} articles, in order</small>
                      </span>
                      <Icon name="chev" size={16} />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section aria-labelledby="where">
            <Title as="h2" className="title--s" id="where">
              at your campus
            </Title>
            <label className="sr" htmlFor="ex-campus">
              Your campus
            </label>
            <select id="ex-campus" value={campus ?? ''} onChange={(e) => actions.setCampus(viewer.id, e.target.value || null)}>
              <option value="">Choose your campus</option>
              {CAMPUSES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <ul className="quick">
              <li>
                <Link to="/knowledge/explore/campuses/central-standards">
                  <span>
                    central standards
                    <small>how Favor does it everywhere</small>
                  </span>
                  <Icon name="chev" size={16} />
                </Link>
              </li>
              {local.map((a) => (
                <li key={a.slug}>
                  <Link to={`/${a.slug}`}>
                    <span>
                      {a.title}
                      <small>only at {a.campus}</small>
                    </span>
                    <Icon name="chev" size={16} />
                  </Link>
                </li>
              ))}
            </ul>
            <p className="quiet">
              {campus
                ? local.length
                  ? 'A campus guide only says what is different. The standard still applies.'
                  : `No guide is specific to ${campus} yet, so the central standards apply as they are.`
                : 'Choose one and its guides are listed here.'}
            </p>
          </section>

          {record.length > 0 && (
            <section aria-labelledby="kept">
              <div className="sect__head">
                <Title as="h2" className="title--s" id="kept">
                  latest changes
                </Title>
                <Link to="/knowledge/record" className="textbtn">
                  all changes
                </Link>
              </div>
              <ol className="record record--side">
                {record.map((r, i) => (
                  <RecordLine key={i} r={r} compact />
                ))}
              </ol>
              <p className="quiet">
                B3 writes and checks these on its own. <Link to="/how-b3-keeps-knowledge">How B3 keeps the knowledge base</Link>
              </p>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}

function groups(section: Section, list: Article[]): { name: string | null; list: Article[] }[] {
  const out = section.subs.map((sub) => ({ name: sub.name as string | null, list: list.filter((a) => a.sub === sub.id) }));
  const rest = list.filter((a) => !section.subs.some((sub) => sub.id === a.sub));
  // Loose articles lead when the section has no subtopics, and follow as "more" when it does.
  return [...out, { name: section.subs.length ? 'more' : null, list: rest }].filter((g) => g.list.length > 0);
}

function Shelf({ section, list, level }: { section: Section; list: Article[]; level: 'h3' | 'h2' }) {
  const Tag = level;
  return (
    <>
      {groups(section, list).map((g) => (
        <div key={g.name ?? 'all'} className="shelf">
          {g.name && <Tag className="label">{g.name}</Tag>}
          <ul className="rows rows--tight">
            {g.list.map((a) => (
              <ArticleRow key={a.slug} a={a} />
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

function Owners({ section }: { section: Section }) {
  const owners = section.owners ?? [];
  return (
    <p className="quiet">
      B3 keeps this section.{' '}
      {owners.length
        ? `${owners.map((p) => p.name).join(' and ')} may stamp articles here, and ${owners.length === 1 ? 'gets' : 'get'} the rare decision B3 will not make alone.`
        : 'Nobody is assigned to stamp here yet, so its articles are checked by B3 and not stamped.'}
    </p>
  );
}

export function CategoryPage({ id, section: sectionSlug }: { id: string; section?: string }) {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const f = useFilters();
  const c = category(id);
  const only = c && sectionSlug ? sectionIn(c, sectionSlug) : undefined;
  useCorner(`explore:${id}:${sectionSlug ?? ''}`);
  const all = visibleArticles(state, viewer);
  const inCat = (x: Category) => all.filter((a) => x.sections.some((s) => s.name === a.topic));
  const mineHere = c ? inCat(c) : [];

  // A category or a section with nothing this viewer may read answers like one that does not exist.
  if (!c || !mineHere.length || (sectionSlug && (!only || !mineHere.some((a) => a.topic === only.name)))) return <NotFound />;

  const sections = c.sections.filter((s) => mineHere.some((a) => a.topic === s.name));
  const others = CATEGORIES.filter((x) => x.id !== c.id && inCat(x).length > 0);
  const scope = only ? mineHere.filter((a) => a.topic === only.name) : mineHere;
  const kinds = [...new Set(scope.map((a) => a.kind))].sort();
  const shown = narrow(scope, f).filter((a) => !f.q || `${a.title} ${a.summary}`.toLowerCase().includes(f.q.toLowerCase()));

  return (
    <div className="page__in page cat">
      <header className="cat__head">
        <Crumbs
          trail={[
            { label: 'knowledge', to: '/knowledge/explore' },
            only ? { label: c.name, to: `/knowledge/explore/${c.id}` } : { label: c.name },
            ...(only ? [{ label: only.name }] : []),
          ]}
        />
        <Title className="title--l">{only ? only.name : c.name}</Title>
        <p className="dek">{only ? only.blurb : c.blurb}</p>
        {only && <Owners section={only} />}
      </header>

      <div className="cat__grid">
        <div className="cat__main">
          {only && scope.length > 4 && <Finder kinds={kinds} campus={scope.some((a) => a.campus)} label={`Find in ${only.name}`} />}
          {only ? (
            shown.length ? (
              <Shelf section={only} list={shown} level="h2" />
            ) : (
              <p className="empty" role="status">
                Nothing in this section matches that.{' '}
                <button className="textbtn" onClick={() => navigate(`/knowledge/explore/${c.id}/${only.slug}`, { replace: true, keep: true })}>
                  clear the filter
                </button>
              </p>
            )
          ) : (
            sections.map((s) => (
              <section key={s.slug} id={s.slug} aria-labelledby={`s-${s.slug}`}>
                <div className="sect__head">
                  <Title as="h2" className="title--m" id={`s-${s.slug}`}>
                    {s.name}
                  </Title>
                  <Link to={`/knowledge/explore/${c.id}/${s.slug}`} className="textbtn">
                    open this section
                  </Link>
                </div>
                <p className="quiet">{s.blurb}</p>
                <Shelf section={s} list={mineHere.filter((a) => a.topic === s.name)} level="h3" />
              </section>
            ))
          )}
        </div>

        <nav className="toc cat__nav" aria-label={only ? `Sections in ${c.name}` : 'In this category'}>
          <h2 className="label">{only ? `In ${c.name}` : 'In this category'}</h2>
          <ol>
            {sections.map((s) => (
              <li key={s.slug} data-here={only?.slug === s.slug || undefined}>
                {only ? (
                  <Link to={`/knowledge/explore/${c.id}/${s.slug}`} aria-current={only.slug === s.slug ? 'page' : undefined}>
                    {s.name}
                  </Link>
                ) : (
                  <a href={`#${s.slug}`}>{s.name}</a>
                )}
              </li>
            ))}
          </ol>
          <h2 className="label">Other categories</h2>
          <ol>
            {others.map((x) => (
              <li key={x.id}>
                <Link to={`/knowledge/explore/${x.id}`}>{x.name}</Link>
              </li>
            ))}
          </ol>
        </nav>
      </div>
    </div>
  );
}

export function IndexPage() {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const f = useFilters();
  useCorner('index');
  const all = visibleArticles(state, viewer);
  const kinds = [...new Set(all.map((a) => a.kind))].sort();
  const key = (a: Article) => a.title.replace(/^(the|a|an)\s+/i, '');
  const shown = narrow(all, f)
    .filter((a) => !f.q || `${a.title} ${a.summary} ${a.topic}`.toLowerCase().includes(f.q.toLowerCase()))
    .sort((a, b) => key(a).localeCompare(key(b)));
  const letters = [...new Set(shown.map((a) => key(a)[0]!.toUpperCase()))];

  return (
    <div className="page__in page cat">
      <header className="cat__head">
        <Crumbs trail={[{ label: 'knowledge', to: '/knowledge/explore' }, { label: 'every article' }]} />
        <Title className="title--l">every article</Title>
        <p className="dek">
          All {all.length} articles you can read, A to Z. An article you are not allowed to read is not listed anywhere.
        </p>
      </header>
      <Finder kinds={kinds} label="Find by a word in the title" />
      {letters.length > 1 && (
        <nav className="letters" aria-label="Jump to a letter">
          {letters.map((l) => (
            <a key={l} href={`#letter-${l}`}>
              {l}
            </a>
          ))}
        </nav>
      )}
      {shown.length === 0 && (
        <p className="empty" role="status">
          Nothing you can read matches that.
        </p>
      )}
      <div className="index">
        {letters.map((l) => (
          <section key={l} aria-labelledby={`letter-${l}`}>
            <h2 id={`letter-${l}`} className="index__letter">
              {l}
            </h2>
            <ul className="rows rows--tight">
              {shown
                .filter((a) => key(a)[0]!.toUpperCase() === l)
                .map((a) => (
                  <ArticleRow
                    key={a.slug}
                    a={a}
                    note={a.summary}
                    meta={
                      <>
                        <span>{kindDetails(a.kind).name}</span>
                        <span>{a.topic}</span>
                      </>
                    }
                  />
                ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

function usePath(id?: string) {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const mine = personalOf(state, viewer.id);
  return COLLECTIONS.filter((c) => !id || c.id === id).map((c) => {
    const list = c.slugs.map((s) => readable(state, viewer, s)).filter((a): a is Article => a !== null);
    const read = list.filter((a) => (mine.reading[a.slug]?.progress ?? 0) >= 0.95);
    return { c, list, read, next: list.find((a) => !read.includes(a)), reading: mine.reading };
  });
}

export function CollectionsPage() {
  useCorner('collections');
  const paths = usePath().filter((p) => p.list.length > 1);
  return (
    <div className="page__in page cat">
      <header className="cat__head">
        <Crumbs trail={[{ label: 'knowledge', to: '/knowledge/explore' }, { label: 'reading paths' }]} />
        <Title className="title--l">reading paths</Title>
        <p className="dek">Short sets of articles to read in order. B3 keeps them, and how far you have got is yours alone.</p>
      </header>
      <ul className="rows">
        {paths.map(({ c, list, read }) => (
          <li key={c.id}>
            <Link to={`/knowledge/collections/${c.id}`} className="row">
              <span className="row__main">
                <strong>{c.name}</strong>
                <span>{c.blurb}</span>
              </span>
              <span className="row__meta">
                <span>{list.length} articles</span>
                <span>{read.length ? `you have read ${read.length}` : 'not started'}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CollectionPage({ id }: { id: string }) {
  useCorner(`collection:${id}`);
  const [path] = usePath(id);
  if (!path || path.list.length < 2) return <NotFound />;
  const { c, list, read, next, reading } = path;
  return (
    <div className="page__in page cat">
      <header className="cat__head">
        <Crumbs
          trail={[{ label: 'knowledge', to: '/knowledge/explore' }, { label: 'reading paths', to: '/knowledge/collections' }, { label: c.name }]}
        />
        <Title className="title--l">{c.name}</Title>
        <p className="dek">{c.blurb}</p>
        <div className="path__go">
          {next ? (
            <Link className="btn btn--ink" to={`/${next.slug}`}>
              {read.length ? 'continue' : 'start'} with “{next.title}”
            </Link>
          ) : (
            <span className="pill" data-tone="good">
              You have read all {list.length}
            </span>
          )}
          <span className="quiet" role="status">
            {read.length} of {list.length} read. Only you can see this.
          </span>
        </div>
      </header>
      <ol className="path">
        {list.map((a, i) => {
          const r = reading[a.slug];
          const done = read.includes(a);
          return (
            <li key={a.slug} data-done={done || undefined} data-here={(!done && list.find((x) => !read.includes(x)) === a) || undefined}>
              <span className="ab-num ab-num--l" aria-hidden="true">
                {done ? <Icon name="check" size={18} /> : i + 1}
              </span>
              <Link to={`/${a.slug}${r?.section && !done ? `#${anchor(r.section)}` : ''}`} className="row">
                <span className="row__main">
                  <strong>
                    {a.title}
                    {isNew(a) && <span className="tag tag--new">New</span>}
                  </strong>
                  <span>{a.summary}</span>
                </span>
                <span className="row__meta">
                  <span>{kindDetails(a.kind).name}</span>
                  <span>{done ? `read ${ago(r!.at)}` : r?.section ? `you stopped at “${sectionName(a.blocks, r.section)}”` : 'not read yet'}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const RECORD_VIEWS: { id: string; label: string; actions: Revision['action'][] }[] = [
  { id: 'all', label: 'everything', actions: [] },
  { id: 'new', label: 'new articles', actions: ['published'] },
  { id: 'updates', label: 'updates', actions: ['updated', 'decided'] },
  { id: 'corrections', label: 'corrections', actions: ['corrected'] },
  { id: 'rollbacks', label: 'roll-backs', actions: ['rolled-back'] },
  { id: 'stamps', label: 'stamps', actions: ['stamped'] },
];

/** The person's own calendar day for a change: a change at 7am in Manila is today there, not yesterday in UTC. */
const dayOf = (at: string) => (at.length > 10 ? localDate(Date.parse(at)) : at.slice(0, 10));

export function RecordPage() {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const [view, setView] = useState('all');
  const [more, setMore] = useState(false);
  const [older, setOlder] = useState<'idle' | 'reading' | 'failed'>('idle');
  useCorner('record');
  const latest = useChanges();
  const picked = RECORD_VIEWS.find((v) => v.id === view)!;
  const all = recordFor(state, viewer).filter((r) => !picked.actions.length || picked.actions.includes(r.entry.action));
  const shown = more ? all : all.slice(0, 30);
  const days = [...new Set(shown.map((r) => dayOf(r.entry.at)))];
  // The service sends the record a page at a time, newest first. Older pages are read on asking.
  const hasOlder = Boolean(state.changesBefore);
  const readOlder = () => {
    setMore(true);
    setOlder('reading');
    loadOlderChanges().then(
      () => setOlder('idle'),
      () => setOlder('failed'),
    );
  };

  return (
    <div className="page__in page cat">
      <header className="cat__head">
        <Crumbs trail={[{ label: 'knowledge', to: '/knowledge/explore' }, { label: 'what changed' }]} />
        <Title className="title--l">what changed</Title>
        <p className="dek">
          Every article that was published, updated, corrected, or rolled back, and every stamp a person gave. It covers
          the articles you can read, and no others.
        </p>
        <p className="quiet">
          B3 does this work on its own, and nothing waits for a person to approve it. A mistake is fixed in the open: the
          wrong version and the fix both stay in the record. <Link to="/how-b3-keeps-knowledge">How B3 keeps the knowledge base</Link>
        </p>
      </header>
      <div className="finder__kinds" role="group" aria-label="Show">
        {RECORD_VIEWS.map((v) => (
          <button key={v.id} className="btn btn--line btn--s" aria-pressed={view === v.id} onClick={() => setView(v.id)}>
            {v.label}
          </button>
        ))}
      </div>
      {latest.status === 'failed' && (
        <>
          <p className="quiet" role="alert">
            {all.length === 0
              ? 'idk could not read the record of changes this time.'
              : 'idk could not read the latest changes this time, so newer ones may be missing.'}
          </p>
          <div className="acts">
            <button type="button" className="btn btn--line" onClick={latest.retry}>
              try again
            </button>
          </div>
        </>
      )}
      {all.length === 0 && latest.status === 'reading' && (
        <p className="quiet loading" aria-busy="true">
          Getting the record…
        </p>
      )}
      {all.length === 0 && latest.status === 'ok' && (
        <p className="empty" role="status">
          {hasOlder ? 'Nothing of that kind among the latest changes.' : 'Nothing of that kind yet.'}
        </p>
      )}
      <div className="days">
        {days.map((d) => (
          <section key={d} aria-labelledby={`day-${d}`}>
            <h2 className="label" id={`day-${d}`}>
              {ago(d) === fmtDate(d) ? fmtDate(d) : `${ago(d)[0]!.toUpperCase()}${ago(d).slice(1)}, ${fmtDate(d)}`}
            </h2>
            <ol className="record">
              {shown
                .filter((r) => dayOf(r.entry.at) === d)
                .map((r, i) => (
                  <RecordLine key={i} r={r} />
                ))}
            </ol>
          </section>
        ))}
      </div>
      {all.length > 30 && !(more && hasOlder) && (
        <button className="btn btn--line more" onClick={() => setMore(!more)} aria-expanded={more}>
          {more ? 'show the latest 30' : hasOlder ? `show all ${all.length} read so far` : `show all ${all.length}`}
        </button>
      )}
      {hasOlder && (more || all.length <= 30) && (
        <button
          className="btn btn--line more"
          onClick={readOlder}
          // The newest page is still being read, and replaces what is held when it comes: an older page read now could be lost.
          disabled={older === 'reading' || latest.status === 'reading'}
          aria-busy={older === 'reading'}
        >
          show older changes
        </button>
      )}
      {older === 'failed' && (
        <p className="quiet" role="alert">
          idk could not read the older changes this time. Try again in a moment.
        </p>
      )}
    </div>
  );
}

export function SentPage() {
  const viewer = useViewer();
  const state = useStore((s) => s);
  useCorner('sent');
  const sent = gapsOf(state, viewer);
  return (
    <div className="page__in page page--narrow cat">
      <header className="cat__head">
        <Crumbs trail={[{ label: 'my knowledge', to: '/knowledge' }, { label: 'questions you sent to B3' }]} />
        <Title className="title--l">questions you sent to B3</Title>
        <p className="dek">
          When idk does not know, you can send the question on. These are the ones you chose to send. Only you and B3 can
          see them.
        </p>
      </header>
      {sent.length ? (
        <ul className="rows">
          {sent.map((g) => (
            <GapRow key={g.id} gap={g} full />
          ))}
        </ul>
      ) : (
        <p className="empty">
          You have not sent B3 anything. When idk says “idk”, it offers to send the question on, and shows you exactly
          what would go first.
        </p>
      )}
      <p className="quiet">
        Nothing reaches B3 unless you send it. <Link to="/your-privacy-in-idk">What idk keeps about you</Link>
      </p>
    </div>
  );
}
