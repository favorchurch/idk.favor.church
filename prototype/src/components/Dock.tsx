// B3's one place: the lower-right corner, on every page. It stands there at 96 x 94 when the
// corner is free, and folds into a small tab when a composer, a request or a narrow screen needs
// the space. Pause and minimize are always in keyboard reach.
import { useEffect, useState, type CSSProperties } from 'react';
import { useCorner } from '../store/layout';
import { actions, useStore } from '../store/store';
import { activityCaption, B3, useActivity } from './B3';
import { Icon, Stripe } from './ui';

/** The width the page needs before B3 can stand beside its content instead of on it. */
const ROOMY = 1040;

export function Dock({ free }: { free: number }) {
  const corner = useCorner();
  const { minimized, paused } = useStore((s) => s.b3);
  const kind = useActivity(corner.context);
  // In a conversation the working line already says what is happening, in words, where you are
  // looking. The corner caption is for B3's own knowledge work, which has no other text.
  const caption = corner.context.startsWith('conversation:') ? '' : activityCaption(kind);
  const [peek, setPeek] = useState(false);
  const roomy = free >= ROOMY;
  const full = roomy && !minimized;
  const phone = free <= 720 && corner.lift === 0;

  useEffect(() => setPeek(false), [corner.context, roomy]);

  const style = { '--lift': `${corner.lift}px`, '--inset': `${corner.inset}px` } as CSSProperties;
  const controls = (
    <div className="dock__controls">
      <button
        className="iconbtn"
        onClick={() => actions.setB3({ paused: !paused })}
        aria-pressed={paused}
        title={paused ? 'Resume B3’s motion' : 'Pause B3’s motion'}
      >
        <Icon name={paused ? 'play' : 'pause'} size={16} />
        <span className="sr">{paused ? 'Resume B3’s motion' : 'Pause B3’s motion'}</span>
      </button>
      <button
        className="iconbtn"
        onClick={() => (roomy ? actions.setB3({ minimized: true }) : setPeek(false))}
        title="Minimize B3"
      >
        <Icon name="down" size={16} />
        <span className="sr">Minimize B3</span>
      </button>
    </div>
  );

  if (full) {
    return (
      <aside className="dock" data-mode="full" style={style} aria-label="B3, the knowledge steward">
        <div className="dock__caption" role="status">
          {caption && (
            <>
              <Stripe live={!paused}>{caption}</Stripe>
              <span className="sim">simulated</span>
            </>
          )}
        </div>
        <div className="dock__stand">
          {controls}
          <B3 context={corner.context} company pose={corner.pose} />
        </div>
      </aside>
    );
  }

  return (
    <aside className="dock" data-mode="tab" data-shelf={phone || undefined} style={style} aria-label="B3, the knowledge steward">
      <p className={phone ? 'dock__shelfcap' : 'sr'} role="status">
        {phone && caption ? (
          <>
            <Stripe live={!paused}>{caption}</Stripe>
            <span className="sim">simulated</span>
          </>
        ) : (
          caption
        )}
      </p>
      {peek && (
        <div className="dock__peek">
          {controls}
          <B3 context={corner.context} company pose={corner.pose} />
        </div>
      )}
      <button
        className="dock__tab"
        aria-expanded={roomy ? undefined : peek}
        onClick={() => (roomy ? actions.setB3({ minimized: false }) : setPeek(!peek))}
      >
        <Stripe live={Boolean(kind) && !paused}>B3</Stripe>
        <span className="sr">{peek ? 'Hide B3' : 'Show B3'}</span>
      </button>
    </aside>
  );
}
