// B3's corner on knowledge articles: a 96 x 94 slot in the lower right, clear of
// the reading column, with pause and minimize in keyboard reach.
import { useEffect, useState } from 'react';
import { actions, useStore } from '../store/store';
import { activityCaption, B3, useActivity } from './B3';
import { Icon, Stripe } from './ui';

export function B3Dock({ context }: { context: string }) {
  const { minimized, paused } = useStore((s) => s.b3);
  const kind = useActivity(context);
  const caption = activityCaption(kind);
  // On a phone the corner belongs to the text. B3 starts as a tab and opens when asked.
  const [small, setSmall] = useState(() => matchMedia('(max-width: 720px)').matches);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    const mq = matchMedia('(max-width: 720px)');
    const on = () => setSmall(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  if (minimized || (small && !opened)) {
    return (
      <aside className={`dock dock--min${small ? ' dock--shelf' : ''}`} aria-label="B3, the knowledge worker">
        <p className={small ? 'dock__shelfcap' : 'sr'} role="status">
          {small && caption ? (
            <>
              <Stripe live={!paused}>{caption}</Stripe>
              <span className="sim">simulated</span>
            </>
          ) : (
            caption
          )}
        </p>
        <button
          className="dock__tab"
          onClick={() => {
            actions.setB3({ minimized: false });
            setOpened(true);
          }}
        >
          <Stripe live={Boolean(kind) && !paused}>B3</Stripe>
          <span className="sr">Show B3</span>
        </button>
      </aside>
    );
  }

  return (
    <aside className="dock" aria-label="B3, the knowledge worker">
      <div className="dock__caption" role="status">
        {caption && (
          <>
            <Stripe live={!paused}>{caption}</Stripe>
            <span className="sim">simulated</span>
          </>
        )}
      </div>
      <div className="dock__stand">
        <B3 context={context} company />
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
            onClick={() => {
              actions.setB3({ minimized: true });
              setOpened(false);
            }}
            title="Minimize B3"
          >
            <Icon name="down" size={16} />
            <span className="sr">Minimize B3</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
