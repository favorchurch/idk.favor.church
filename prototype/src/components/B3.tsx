// The host wrapper around Astra's <b3-pet> (public/b3, unmodified at ad0b298).
//
// Two kinds of movement, kept apart on purpose:
//   WORK      comes only from the activity stream (applyActivity). It is the
//             only movement that gets a caption and a moving stripe.
//   PRESENCE  is local company: the hatch, reading along while you scroll,
//             dozing off when the page has been still, a wave when you return.
//             It is never captioned and never announced.
import { useEffect, useRef, useSyncExternalStore, type DetailedHTMLProps, type HTMLAttributes } from 'react';
import type { ActivityKind } from '../data/types';
import { CAPTION, current, subscribe, watch, type Snapshot } from '../services/activity';
import { actions, getState, useStore } from '../store/store';

interface PetElement extends HTMLElement {
  readonly state: string;
  play(key: string): boolean;
  react(): void;
  reset(): void;
  applyActivity(snapshot: Snapshot): boolean;
}

declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'b3-pet': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & { paused?: '' | undefined };
    }
  }
}

/** The activity in effect for a context, or null. Idle is null: there is nothing to say about idle. */
export function useActivity(context: string): ActivityKind | null {
  return useSyncExternalStore(watch, () => current(context)?.kind ?? null);
}

export function activityCaption(kind: ActivityKind | null): string {
  return kind ? CAPTION[kind] : '';
}

interface Props {
  /** B3 renders only at whole multiples of its 96 x 94 grid. */
  scale?: 1 | 2 | 3;
  context: string;
  /** Read along while the page scrolls, and doze when it has been still. */
  company?: boolean;
  /** Play the hatch the first time this browser meets B3. */
  hatch?: boolean;
  /** Hold one pose. For state screens and the behaviour gallery, never for work. */
  pose?: string;
}

const DOZE_AFTER = 120_000;

export function B3({ scale = 1, context, company = false, hatch = false, pose }: Props) {
  const ref = useRef<PetElement>(null);
  const paused = useStore((s) => s.b3.paused);

  useEffect(() => {
    const pet = ref.current;
    if (!pet) return;
    let alive = true;
    let working = false;
    let presence: 'idle' | 'read' | 'sleep' = 'idle';
    const timers: ReturnType<typeof setTimeout>[] = [];
    const later = (fn: () => void, ms: number) => {
      const t = setTimeout(fn, ms);
      timers.push(t);
      return t;
    };
    let workTimer: ReturnType<typeof setTimeout> | undefined;
    let settle: ReturnType<typeof setTimeout> | undefined;
    let doze: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe = () => {};

    const be = (next: typeof presence) => {
      if (working || presence === next) return;
      presence = next;
      pet.play(next);
    };

    const stir = () => {
      clearTimeout(doze);
      if (presence === 'sleep' && !working) {
        presence = 'idle';
        pet.play('idle');
        pet.react();
      }
      if (company) doze = setTimeout(() => be('sleep'), DOZE_AFTER);
    };

    const scrolled = () => {
      stir();
      be('read');
      clearTimeout(settle);
      settle = setTimeout(() => be('idle'), 2600);
    };

    customElements.whenDefined('b3-pet').then(() => {
      if (!alive) return;
      pet.reset();
      if (pose) pet.play(pose);
      if (hatch && !getState().b3.hatched) {
        pet.play('hatch');
        // Spent the moment it starts, so leaving the page mid-hatch never replays it.
        actions.setB3({ hatched: true });
        later(() => {
          if (!working) pet.play('idle');
        }, 2450);
      }
      unsubscribe = subscribe(context, (snapshot) => {
        if (!pet.applyActivity(snapshot)) return;
        const ms = snapshot.expiresAt - Date.now();
        clearTimeout(workTimer);
        working = snapshot.kind !== 'idle' && ms > 0;
        presence = 'idle';
        if (working) workTimer = setTimeout(() => (working = false), Math.min(ms, 30000));
      });
      // A snapshot that arrived before this element mounted still applies.
      const snapshot = current(context);
      if (snapshot) {
        pet.applyActivity(snapshot);
        working = true;
        workTimer = setTimeout(() => (working = false), Math.min(snapshot.expiresAt - Date.now(), 30000));
      }
      if (company) {
        window.addEventListener('scroll', scrolled, { passive: true });
        window.addEventListener('pointerdown', stir, { passive: true });
        window.addEventListener('keydown', stir);
        stir();
      }
    });

    return () => {
      alive = false;
      unsubscribe();
      timers.forEach(clearTimeout);
      [workTimer, settle, doze].forEach((t) => clearTimeout(t));
      window.removeEventListener('scroll', scrolled);
      window.removeEventListener('pointerdown', stir);
      window.removeEventListener('keydown', stir);
      // Navigation and context changes discard the old stream and its watermark.
      if (typeof pet.reset === 'function') pet.reset();
    };
  }, [context, company, hatch, pose]);

  return <b3-pet ref={ref} className={`b3 b3--x${scale}`} paused={paused ? '' : undefined} />;
}
