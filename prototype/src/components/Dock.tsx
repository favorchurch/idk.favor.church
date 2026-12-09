// B3's one place: the lower-right corner, on every page. It stands there at 96 x 94 when the
// corner is free, and folds into a small tab when a composer, a request or a narrow screen needs
// the space. Pause and minimize are always in keyboard reach.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useCorner } from '../store/layout';
import { actions, useStore } from '../store/store';
import { activityCaption, B3, useActivity } from './B3';
import { Icon, Stripe } from './ui';

/** The width the page needs before B3 can stand beside its content instead of on it. */
export const ROOMY = 1040;

export function Dock({ mode, roomy }: { mode: 'full' | 'mini' | 'tab' | 'shelf'; roomy: boolean }) {
  const corner = useCorner();
  const paused = useStore((s) => s.b3.paused);
  const kind = useActivity(corner.context);
  // In a conversation the working line already says what is happening, in words, where you are
  // looking. The corner caption is for B3's own knowledge work, which has no other text.
  const caption = corner.context.startsWith('conversation:') ? '' : activityCaption(kind);
  const [peek, setPeek] = useState(false);
  const full = mode === 'full';
  const phone = mode === 'shelf';

  useEffect(() => setPeek(false), [corner.context, roomy]);

  // Minimizing B3 unmounts the button that did it. Focus follows to what replaced it, so a person
  // on a keyboard is never dropped at the top of the page.
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    document.querySelector<HTMLElement>(mode === 'full' ? '.dock [data-minimize]' : '.dock .dock__tab')?.focus();
  }, [mode]);
  const minimize = (minimized: boolean) => {
    moved.current = true;
    actions.setB3({ minimized });
  };

  const style = { '--inset': `${corner.inset}px` } as CSSProperties;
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
        data-minimize
        onClick={() => (roomy ? minimize(true) : setPeek(false))}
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

  const tab = (
    <aside
      className="dock"
      data-mode="tab"
      data-shelf={phone || undefined}
      data-inflow={(mode === 'tab' && Boolean(corner.slot)) || undefined}
      style={style}
      aria-label="B3, the knowledge steward"
    >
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
        onClick={() => (roomy ? minimize(false) : setPeek(!peek))}
      >
        <Stripe live={Boolean(kind) && !paused}>B3</Stripe>
        <span className="sr">{peek ? 'Hide B3' : 'Show B3'}</span>
      </button>
    </aside>
  );
  // In a conversation the tab lives in a strip of the composer's own dock.
  return mode === 'tab' && corner.slot ? createPortal(tab, corner.slot) : tab;
}
