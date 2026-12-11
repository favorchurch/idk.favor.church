// The parts every Knowledge page shares: the blue band with its two ways in, breadcrumbs, and the
// row an article is listed as. Knowledge is one place with two halves. "My knowledge" is yours:
// what you read, starred and saved. "Explore the knowledge base" is everyone's: the whole tree,
// as far as you are allowed to read it.
import type { ReactNode } from 'react';
import { Link } from '../app/router';
import { kindDetails, placeOf } from '../data/taxonomy';
import type { Article } from '../data/types';
import { isNew } from '../store/access';
import { setSearching } from '../store/layout';
import { ago, Icon, Title } from './ui';

export function KnowBand({ here, field }: { here: 'mine' | 'explore'; field?: ReactNode }) {
  return (
    <header className="band band--know know">
      <div className="page__in band__in">
        <Title className="title--xl">knowledge</Title>
        {/* One field to a page, in the same place on both tabs. Explore hands in its finder's. */}
        {field ?? (
          <button className="searchbtn" onClick={() => setSearching(true)}>
            <Icon name="search" size={20} />
            <span>Search what Favor knows</span>
            <kbd>⌘K</kbd>
          </button>
        )}
      </div>
      <nav className="page__in know__tabs" aria-label="Knowledge">
        <Link to="/knowledge" aria-current={here === 'mine' ? 'page' : undefined}>
          <Icon name="star" size={18} /> my knowledge
        </Link>
        <Link to="/knowledge/explore" aria-label="explore the knowledge base" aria-current={here === 'explore' ? 'page' : undefined}>
          <Icon name="compass" size={18} /> explore<span className="know__long"> the knowledge base</span>
        </Link>
      </nav>
    </header>
  );
}

export interface Crumb {
  label: string;
  to?: string;
}

/** Where you are in the tree. The last step is the page itself and is not a link. */
export function Crumbs({ trail, children }: { trail: Crumb[]; children?: ReactNode }) {
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      <ol>
        {trail.map((c, i) => (
          <li key={i}>
            {i > 0 && <Icon name="chev" size={14} />}
            {c.to ? <Link to={c.to}>{c.label}</Link> : <span aria-current="page">{c.label}</span>}
          </li>
        ))}
      </ol>
      {children}
    </nav>
  );
}

/** The path to an article: knowledge, its category, its section. */
export const trailTo = (a: Pick<Article, 'topic' | 'sub'>): Crumb[] => [{ label: 'knowledge', to: '/knowledge/explore' }, ...placeOf(a)];

export function KindTag({ a }: { a: Pick<Article, 'kind'> }) {
  return <span className="tag">{kindDetails(a.kind).name}</span>;
}

/** An article in a list. `where` adds the section it lives in, for lists that cross sections. */
export function ArticleRow({ a, note, where, meta }: { a: Article; note?: string; where?: boolean; meta?: ReactNode }) {
  return (
    <li>
      <Link to={`/${a.slug}`} className="row">
        <span className="row__main">
          <strong>
            {a.title}
            {isNew(a) && <span className="tag tag--new">New</span>}
          </strong>
          <span>{note ?? a.summary}</span>
        </span>
        <span className="row__meta">
          {meta ?? (
            <>
              <span>
                {kindDetails(a.kind).name}
                {a.campus ? `, ${a.campus}` : ''}
              </span>
              <span>{where ? a.topic : a.check ? `checked ${ago(a.check.at)}` : `updated ${ago(a.updatedAt)}`}</span>
            </>
          )}
        </span>
      </Link>
    </li>
  );
}
