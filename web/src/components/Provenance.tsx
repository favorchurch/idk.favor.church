// The provenance ledger: three rows that are never merged, because they are three different
// claims.
//   WRITTEN  who wrote this version. Editorial provenance.
//   CHECKED  when B3 last compared it with its sources. Automated verification.
//   STAMPED  whether B3 endorsed this version. Endorsement is optional.
import { useEffect, useState } from 'react';
import { person } from '../data/people';
import type { Article } from '../data/types';
import { stampState } from '../store/access';
import { activityCaption, useActivity } from './B3';
import { ago, Byline, fmtDate, Icon, Seal, Stripe } from './ui';

export function checkWords(a: Pick<Article, 'check' | 'sources' | 'updatedAt' | 'version'>): string {
  const n = a.sources.length;
  // No check on record yet. Never said to match.
  if (!a.check) return 'not checked yet';
  // Right after B3 rewrote it, "still" would be wrong: it matches because it was just changed.
  if (a.check.result === 'match' && a.version > 1 && a.check.at === a.updatedAt) {
    return n === 1 ? 'it matches its source' : n === 2 ? 'it matches both sources' : `it matches all ${n} sources`;
  }
  if (a.check.result === 'match') {
    return n === 1 ? 'its source still matches' : n === 2 ? 'both sources still match' : `all ${n} sources still match`;
  }
  if (a.check.result === 'changed') return 'a source has changed';
  return 'a source could not be reached';
}

type Newer = { version: number; show: () => void };

export function Provenance({ article, newer }: { article: Article; newer?: Newer }) {
  const stamp = stampState(article);
  const n = article.sources.length;
  const writer = person(article.writtenBy);
  const publisher = person(article.publishedBy);
  // What B3 is doing to this article right now, from the same event the corner shows.
  const kind = useActivity(`article:${article.slug}`);
  const doing = activityCaption(kind);
  // The row says what the corner says, from the same event: the feed is enough, with or without a watch.
  const checking = article.watch?.state === 'checking' || (kind !== null && kind !== 'published');

  // On a phone the three claims fold into one line, still three, and open on a tap. Anything that
  // needs the reader's attention (a newer version or a check under way) keeps it open.
  // The reader's own tap wins until what needs attention changes again.
  const needsAttention = Boolean(newer) || checking;
  const [choice, setChoice] = useState<boolean | null>(null);
  useEffect(() => { setChoice(null); }, [needsAttention]);
  const open = choice ?? needsAttention;
  const stampedBy = stamp === 'current' ? person(article.stamp!.by).name : null;

  return (
    <div className="prov" data-open={open || undefined}>
      <button className="prov__fold" aria-expanded={open} onClick={() => setChoice(!open)}>
        <span className="prov__facts">
          <span>
            {writer.isBot ? <Stripe>B3</Stripe> : <strong>{writer.name}</strong>} wrote it
          </span>
          <span>
            {article.check ? (
              <>
                <Stripe>B3</Stripe> checked it {ago(article.check.at)}
              </>
            ) : (
              <>
                <Stripe>B3</Stripe> has not checked it yet
              </>
            )}
          </span>
          <span>{stampedBy ? <><strong>{stampedBy}</strong> stamped it</> : 'not stamped yet'}</span>
        </span>
        <Icon name="down" size={16} />
        <span className="sr">{open ? 'Hide where this version came from' : 'Show where this version came from'}</span>
      </button>
    <dl className="ledger" aria-label="Where this version came from">
      <div className="ledger__row">
        <dt>Written</dt>
        <dd>
          <span>
            <Byline id={article.writtenBy} /> wrote version {article.version} from {n} {n === 1 ? 'source' : 'sources'},{' '}
            <span className="nb">{ago(article.updatedAt)}.</span>
          </span>
          <span className="ledger__sub">
            {publisher.isBot
              ? writer.isBot
                ? 'B3 published it without a person reading it first.'
                : 'B3 checked it against its sources and published it.'
              : `${publisher.name} published it.`}
          </span>
        </dd>
      </div>
      <div className="ledger__row">
        <dt>Checked</dt>
        <dd>
          {/* The live region sits inside the dd, so the list keeps its dt/dd structure. */}
          <div role="status">
            {newer ? (
              <span>
                <Stripe>B3</Stripe> published version {newer.version} just now.{' '}
                <button className="textbtn" onClick={newer.show}>
                  show the new version
                </button>
              </span>
            ) : checking ? (
              <span>
                <Stripe live>{doing || 'B3 is checking this article'}</Stripe>{' '}
                You are reading the published version.
              </span>
            ) : article.check ? (
              <span>
                <Stripe>B3</Stripe> checked it automatically <span className="nb">{ago(article.check.at)}:</span>{' '}
                {checkWords(article)}.
              </span>
            ) : (
              <span>
                <Stripe>B3</Stripe> has not checked it against its sources yet.
              </span>
            )}
          </div>
        </dd>
      </div>
      <div className="ledger__row" data-stamp={stamp}>
        <dt>Stamped</dt>
        <dd>
          {stamp === 'current' && (
            <span className="ledger__stamp">
              <Seal size={44} stamped />
              <span>
                <strong>{person(article.stamp!.by).name}</strong> stamped this version on{' '}
                <span className="nb">{fmtDate(article.stamp!.at)}.</span>
              </span>
            </span>
          )}
          {stamp === 'earlier' && (
            <span className="ledger__none">
              <span>
                {person(article.stamp!.by).name} stamped version {article.stamp!.version} on{' '}
                <span className="nb">{fmtDate(article.stamp!.at)}.</span> This is version {article.version}. It has not been stamped.
              </span>
            </span>
          )}
          {stamp === 'none' && <span className="ledger__none">This version has not been stamped.</span>}
        </dd>
      </div>
    </dl>
    </div>
  );
}
