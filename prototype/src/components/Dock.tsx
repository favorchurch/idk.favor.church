// B3's one place: the lower-right corner, on every page and every screen. B3 is there by default.
// It leaves only when the person minimizes it, and while an on-screen keyboard has the screen.
//
// Where there is a clear gutter beside the page, B3 stands in it at 96 x 94. Where there is not
// (a phone, a narrow window, a conversation with its request open) B3 stands at its compact size
// in the corner, or on the top edge of the composer when a composer owns the bottom of the screen.
// Either way the page leaves it room, and pause and minimize are in reach of a thumb and a keyboard.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { compactWidth } from '../app/b3size';
import { navigate, useRoute } from '../app/router';
import { useCorner } from '../store/layout';
import { actions, useStore } from '../store/store';
import { activityCaption, B3, useActivity } from './B3';
import { Icon, Menu, Stripe } from './ui';

/** The width the page needs before B3 can stand beside its content instead of over its corner. */
export const ROOMY = 880;

export type DockMode = 'full' | 'mini' | 'stand' | 'tab';

export function useB3Width(compact: boolean): number {
  const [dpr, setDpr] = useState(() => (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1));
  // The design stage shows a phone inside a frame on a desktop screen. A phone is never a 1x
  // screen, so that frame shows B3 at the size a 2x phone gives it.
  const framed = useRoute().query.get('frame') === 'phone';
  useEffect(() => {
    // The ratio changes when a window moves between screens, or the page is zoomed.
    const mq = matchMedia(`(resolution: ${dpr}dppx)`);
    const on = () => setDpr(devicePixelRatio);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [dpr]);
  return compact ? compactWidth(framed ? Math.max(2, dpr) : dpr) : 96;
}

export function Dock({ mode, width }: { mode: DockMode; width: number }) {
  const corner = useCorner();
  const paused = useStore((s) => s.b3.paused);
  const kind = useActivity(corner.context);
  // In a conversation the working line already says what is happening, in words, where you are
  // looking. The corner caption is for B3's own knowledge work, which has no other text.
  const caption = corner.context.startsWith('conversation:') ? '' : activityCaption(kind);
  const standing = mode === 'full' || mode === 'stand';
  const roomy = mode === 'full' || mode === 'mini';

  // Minimizing B3 unmounts the button that did it. Focus follows to what replaced it, so a person
  // on a keyboard is never dropped at the top of the page.
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    document.querySelector<HTMLElement>(standing ? '.dock [data-minimize], .dock .dock__more' : '.dock .dock__tab')?.focus();
  }, [standing]);
  const minimize = (minimized: boolean) => {
    moved.current = true;
    actions.setB3({ minimized });
  };

  const style = { '--inset': `${corner.inset}px` } as CSSProperties;
  // Over a composer, B3 belongs to the composer's own strip, so it moves with it.
  const inflow = !roomy && Boolean(corner.slot);
  const label = 'B3, the knowledge steward';

  let dock;
  if (mode === 'full') {
    dock = (
      <aside className="dock" data-mode="full" style={style} aria-label={label}>
        <div className="dock__caption" role="status">
          {caption && (
            <>
              <Stripe live={!paused}>{caption}</Stripe>
              <span className="sim">simulated</span>
            </>
          )}
        </div>
        <div className="dock__stand">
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
            <button className="iconbtn" data-minimize onClick={() => minimize(true)} title="Minimize B3">
              <Icon name="down" size={16} />
              <span className="sr">Minimize B3</span>
            </button>
          </div>
          <B3 context={corner.context} company pose={corner.pose} />
        </div>
      </aside>
    );
  } else if (mode === 'stand') {
    dock = (
      <aside className="dock" data-mode="stand" data-inflow={inflow || undefined} style={style} aria-label={label}>
        <div className="dock__caption" role="status">
          {caption && (
            <>
              <Stripe live={!paused}>{caption}</Stripe>
              <span className="sim">simulated</span>
            </>
          )}
        </div>
        <div className="dock__stand">
          {/* One small button holds what a pointer gets on hover: there is no hover on a phone. */}
          <Menu
            label="B3 options"
            className="dock__more"
            side="above"
            items={[
              {
                label: paused ? 'Resume B3’s motion' : 'Pause B3’s motion',
                icon: paused ? 'play' : 'pause',
                onSelect: () => actions.setB3({ paused: !paused }),
              },
              { label: 'Minimize B3', icon: 'down', onSelect: () => minimize(true) },
              { label: 'What B3 does', icon: 'book', onSelect: () => navigate('/how-b3-keeps-knowledge') },
            ]}
          >
            <Icon name="more" size={16} />
          </Menu>
          <B3 context={corner.context} company pose={corner.pose} width={width} />
        </div>
      </aside>
    );
  } else {
    dock = (
      <aside className="dock" data-mode="tab" data-inflow={inflow || undefined} style={style} aria-label={label}>
        <p className="sr" role="status">
          {caption}
        </p>
        <button className="dock__tab" onClick={() => minimize(false)}>
          <Stripe live={Boolean(kind) && !paused}>B3</Stripe>
          <span className="sr">Show B3</span>
        </button>
      </aside>
    );
  }
  return inflow && corner.slot ? createPortal(dock, corner.slot) : dock;
}
