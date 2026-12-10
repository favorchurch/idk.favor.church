// The provenance ledger: three rows that are never merged, because they are three different
// claims.
//   WRITTEN  who wrote this version. Editorial provenance.
//   CHECKED  when B3 last compared it with its sources. Automated verification.
//   STAMPED  whether a person put their name on this version. Human endorsement, and optional.
// The seal is drawn solid only when a person stamped the version being read. Nothing here ever
// says or implies that a person reviewed something they did not.
import { useState } from 'react';
import { person } from '../data/people';
import type { Article } from '../data/types';
import { canStamp, stampState } from '../store/access';
import { actions, useViewer } from '../store/store';
import { activityCaption, useActivity } from './B3';
import { ago, Byline, Confirm, fmtDate, Icon, Seal, Stripe } from './ui';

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
  const viewer = useViewer();
  const stamp = stampState(article);
  const [asking, setAsking] = useState<'stamp' | 'withdraw' | null>(null);
  const [landed, setLanded] = useState(false);
  // A stamp goes on the newest version. While an older one is on the page, there is nothing to stamp.
  const may = canStamp(viewer, article) && !newer;
  const n = article.sources.length;
  const writer = person(article.writtenBy);
  const publisher = person(article.publishedBy);
  // What B3 is doing to this article right now, from the same event the corner shows.
  const kind = useActivity(`article:${article.slug}`);
  const doing = activityCaption(kind);
  // The row says what the corner says, from the same event: the feed is enough, with or without a watch.
  const checking = article.watch?.state === 'checking' || (kind !== null && kind !== 'published');

  // On a phone the three claims fold into one line, still three, and open on a tap. Anything that
  // needs the reader's attention (a newer version, a check under way, a stamp to give) keeps it open.
  const [unfolded, setUnfolded] = useState(false);
  const open = unfolded || Boolean(newer) || checking || may;
  const stampedBy = stamp === 'current' ? person(article.stamp!.by).name : null;

  return (
    <div className="prov" data-open={open || undefined}>
      <button className="prov__fold" aria-expanded={open} onClick={() => setUnfolded(!unfolded)}>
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
          <span>{stampedBy ? <><strong>{stampedBy}</strong> stamped it</> : 'no person stamped it'}</span>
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
              <Seal size={44} stamped={landed} />
              <span>
                <strong>{person(article.stamp!.by).name}</strong> read this version and stamped it on{' '}
                <span className="nb">{fmtDate(article.stamp!.at)}.</span>
              </span>
            </span>
          )}
          {stamp === 'earlier' && (
            <span className="ledger__none">
              <span>
                {person(article.stamp!.by).name} stamped version {article.stamp!.version} on{' '}
                <span className="nb">{fmtDate(article.stamp!.at)}.</span> This is version {article.version}. No person has
                stamped it.
              </span>
            </span>
          )}
          {stamp === 'none' && <span className="ledger__none">No person has stamped this version.</span>}
          {may && stamp !== 'current' && (
            <button className="btn btn--line btn--s" onClick={() => setAsking('stamp')}>
              stamp this version
            </button>
          )}
          {may && stamp === 'current' && article.stamp!.by === viewer.id && (
            <button className="btn btn--ghost btn--s" onClick={() => setAsking('withdraw')}>
              withdraw your stamp
            </button>
          )}
        </dd>
      </div>
      {asking === 'stamp' && (
        <Confirm
          title="stamp this version?"
          yes="stamp it"
          onClose={() => setAsking(null)}
          onYes={() => {
            actions.stamp(article.slug, viewer.id);
            setLanded(true);
          }}
        >
          <p>
            Your name and today’s date go on version {article.version} of “{article.title}”, for everyone who can read it.
          </p>
          <p>
            A stamp says you read this version against its sources. If the article changes later, your stamp stays with
            this version, and the article says so.
          </p>
        </Confirm>
      )}
      {asking === 'withdraw' && (
        <Confirm
          title="withdraw your stamp?"
          yes="withdraw it"
          onClose={() => setAsking(null)}
          onYes={() => {
            actions.withdrawStamp(article.slug, viewer.id);
            setLanded(false);
          }}
        >
          <p>The article stays published. It will say that no person has stamped this version.</p>
        </Confirm>
      )}
    </dl>
    </div>
  );
}
